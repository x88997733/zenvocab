// Identity rotation and un-uploaded (pending) operations (R3.5 §7.B, §7.K, §21.8A).
// Every test lists: input -> expected -> actual (asserted). Runs on fake-indexeddb, not iOS.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { Replica } from '../storage/replica.js';
import { DeviceDb } from '../storage/db.js';
import { makeDeviceFile, verifyOpsFile } from './support/memoryDrive.js';
import { openR, cloudFor } from './storage-helpers.js';

// Upload the given pending seqs of a replica to the cloud stand-in bound to its factory (contiguous from first seq).
function uploadSeqs(f, rep, seqs) {
  const ops = rep.pendingOps().filter((o) => seqs.includes(o.deviceSeq));
  const { name, file } = makeDeviceFile(rep.state().deviceId, ops);
  cloudFor(f).put(name, file);
}

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

// Remove device_state only, simulating loss (browser clears one store / corrupted row).
async function loseDeviceState(factory) {
  const db = await DeviceDb.open(factory, 'zv');
  await db.commit([{ op: 'delete', store: 'device_state', key: 'self' }]);
}

async function rawStore(factory, store) {
  const db = await DeviceDb.open(factory, 'zv');
  return db.getAllEntries(store);
}

// Snapshot everything that must be unchanged by a normal reopen.
function snapshot(rep) {
  return {
    deviceId: rep.state().deviceId,
    deviceSeq: rep.state().deviceSeq,
    lc: rep.state().lc,
    pending: rep.pendingOps().map((o) => [o.deviceSeq, o.opId]),
    inbox: rep.inboxSize(),
    quarantine: rep.quarantined().map((q) => q.opId),
    visible: rep.visible(),
  };
}

test('T-ID-01 device_state lost, no pending ops: rotates, nothing quarantined, seq starts at 0', async () => {
  // input: 2 ops created, both uploaded (markUploaded), then device_state deleted
  // expected: new deviceId (UUIDv4), deviceSeq 0, pending 0, quarantine 0
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  await r.createOp('upsert', 'w2', { id: 'w2', text: 'b' }, 't');
  uploadSeqs(f, r, [1, 2]);
  await r.markUploaded([1, 2]);
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  assert.notEqual(back.state().deviceId, oldId);
  assert.match(back.state().deviceId, UUID_V4);
  assert.equal(back.state().deviceSeq, 0);
  assert.equal(back.pendingOps().length, 0);
  assert.equal(back.quarantined().length, 0);
  assert.equal(back.inboxSize(), 2, 'old applied ops kept in inbox');
  assert.ok(back.warnings().some((w) => /0 un-uploaded retired op\(s\) quarantined/.test(w)));
});

test('T-ID-02 device_state lost with 2 un-uploaded ops: both moved to quarantine, none left in ops_pending', async () => {
  // input: 2 ops created, NOT uploaded, then device_state deleted
  // expected: pending [], quarantine has both old opIds with reason identity-rotated, ops_pending store empty
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  const oldId = r.state().deviceId;
  const o1 = await r.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  const o2 = await r.createOp('upsert', 'w2', { id: 'w2', text: 'b' }, 't');
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  assert.equal(back.pendingOps().length, 0, 'no old op in the new pending queue');
  assert.deepEqual(
    back.quarantined().map((q) => [q.deviceId === oldId, q.deviceSeq, q.reason]),
    [[true, 1, 'identity-rotated'], [true, 2, 'identity-rotated']],
  );
  assert.deepEqual(back.quarantined().map((q) => q.opId).sort(), [o1.opId, o2.opId].sort());
  assert.equal(back.inboxSize(), 0, 'quarantined ops removed from applied set');
  assert.equal((await rawStore(f, 'ops_pending')).length, 0, 'ops_pending row count');
  assert.equal((await rawStore(f, 'ops_inbox')).length, 0, 'ops_inbox row count');
  assert.equal((await rawStore(f, 'ops_quarantine')).length, 2, 'ops_quarantine row count');
});

test('T-ID-03 after rotation, new op gets deviceSeq 1, vv {}, lc above the old max', async () => {
  // input: old ops seq 1..2 (lc 1..2) pending, device_state lost, then one new op
  // expected: new deviceSeq 1, vv {}, lc = 3 (max applied lc 2 + 1), deviceId = new id
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  const n = await back.createOp('upsert', 'w3', { id: 'w3', text: 'c' }, 't');
  assert.equal(n.deviceId, back.state().deviceId);
  assert.equal(n.deviceSeq, 1);
  assert.deepEqual(n.vv, {});
  assert.equal(n.lc, 3);
  assert.equal(back.pendingOps().length, 1);
});

