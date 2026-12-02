// Persistent replica: pure core in memory, committed to IndexedDB in one transaction.
// Operations are serialized through a queue (stand-in for the Web Lock in R3.5 §10.4).
import { canonical } from './canon.js';
import { DeviceDb } from './store.js';
import { newDevice, createLocal, receive, settle, fold, visibleWords, markUploaded, computeV } from './core.js';
import { makeLegacyOp, validateOp } from './ops.js';
import { randomUUID } from 'node:crypto';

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

export class Replica {
  constructor(db, dev, opts) {
    this.db = db;
    this.dev = dev;
    this.opts = opts;
    this.queue = Promise.resolve();
    this.commitOpts = {};
    this.failClosed = false;
  }

  // Startup rules for ops_pending (R3.5 §7.B, §7.K):
  // - ops_pending may hold only the current deviceId's un-uploaded ops, keyed by deviceSeq.
  // - Any pending op whose deviceId is not the current one is MOVED to ops_quarantine (keyed by opId),
  //   in the same transaction that writes device_state. It is never uploaded under the new identity,
  //   never merged into the new deviceSeq sequence, and never deleted by code.
  // - device_state missing -> identity rotated; every existing pending op belongs to the retired id,
  //   so all of them are quarantined (reason "identity-rotated").
  static async open(factory, name, opts = {}) {
    const db = await DeviceDb.open(factory, name);
    const stateRow = await db.get('device_state', 'self');
    const inboxRows = await db.getAllEntries('ops_inbox');
    const pendingRows = await db.getAllEntries('ops_pending');
    const quarantineRows = await db.getAllEntries('ops_quarantine');
    const dev = newDevice(randomUUID());
    dev.inbox = new Map(inboxRows.map((r) => [r.key, { op: r.value.op, state: r.value.state }]));
    dev.quarantine = new Map(quarantineRows.map((r) => [r.key, r.value]));
    const maxLc = Math.max(0, ...[...dev.inbox.values()].map((e) => e.op.lc));
    const moves = []; // { key, op, reason }
    dev.pending = new Map();
    if (stateRow) {
      dev.state = { ...stateRow };
      if (dev.state.lc < maxLc) {
        dev.warnings.push(`lc repaired upward ${dev.state.lc} -> ${maxLc}`);
        dev.state.lc = maxLc;
      }
      for (const r of pendingRows) {
        if (r.value.deviceId === dev.state.deviceId) dev.pending.set(r.key, r.value);
        else moves.push({ key: r.key, op: r.value, reason: 'foreign-pending' });
      }
    } else {
      // §7.B / §21.8A: device_state lost -> rotate identity, lc rebuilt from known ops.
      dev.state = { deviceId: randomUUID(), deviceSeq: 0, lc: maxLc };
      for (const r of pendingRows) moves.push({ key: r.key, op: r.value, reason: 'identity-rotated' });
      dev.warnings.push(
        `device_state missing: identity rotated; ${moves.length} un-uploaded op(s) of the retired deviceId quarantined (removed from applied set, never uploaded or merged)`,
      );
    }
    // Quarantined ops also leave the applied set (ops_inbox). Otherwise new ops would carry them in vv,
    // and other devices, which never receive unuploaded ops, would wait on them forever.
    const quarantineWrites = [];
    for (const m of moves) {
      dev.quarantine.set(m.op.opId, { op: m.op, reason: m.reason });
      dev.inbox.delete(m.op.opId);
      quarantineWrites.push({ op: 'delete', store: 'ops_pending', key: m.key });
      quarantineWrites.push({ op: 'delete', store: 'ops_inbox', key: m.op.opId });
      quarantineWrites.push({ op: 'put', store: 'ops_quarantine', key: m.op.opId, value: { op: m.op, reason: m.reason } });
    }
    if (moves.length && stateRow) dev.warnings.push(`${moves.length} foreign pending op(s) quarantined and removed from applied set (deviceId mismatch)`);
    settle(dev);
    const own = computeV(dev.inbox)[dev.state.deviceId] ?? 0;
    const failClosed = dev.state.deviceSeq > 0 && own !== dev.state.deviceSeq;
    if (failClosed) dev.warnings.push('INVARIANT: V_local[own] != deviceSeq; writes disabled (fail-closed, prototype assumption)');
    const r = new Replica(db, dev, opts);
    r.failClosed = failClosed;
    const stateWrites = diffWrites(
      { state: stateRow ?? null, inbox: new Map(), pending: new Map() },
      { state: dev.state, inbox: new Map(), pending: new Map() },
    ).filter((w) => w.store === 'device_state');
    await db.commit([...stateWrites, ...quarantineWrites], { abortAfter: opts.openAbortAfter });
    return r;
  }

  _mutate(fn) {
    const run = async () => {
      if (this.failClosed) throw new Error('fail-closed: writes disabled after invariant violation');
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
