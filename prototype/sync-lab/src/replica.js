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

const isLegacyId = (id) => typeof id === 'string' && id.startsWith('legacy:');

// Cached, validated cloud view per deviceId for one startup.
function makeViewCache(cloud) {
  const cache = new Map();
  return (deviceId) => {
    if (!cache.has(deviceId)) cache.set(deviceId, cloud.view(deviceId));
    return cache.get(deviceId);
  };
}

// Classify un-uploaded (pending) ops that belong to a deviceId other than `currentId`, against the cloud.
// Pure: reads the cloud, never writes.
//   confirmed  - cloud holds the same op (same seq, opId, canonical content)
//   quarantine - cloud view is reliable and its max seq < op.deviceSeq: op is provably not uploaded
//   halt       - anything else
function reconcilePending(cloud, getView, pendingRows, inbox, currentId) {
  const foreign = pendingRows.filter((r) => r.value.deviceId !== currentId);
  const confirmed = [];
  const quarantine = [];
  for (const r of foreign) {
    const op = r.value;
    const deviceId = op.deviceId;
    if (!cloud) return { ok: false, reason: 'no-cloud', detail: 'cannot classify pending ops without a cloud view' };
    if (r.key !== op.deviceSeq) return { ok: false, reason: 'pending-key-mismatch', detail: { deviceId, key: r.key } };
    if (!inbox.has(op.opId)) return { ok: false, reason: 'pending-without-applied-op', detail: { deviceId, seq: op.deviceSeq } };
    const view = getView(deviceId);
    if (!view.reliable) return { ok: false, reason: 'cloud-status-unknown', detail: { deviceId, why: view.reason } };
    const cloudOp = view.ops.get(op.deviceSeq);
    if (cloudOp) {
      if (canonical(cloudOp) !== canonical(op)) {
        return { ok: false, reason: 'cloud-conflict', detail: { deviceId, seq: op.deviceSeq, opId: op.opId } };
      }
      confirmed.push({ key: r.key, opId: op.opId, deviceId, seq: op.deviceSeq });
    } else if (op.deviceSeq > view.max) {
      quarantine.push({ key: r.key, op, deviceId });
    } else {
      return { ok: false, reason: 'cloud-missing-seq', detail: { deviceId, seq: op.deviceSeq } };
    }
  }
  return { ok: true, confirmed, quarantine };
}

// Every applied op in the inbox must be provably in the cloud (or be set aside by this startup).
// The old identity is NOT identified: the inbox carries no origin marker, and the cloud holds every device's ops.
// So every applied device op is checked against its own deviceId's cloud view, whoever created it.
// Applied legacy ops are checked against the migration import files. Read-only.
function checkAppliedSet(cloud, getView, inbox, skipOpIds) {
  if (!cloud) return { ok: false, reason: 'no-cloud', detail: 'cannot confirm applied ops without a cloud view' };
  let checked = 0;
  // Import files are validated on every rotation, even when no legacy op is applied: a malformed import file halts.
  const importView = cloud.importView();
  if (!importView.reliable) return { ok: false, reason: 'cloud-status-unknown', detail: { kind: 'import', why: importView.reason } };
  for (const [opId, e] of inbox) {
    if (skipOpIds.has(opId)) continue;
    const op = e.op;
    if (isLegacyId(op.deviceId)) {
      const c = importView.ops.get(opId);
      if (!c) return { ok: false, reason: 'applied-op-not-in-cloud', detail: { kind: 'legacy', opId } };
      if (canonical(c) !== canonical(op)) return { ok: false, reason: 'cloud-conflict', detail: { kind: 'legacy', opId } };
    } else {
      const view = getView(op.deviceId);
      if (!view.reliable) return { ok: false, reason: 'cloud-status-unknown', detail: { deviceId: op.deviceId, why: view.reason } };
      const c = view.ops.get(op.deviceSeq);
      if (!c) return { ok: false, reason: 'applied-op-not-in-cloud', detail: { deviceId: op.deviceId, seq: op.deviceSeq, opId } };
      if (canonical(c) !== canonical(op)) return { ok: false, reason: 'cloud-conflict', detail: { deviceId: op.deviceId, seq: op.deviceSeq, opId } };
    }
    checked++;
  }
  return { ok: true, checked };
}