test('T-ID-04 old seq 2 is not overwritten or left in pending after rotation (repro of the pre-fix bug)', async () => {
  // input: old pending seq 1 (w1), seq 2 (w2); rotation; new op (seq 1, w3)
  // pre-fix actual: pending = [NEW seq1 w3, OLD seq2 w2]  (mixed identity, old seq1 overwritten)
  // expected: pending = [NEW seq1 w3] only; old ops only in quarantine
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  await back.createOp('upsert', 'w3', {}, 't');
  const pend = back.pendingOps();
  assert.deepEqual(pend.map((o) => [o.deviceId === oldId, o.deviceSeq, o.wordId]), [[false, 1, 'w3']]);
  assert.equal(back.quarantined().length, 2);
});

test('T-ID-05 new and old ops are never mixed in one upload file', async () => {
  // input: rotation with 2 old pending ops, then 2 new ops on the new identity
  // expected: makeDeviceFile(newId, pendingOps()) verifies; contains only new-id ops; no quarantined opId present
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  await back.createOp('upsert', 'w3', {}, 't');
  await back.createOp('upsert', 'w4', {}, 't');
  const ops = back.pendingOps();
  const { name, file } = makeDeviceFile(back.state().deviceId, ops);
  assert.equal(verifyOpsFile(file).ok, true);
  const quarantinedIds = new Set(back.quarantined().map((q) => q.opId));
  assert.ok(ops.every((o) => o.deviceId === back.state().deviceId));
  assert.ok(ops.every((o) => !quarantinedIds.has(o.opId)));
  assert.match(name, /^zenvocab\.ops\.[0-9a-f-]{36}\.000001-000002\.json$/);
});

test('T-ID-06 restart after rotation is stable: identity, seq, pending, quarantine unchanged on every reopen', async () => {
  // input: rotation with 2 old pending ops; open 3 times in a row
  // expected: snapshot identical across opens 2 and 3; no second rotation warning
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  await loseDeviceState(f);
  const first = await openR(f, 'zv');
  await first.createOp('upsert', 'w3', {}, 't');
  const second = await openR(f, 'zv');
  const s2 = snapshot(second);
  const third = await openR(f, 'zv');
  assert.deepEqual(snapshot(third), s2);
  assert.equal(third.warnings().filter((w) => /identity rotated/.test(w)).length, 0);
  assert.equal(third.state().deviceSeq, 1);
});

test('T-ID-07 normal reopen leaves identity, deviceSeq, lc, pending, inbox and quarantine unchanged', async () => {
  // input: 3 ops created (1 uploaded, 2 pending), normal close and reopen
  // expected: snapshot before close == snapshot after reopen; quarantine empty; no rotation warning
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', {}, 't');
  await r.markUploaded([1]);
  await r.createOp('upsert', 'w2', {}, 't');
  await r.createOp('upsert', 'w3', {}, 't');
  const before = snapshot(r);
  const back = await openR(f, 'zv');
  assert.deepEqual(snapshot(back), before);
  assert.equal(back.quarantined().length, 0);
  assert.equal(back.warnings().filter((w) => /rotated|quarantined/.test(w)).length, 0);
  assert.deepEqual(back.pendingOps().map((o) => o.deviceSeq), [2, 3]);
});

test('T-ID-08 foreign pending op (applied, un-uploaded) under an existing device_state is quarantined, identity kept', async () => {
  // input: normal device with one own pending op (seq 1); a foreign op (seq 2, applied in ops_inbox and pending)
  //        injected for another deviceId that the cloud does not hold
  // expected: identity and own pending unchanged; foreign op moved to quarantine with reason foreign-pending
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  const own = r.state().deviceId;
  await r.createOp('upsert', 'w1', {}, 't');
  const foreignId = '99999999-9999-4999-8999-999999999999';
  const foreign = { ...r.pendingOps()[0], deviceId: foreignId, deviceSeq: 2, opId: 'sha256:' + 'e'.repeat(64) };
  const db = await DeviceDb.open(f, 'zv');
  await db.commit([
    { op: 'put', store: 'ops_pending', key: 2, value: foreign },
    { op: 'put', store: 'ops_inbox', key: foreign.opId, value: { op: foreign, state: 'applied' } },
  ]);
  const back = await openR(f, 'zv');
  assert.equal(back.recovery().status, 'ok');
  assert.equal(back.state().deviceId, own);
  assert.deepEqual(back.pendingOps().map((o) => o.deviceSeq), [1]);
  assert.deepEqual(back.quarantined().map((q) => [q.deviceId === foreignId, q.deviceSeq, q.reason]), [[true, 2, 'foreign-pending']]);
  assert.equal((await rawStore(f, 'ops_pending')).length, 1);
});

