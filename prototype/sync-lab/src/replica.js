// Persistent replica: pure core in memory, committed to IndexedDB in one transaction.
// Operations are serialized through a queue (stand-in for the Web Lock in R3.5 §10.4).
import { canonical } from './canon.js';
import { DeviceDb } from './store.js';
import { newDevice, createLocal, receive, settle, fold, visibleWords, markUploaded, computeV } from './core.js';
import { makeLegacyOp, validateOp } from './ops.js';
import { randomUUID } from 'node:crypto';

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DEFAULT_MAX_UUID_ATTEMPTS = 8;

function cloneDev(dev) {
  return {
    state: { ...dev.state },
    inbox: new Map([...dev.inbox].map(([k, e]) => [k, { op: e.op, state: e.state }])),
    pending: new Map(dev.pending),
    quarantine: new Map(dev.quarantine),
    rejected: [],
    warnings: [...dev.warnings],
  };
}

function diffWrites(prev, next) {
  const w = [];
  if (canonical(prev.state) !== canonical(next.state)) {
    w.push({ op: 'put', store: 'device_state', key: 'self', value: next.state });
  }
  for (const [k, e] of next.inbox) {
    const p = prev.inbox.get(k);
    if (!p || p.state !== e.state || canonical(p.op) !== canonical(e.op)) {
      w.push({ op: 'put', store: 'ops_inbox', key: k, value: { op: e.op, state: e.state } });
    }
  }
  for (const [seq, op] of next.pending) {
    if (!prev.pending.has(seq)) w.push({ op: 'put', store: 'ops_pending', key: seq, value: op });
  }
  for (const seq of prev.pending.keys()) {
    if (!next.pending.has(seq)) w.push({ op: 'delete', store: 'ops_pending', key: seq });
  }
  return w;
}

// Classify un-uploaded (pending) ops that belong to a deviceId other than `currentId`, against the cloud.
// Pure: reads the cloud, never writes. Returns either a plan or a halt.
//   confirmed  - cloud holds the same op (same seq, opId, canonical content): applied set kept, pending row dropped
//   quarantine - cloud view is reliable and its max seq < op.deviceSeq: op is provably not uploaded
//   halt       - anything else (listing unavailable, invalid/gapped cloud state, conflicting content, ...)
function reconcilePending(cloud, pendingRows, inbox, currentId) {
  const foreign = pendingRows.filter((r) => r.value.deviceId !== currentId);
  const confirmed = [];
  const quarantine = [];
  const byDevice = new Map();
  for (const r of foreign) {
    if (!byDevice.has(r.value.deviceId)) byDevice.set(r.value.deviceId, []);
    byDevice.get(r.value.deviceId).push(r);
  }
  for (const [deviceId, rows] of byDevice) {
    if (!cloud) return { ok: false, reason: 'no-cloud', detail: 'cannot classify pending ops without a cloud view' };
    const view = cloud.view(deviceId);
    if (!view.reliable) return { ok: false, reason: 'cloud-status-unknown', detail: { deviceId, why: view.reason } };
    for (const r of rows) {
      const op = r.value;
      if (r.key !== op.deviceSeq) return { ok: false, reason: 'pending-key-mismatch', detail: { deviceId, key: r.key } };
      if (!inbox.has(op.opId)) return { ok: false, reason: 'pending-without-applied-op', detail: { deviceId, seq: op.deviceSeq } };
      const cloudOp = view.ops.get(op.deviceSeq);
      if (cloudOp) {
        if (canonical(cloudOp) !== canonical(op)) {
          return { ok: false, reason: 'cloud-conflict', detail: { deviceId, seq: op.deviceSeq } };
        }
        confirmed.push({ key: r.key, opId: op.opId, deviceId, seq: op.deviceSeq });
      } else if (op.deviceSeq > view.max) {
        quarantine.push({ key: r.key, op, deviceId });
      } else {
        return { ok: false, reason: 'cloud-missing-seq', detail: { deviceId, seq: op.deviceSeq } };
      }
    }
  }
  return { ok: true, confirmed, quarantine };
}