// Choose a new deviceId that (a) is not used by any local record and (b) the cloud confirms has no operation files.
// Local collisions and cloud collisions both count as attempts. A failed or unreliable listing is a halt.
function chooseFreshDeviceId(opts, localIds) {
  const gen = opts.newDeviceId ?? randomUUID;
  const max = opts.maxUuidAttempts ?? DEFAULT_MAX_UUID_ATTEMPTS;
  if (!opts.cloud) return { ok: false, reason: 'no-cloud', detail: 'cannot verify new deviceId uniqueness' };
  let localCollisions = 0;
  let cloudCollisions = 0;
  for (let attempt = 1; attempt <= max; attempt++) {
    const id = gen();
    if (!UUID_V4_RE.test(id)) return { ok: false, reason: 'invalid-generated-id', detail: { id } };
    if (localIds.has(id)) { localCollisions++; continue; }
    const listing = opts.cloud.listDeviceFiles(id);
    if (!listing.reliable) return { ok: false, reason: 'uniqueness-unverified', detail: { why: listing.reason } };
    if (listing.count === 0) return { ok: true, deviceId: id, attempts: attempt, localCollisions, cloudCollisions };
    cloudCollisions++;
  }
  return { ok: false, reason: 'uniqueness-retry-exhausted', detail: { attempts: max, localCollisions, cloudCollisions } };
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

  // Startup (R3.5 §7.B, §7.K). Writes happen only when every decision is confirmed; any unclear case halts with no writes.
  // - device_state present: identity kept. Pending ops of other deviceIds are reconciled against the cloud.
  // - device_state missing (rotation): (1) pending ops are reconciled; (2) every applied op is confirmed in the cloud;
  //   (3) a new deviceId is chosen that is unused locally and confirmed free in the cloud.
  //   Confirmed pending ops stay applied; provably-unuploaded pending ops are quarantined (out of applied set and pending).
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
    const getView = opts.cloud ? makeViewCache(opts.cloud) : null;

    const plan = reconcilePending(opts.cloud, getView, pendingRows, inbox, currentId);
    if (!plan.ok) return halted(db, maxLc, inbox, quarantine, plan.reason, plan.detail);
    const quarantineIds = new Set(plan.quarantine.map((q) => q.op.opId));

    let deviceId;
    let uuidAttempts = null;
    let uuidInfo = null;
    let appliedChecked = null;
    if (stateRow) {
      deviceId = stateRow.deviceId;
    } else {
      const applied = checkAppliedSet(opts.cloud, getView, inbox, quarantineIds);
      if (!applied.ok) return halted(db, maxLc, inbox, quarantine, applied.reason, applied.detail);
      appliedChecked = applied.checked;

      // Local ids: every deviceId that appears in any local record. A candidate equal to one of these is never used.
      const localIds = new Set();
      for (const e of inbox.values()) localIds.add(e.op.deviceId);
      for (const r of pendingRows) localIds.add(r.value.deviceId);
      for (const q of quarantine.values()) localIds.add(q.op.deviceId);
      const fresh = chooseFreshDeviceId(opts, localIds);
      if (!fresh.ok) return halted(db, maxLc, inbox, quarantine, fresh.reason, fresh.detail);
      deviceId = fresh.deviceId;
      uuidAttempts = fresh.attempts;
      uuidInfo = { localCollisions: fresh.localCollisions, cloudCollisions: fresh.cloudCollisions };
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
        `${appliedChecked} applied op(s) confirmed in cloud; ` +
        `${confirmedOpIds.length} retired pending op(s) confirmed and kept applied; ` +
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
      uuidInfo,
      appliedChecked,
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

  // Applied operation ids (in-memory view; compared against ops_inbox rows in tests).
  inboxOpIds() {
    return [...this.dev.inbox.keys()].sort();
  }

  // Un-uploaded ops of retired identities. Read-only report; never uploaded by this prototype.
  quarantined() {
    return [...this.dev.quarantine.values()]
      .map(({ op, reason }) => ({ opId: op.opId, deviceId: op.deviceId, deviceSeq: op.deviceSeq, wordId: op.wordId, reason }))
      .sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.deviceSeq - b.deviceSeq));
  }

  // Outcome of the last startup, or { status: 'halted', reason, detail }.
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
