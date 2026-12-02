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

  static async open(factory, name, opts = {}) {
    const db = await DeviceDb.open(factory, name);
    const stateRow = await db.get('device_state', 'self');
    const inboxRows = await db.getAllEntries('ops_inbox');
    const pendingRows = await db.getAllEntries('ops_pending');
    const dev = newDevice(randomUUID());
    dev.inbox = new Map(inboxRows.map((r) => [r.key, { op: r.value.op, state: r.value.state }]));
    dev.pending = new Map(pendingRows.map((r) => [r.key, r.value]));
    const maxLc = Math.max(0, ...[...dev.inbox.values()].map((e) => e.op.lc));
    if (stateRow) {
      dev.state = { ...stateRow };
      if (dev.state.lc < maxLc) {
        dev.warnings.push(`lc repaired upward ${dev.state.lc} -> ${maxLc}`);
        dev.state.lc = maxLc;
      }
    } else {
      // §7.B / §21.8A: device_state lost -> rotate identity, lc rebuilt from known ops.
      dev.state = { deviceId: randomUUID(), deviceSeq: 0, lc: maxLc };
      dev.warnings.push('device_state missing: identity rotated');
    }
    settle(dev);
    const own = computeV(dev.inbox)[dev.state.deviceId] ?? 0;
    const failClosed = dev.state.deviceSeq > 0 && own !== dev.state.deviceSeq;
    if (failClosed) dev.warnings.push('INVARIANT: V_local[own] != deviceSeq; writes disabled (fail-closed, prototype assumption)');
    const r = new Replica(db, dev, opts);
    r.failClosed = failClosed;
    await db.commit(diffWrites(
      { state: stateRow ?? null, inbox: new Map(), pending: new Map() },
      { state: dev.state, inbox: new Map(), pending: new Map() },
    ).filter((w) => w.store === 'device_state'));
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