// Choose a new deviceId that the cloud confirms has no operation files. Retries on collision.
// A failed or unreliable listing is a halt, never a silent "probably unique".
function chooseFreshDeviceId(opts) {
  const gen = opts.newDeviceId ?? randomUUID;
  const max = opts.maxUuidAttempts ?? DEFAULT_MAX_UUID_ATTEMPTS;
  if (!opts.cloud) return { ok: false, reason: 'no-cloud', detail: 'cannot verify new deviceId uniqueness' };
  for (let attempt = 1; attempt <= max; attempt++) {
    const id = gen();
    if (!UUID_V4_RE.test(id)) return { ok: false, reason: 'invalid-generated-id', detail: { id } };
    const listing = opts.cloud.listDeviceFiles(id);
    if (!listing.reliable) return { ok: false, reason: 'uniqueness-unverified', detail: { why: listing.reason } };
    if (listing.count === 0) return { ok: true, deviceId: id, attempts: attempt };
  }
  return { ok: false, reason: 'uniqueness-retry-exhausted', detail: { attempts: max } };
}

function halted(db, maxLc, inbox, quarantine, reason, detail) {
  const dev = {
    state: { deviceId: null, deviceSeq: 0, lc: maxLc },
    inbox,
    pending: new Map(),
    quarantine,
    rejected: [],
    warnings: [`HALTED (no writes made): ${reason}`],
  };
  const r = new Replica(db, dev, {});
  r.failClosed = true;
  r.report = { status: 'halted', reason, detail };
  return r;
}

export class Replica {
  constructor(db, dev, opts) {
    this.db = db;
    this.dev = dev;
    this.opts = opts;
    this.queue = Promise.resolve();
    this.commitOpts = {};
    this.failClosed = false;
    this.report = { status: 'ok' };
  }

  // Startup (R3.5 §7.B, §7.K). Writes happen only when every decision is confirmed.
  // - device_state present: identity kept. Pending ops of other deviceIds are reconciled against the cloud.
  // - device_state missing: a new deviceId is chosen and cloud-checked. Existing pending ops are reconciled first:
  //     confirmed in cloud  -> stay in the applied set, leave ops_pending (no longer un-uploaded)
  //     provably not in cloud -> move to ops_quarantine and leave the applied set (never uploaded or merged)
  //     anything unclear   -> HALT: no writes, data kept, reason reported
  static async open(factory, name, opts = {}) {
    const db = await DeviceDb.open(factory, name);
    const stateRow = await db.get('device_state', 'self');
    const inboxRows = await db.getAllEntries('ops_inbox');
    const pendingRows = await db.getAllEntries('ops_pending');
    const quarantineRows = await db.getAllEntries('ops_quarantine');
    const inbox = new Map(inboxRows.map((r) => [r.key, { op: r.value.op, state: r.value.state }]));
    const quarantine = new Map(quarantineRows.map((r) => [r.key, r.value]));
    const maxLc = Math.max(0, ...[...inbox.values()].map((e) => e.op.lc));
    const currentId = stateRow ? stateRow.deviceId : null;

    const plan = reconcilePending(opts.cloud, pendingRows, inbox, currentId);
    if (!plan.ok) return halted(db, maxLc, inbox, quarantine, plan.reason, plan.detail);

    let deviceId;
    let uuidAttempts = null;
    if (stateRow) {
      deviceId = stateRow.deviceId;
    } else {
      const fresh = chooseFreshDeviceId(opts);
      if (!fresh.ok) return halted(db, maxLc, inbox, quarantine, fresh.reason, fresh.detail);
      deviceId = fresh.deviceId;
      uuidAttempts = fresh.attempts;
    }

    const dev = { state: null, inbox, pending: new Map(), quarantine, rejected: [], warnings: [] };
    dev.state = stateRow ? { ...stateRow } : { deviceId, deviceSeq: 0, lc: maxLc };
    if (stateRow && dev.state.lc < maxLc) {
      dev.warnings.push(`lc repaired upward ${dev.state.lc} -> ${maxLc}`);
      dev.state.lc = maxLc;
    }
    for (const r of pendingRows) {
      if (r.value.deviceId === deviceId) dev.pending.set(r.key, r.value);
    }

    const writes = [];
    const confirmedOpIds = [];
    const quarantinedOpIds = [];
    for (const c of plan.confirmed) {
      writes.push({ op: 'delete', store: 'ops_pending', key: c.key });
      confirmedOpIds.push(c.opId);
    }
    for (const q of plan.quarantine) {
      const reason = stateRow ? 'foreign-pending' : 'identity-rotated';
      dev.quarantine.set(q.op.opId, { op: q.op, reason });
      dev.inbox.delete(q.op.opId);
      writes.push({ op: 'delete', store: 'ops_pending', key: q.key });
      writes.push({ op: 'delete', store: 'ops_inbox', key: q.op.opId });
      writes.push({ op: 'put', store: 'ops_quarantine', key: q.op.opId, value: { op: q.op, reason } });
      quarantinedOpIds.push(q.op.opId);
    }
    if (!stateRow) {
      dev.warnings.push(
        `device_state missing: identity rotated to a cloud-checked new deviceId (attempt ${uuidAttempts}); ` +
        `${confirmedOpIds.length} retired op(s) confirmed in cloud and kept applied; ` +
        `${quarantinedOpIds.length} un-uploaded retired op(s) quarantined (never uploaded or merged)`,
      );
    } else if (quarantinedOpIds.length || confirmedOpIds.length) {
      dev.warnings.push(`${quarantinedOpIds.length} foreign pending op(s) quarantined; ${confirmedOpIds.length} confirmed in cloud`);
    }
    settle(dev);
    const own = computeV(dev.inbox)[dev.state.deviceId] ?? 0;
    const failClosed = dev.state.deviceSeq > 0 && own !== dev.state.deviceSeq;
    if (failClosed) dev.warnings.push('INVARIANT: V_local[own] != deviceSeq; writes disabled (fail-closed, prototype assumption)');

    const r = new Replica(db, dev, opts);
    r.failClosed = failClosed;
    r.report = {
      status: 'ok',
      mode: stateRow ? 'normal' : 'rotated',
      newDeviceId: stateRow ? null : deviceId,
      uuidAttempts,
      confirmedUploaded: confirmedOpIds,
      quarantined: quarantinedOpIds,
    };
    const stateWrites = diffWrites(
      { state: stateRow ?? null, inbox: new Map(), pending: new Map() },
      { state: dev.state, inbox: new Map(), pending: new Map() },
    ).filter((w) => w.store === 'device_state');
    await db.commit([...stateWrites, ...writes], { abortAfter: opts.openAbortAfter });
    return r;
  }

