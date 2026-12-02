// IndexedDB atomicity, restart recovery, invariant fail-closed, and two-device persistence.
// Runs on fake-indexeddb (spec-compliant IDB in Node). iOS Safari is NOT covered here (see README).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { Replica } from '../src/replica.js';
import { DeviceDb } from '../src/store.js';
import { makeDeviceFile } from '../src/cloud.js';
import { Cloud } from '../src/cloud.js';
import { makeLegacyOp } from '../src/ops.js';

const fresh = () => new IDBFactory();
const txt = (rep) => rep.visible();

test('open creates a device identity and reopen keeps it', async () => {
  const f = fresh();
  const r1 = await Replica.open(f, 'zv');
  const id = r1.state().deviceId;
  const r2 = await Replica.open(f, 'zv');
  assert.equal(r2.state().deviceId, id);
});

test('createOp commits device_state, ops_inbox and ops_pending together; reopen sees all three', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'apple' }, 't');
  const back = await Replica.open(f, 'zv');
  assert.equal(back.state().deviceSeq, 1);
  assert.equal(back.inboxSize(), 1);
  assert.equal(back.pendingOps().length, 1);
  assert.equal(txt(back).w1.text, 'apple');
});

test('fault injection: abort after 2nd of 3 writes leaves NOTHING persisted and memory unchanged', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  r.commitOpts = { abortAfter: 2 };
  await assert.rejects(r.createOp('upsert', 'w1', { id: 'w1', text: 'x' }, 't'), /aborted/);
  assert.equal(r.state().deviceSeq, 0, 'memory unchanged');
  assert.equal(r.inboxSize(), 0);
  const back = await Replica.open(f, 'zv');
  assert.equal(back.state().deviceSeq, 0, 'device_state rolled back');
  assert.equal(back.inboxSize(), 0, 'no ops_inbox row');
  assert.equal(back.pendingOps().length, 0, 'no ops_pending row');
});

test('fault injection: abort after 1st write also leaves nothing persisted', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  r.commitOpts = { abortAfter: 1 };
  await assert.rejects(r.createOp('upsert', 'w1', { id: 'w1', text: 'x' }, 't'));
  const back = await Replica.open(f, 'zv');
  assert.equal(back.state().deviceSeq, 0);
  assert.equal(back.inboxSize(), 0);
});

test('negative control: splitting the commit into two transactions CAN leave seq without op', async () => {
  // This shows why §21.0A requires one transaction. The invariant check must then fail closed.
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  const db = await DeviceDb.open(f, 'zv');
  const seqRow = await db.get('device_state', 'self');
  // tx 1 (succeeds): advance device_state only
  await db.commit([{ op: 'put', store: 'device_state', key: 'self', value: { ...seqRow, deviceSeq: 1, lc: 1 } }]);
  // tx 2 (aborted): the op write never lands
  await assert.rejects(db.commit([
    { op: 'put', store: 'ops_inbox', key: 'sha256:' + '1'.repeat(64), value: { op: {}, state: 'applied' } },
    { op: 'put', store: 'ops_pending', key: 1, value: {} },
  ], { abortAfter: 1 }));
  const back = await Replica.open(f, 'zv');
  assert.equal(back.state().deviceSeq, 1, 'seq advanced without its op (split-transaction hazard)');
  assert.equal(back.inboxSize(), 0);
  // assumption under test: invariant violation fails closed (writes refused)
  await assert.rejects(back.createOp('upsert', 'w2', {}, 't'), /fail-closed/);
  assert.ok(back.warnings().some((w) => /fail-closed/.test(w)));
});

test('device_state lost: identity rotates and lc is rebuilt >= max applied lc', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  for (let i = 0; i < 3; i++) await r.createOp('upsert', 'w' + i, { id: 'w' + i, text: 'x' }, 't');
  const oldId = r.state().deviceId;
  const db = await DeviceDb.open(f, 'zv');
  await db.commit([{ op: 'delete', store: 'device_state', key: 'self' }]);
  const back = await Replica.open(f, 'zv');
  assert.notEqual(back.state().deviceId, oldId);
  assert.equal(back.state().deviceSeq, 0);
  assert.ok(back.state().lc >= 3, `lc ${back.state().lc} should be >= 3`);
  assert.ok(back.warnings().some((w) => /identity rotated/.test(w)));
});

test('lc lower than applied ops is repaired upward on open, never decreased', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  for (let i = 0; i < 4; i++) await r.createOp('upsert', 'w' + i, {}, 't');
  const db = await DeviceDb.open(f, 'zv');
  const row = await db.get('device_state', 'self');
  await db.commit([{ op: 'put', store: 'device_state', key: 'self', value: { ...row, lc: 1 } }]);
  const back = await Replica.open(f, 'zv');
  assert.equal(back.state().lc, 4);
  assert.ok(back.warnings().some((w) => /repaired/.test(w)));
});

test('two concurrent createOp calls get unique, contiguous seqs (queue serializes)', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  const [a, b] = await Promise.all([
    r.createOp('upsert', 'w1', {}, 't'),
    r.createOp('upsert', 'w2', {}, 't'),
  ]);
  assert.deepEqual([a.deviceSeq, b.deviceSeq].sort(), [1, 2]);
  const back = await Replica.open(f, 'zv');
  assert.equal(back.state().deviceSeq, 2);
  assert.equal(back.inboxSize(), 2);
});

test('invalid op from network is rejected and nothing is persisted', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  const bad = makeLegacyOp({ kind: 'delete', wordId: 'x', fromMd5: 'a'.repeat(32), toMd5: 'b'.repeat(32) });
  const res = await r.receive([bad]);
  assert.equal(res.accepted, 0);
  assert.equal(res.rejected.length, 1);
  const back = await Replica.open(f, 'zv');
  assert.equal(back.inboxSize(), 0);
});

test('two replicas over IDB: offline edits, cloud resync, both reopen to the same state', async () => {
  const fa = fresh(), fb = fresh();
  const a = await Replica.open(fa, 'zv'), b = await Replica.open(fb, 'zv');
  const cloud = new Cloud();
  await a.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  await b.createOp('upsert', 'w2', { id: 'w2', text: 'b' }, 't');
  for (const rep of [a, b]) {
    const ops = rep.pendingOps();
    const { name, file } = makeDeviceFile(rep.state().deviceId, ops);
    cloud.put(name, file);
    await rep.markUploaded(ops.map((o) => o.deviceSeq));
  }
  await a.receive(cloud.allOps());
  await b.receive(cloud.allOps());
  const a2 = await Replica.open(fa, 'zv'), b2 = await Replica.open(fb, 'zv');
  assert.deepEqual(txt(a2), txt(b2));
  assert.deepEqual(Object.keys(txt(a2)).sort(), ['w1', 'w2']);
  assert.equal(a2.pendingOps().length, 0);
});

test('migration add-only through a persisted replica survives restart', async () => {
  const f = fresh();
  const r = await Replica.open(f, 'zv');
  await r.receive([makeLegacyOp({ kind: 'upsert', wordId: 'o1', payload: { id: 'o1', text: 'old' } })]);
  const back = await Replica.open(f, 'zv');
  assert.equal(txt(back).o1.text, 'old');
});