test('T-ID-09 quarantined ops survive restart and are not re-queued as pending', async () => {
  // input: rotation with 1 old pending op; reopen twice
  // expected: quarantine count 1 both times; pending 0 both times
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', {}, 't');
  await loseDeviceState(f);
  const a = await openR(f, 'zv');
  const b = await openR(f, 'zv');
  assert.equal(a.quarantined().length, 1);
  assert.equal(b.quarantined().length, 1);
  assert.equal(b.pendingOps().length, 0);
});

test('T-ID-10 isolation outcome (labelled, not approved): un-uploaded word is no longer visible locally', async () => {
  // input: rotation with old pending op w1 = "lost" (never uploaded)
  // expected: not visible on this device (not in applied set), still present in ops_quarantine for manual recovery
  // This is a user-visible change. The data is kept, not deleted. Recovery policy is an open decision (see README).
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'lost' }, 't');
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  assert.equal(back.visible().w1, undefined, 'not visible: isolated from applied set');
  assert.equal(back.quarantined()[0].wordId, 'w1', 'kept in quarantine');
  assert.equal(back.pendingOps().length, 0, 'not in upload queue');
});

test('T-ID-11 only the un-uploaded tail is quarantined; uploaded old ops stay applied', async () => {
  // input: old seq 1 uploaded (markUploaded), seq 2 pending, then device_state lost
  // expected: seq 1 (w1) still visible and applied; seq 2 (w2) quarantined and not visible
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'uploaded' }, 't');
  await r.createOp('upsert', 'w2', { id: 'w2', text: 'pending' }, 't');
  uploadSeqs(f, r, [1]);
  await r.markUploaded([1]);
  await loseDeviceState(f);
  const back = await openR(f, 'zv');
  assert.equal(back.visible().w1.text, 'uploaded');
  assert.equal(back.visible().w2, undefined);
  assert.deepEqual(back.quarantined().map((q) => q.deviceSeq), [2]);
});

test('T-ID-12 other device applies the new identity ops without waiting on quarantined ops', async () => {
  // input: A-old uploads seq 1 only; seq 2 is quarantined after loss; A-new creates op; B downloads cloud files
  // expected: A-new op is applied on B (not verified-waiting); B shows w3 and w1, never w2
  const { MemoryDrive } = await import('./support/memoryDrive.js');
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'uploaded' }, 't');
  await r.createOp('upsert', 'w2', { id: 'w2', text: 'lost' }, 't');
  const cloud = cloudFor(f);
  uploadSeqs(f, r, [1]);
  await r.markUploaded([1]);
  await loseDeviceState(f);
  const a2 = await openR(f, 'zv');
  await a2.createOp('upsert', 'w3', { id: 'w3', text: 'new' }, 't');
  const nf = makeDeviceFile(a2.state().deviceId, a2.pendingOps());
  cloud.put(nf.name, nf.file);
  const b = await openR(new IDBFactory(), 'zv');
  await b.receive(cloud.allOps());
  assert.equal(b.visible().w3.text, 'new');
  assert.equal(b.visible().w1.text, 'uploaded');
  assert.equal(b.visible().w2, undefined);
  assert.equal(b.waitingCount(), 0);
});

test('T-ID-13 rotation commit aborted midway: nothing persisted; next open quarantines once', async () => {
  // input: rotation with 2 old pending ops; open with openAbortAfter=2 (abort after 2nd of 4+ writes)
  // expected: open rejects; ops_pending still has the 2 old rows; no ops_quarantine rows; device_state unchanged
  // then a normal open: quarantine has exactly 2 entries, pending 0
  const f = new IDBFactory();
  const r = await openR(f, 'zv');
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  await loseDeviceState(f);
  await assert.rejects(openR(f, 'zv', { openAbortAfter: 2 }), /aborted/);
  assert.equal((await rawStore(f, 'ops_pending')).length, 2, 'old rows not deleted by aborted tx');
  assert.equal((await rawStore(f, 'ops_quarantine')).length, 0, 'no partial quarantine');
  assert.equal((await rawStore(f, 'device_state')).length, 0, 'device_state not written');
  const back = await openR(f, 'zv');
  assert.equal(back.quarantined().length, 2);
  assert.equal(back.pendingOps().length, 0);
  assert.equal((await rawStore(f, 'ops_pending')).length, 0);
});