  _mutate(fn) {
    const run = async () => {
      if (this.failClosed) {
        const why = this.report.status === 'halted' ? `halted: ${this.report.reason}` : 'invariant violation';
        throw new Error(`fail-closed: writes disabled (${why})`);
      }
      const draft = cloneDev(this.dev);
      const result = fn(draft);
      await this.db.commit(diffWrites(this.dev, draft), this.commitOpts);
      this.dev = draft;
      return result;
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }

  createOp(kind, wordId, payload, updatedAt) {
    return this._mutate((d) => createLocal(d, { kind, wordId, payload, updatedAt }));
  }

  receive(ops) {
    return this._mutate((d) => receive(d, ops, { allowMigrationDelete: !!this.opts.allowMigrationDelete }));
  }

  markUploaded(seqs) {
    return this._mutate((d) => markUploaded(d, seqs));
  }

  pendingOps() {
    return [...this.dev.pending.values()].sort((a, b) => a.deviceSeq - b.deviceSeq);
  }

  // Un-uploaded ops of retired identities. Read-only report; never uploaded by this prototype.
  quarantined() {
    return [...this.dev.quarantine.values()]
      .map(({ op, reason }) => ({ opId: op.opId, deviceId: op.deviceId, deviceSeq: op.deviceSeq, wordId: op.wordId, reason }))
      .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.deviceSeq - b.deviceSeq));
  }

  // Outcome of the last startup: { status: 'ok', mode, newDeviceId, uuidAttempts, confirmedUploaded, quarantined }
  // or { status: 'halted', reason, detail }.
  recovery() {
    return { ...this.report };
  }

  state() {
    return { ...this.dev.state, V: computeV(this.dev.inbox) };
  }

  fold() { return fold(this.dev); }
  visible() { return visibleWords(this.dev); }
  warnings() { return [...this.dev.warnings]; }
  inboxSize() { return this.dev.inbox.size; }
  waitingCount() {
    return [...this.dev.inbox.values()].filter((e) => e.state === 'verified').length;
  }
}

export { makeLegacyOp, validateOp };
