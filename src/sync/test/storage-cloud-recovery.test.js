// MemoryDrive-aware identity rotation (task 1) and cloud-checked deviceId uniqueness (task 2).
// MemoryDrive = in-memory stand-in only. No Google Drive, no network. Every case: input -> expected -> actual (asserted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { Replica } from '../storage/replica.js';
import { DeviceDb } from '../storage/db.js';
import { MemoryDrive, makeDeviceFile } from './support/memoryDrive.js';
import { makeDeviceOp } from '../ops.js';
import { canonical } from '../canon.js';
import { newDevice, receive, visibleWords } from '../core.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const ID_X = '11111111-1111-4111-8111-111111111111';
const ID_Y = '22222222-2222-4222-8222-222222222222';
const ID_Z = '33333333-3333-4333-8333-333333333333';
const ID_W = '44444444-4444-4444-8444-444444444444';

const rawStore = async (f, store) => (await DeviceDb.open(f, 'zv')).getAllEntries(store);
const loseState = async (f) => (await DeviceDb.open(f, 'zv')).commit([{ op: 'delete', store: 'device_state', key: 'self' }]);
const putOps = (cloud, deviceId, ops) => {
  const { name, file } = makeDeviceFile(deviceId, ops);
  cloud.put(name, file);
  return name;
};
const gen = (...ids) => { let i = 0; return () => ids[Math.min(i++, ids.length - 1)]; };

// Build an old device with n local ops (all pending). Returns { f, cloud, rep, oldId, ops }.
async function oldDevice(n) {
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const rep = await Replica.open(f, 'zv', { cloud });
  for (let i = 1; i <= n; i++) await rep.createOp('upsert', 'w' + i, { id: 'w' + i, text: 't' + i }, 't');
  return { f, cloud, rep, oldId: rep.state().deviceId, ops: rep.pendingOps() };
}

// ---------- Task 1: cloud-aware rotation ----------

test('CR-01 pending, not uploaded, cloud reliably empty for the old id: quarantined', async () => {
  // input: 2 ops pending, nothing in cloud, device_state lost
  // expected: both quarantined (identity-rotated); none confirmed; recovery ok
  const { f, cloud } = await oldDevice(2);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.equal(back.recovery().status, 'ok');
  assert.deepEqual(back.recovery().quarantined.length, 2);
  assert.deepEqual(back.recovery().confirmedUploaded, []);
  assert.equal(back.pendingOps().length, 0);
});

test('CR-02 uploaded to cloud but markUploaded never ran (crash): confirmed, stays applied, not quarantined', async () => {
  // input: op seq 1 uploaded to cloud; local pending row still present; device_state lost
  // expected: pending row dropped; op stays in applied set; word still visible; no quarantine
  const { f, cloud, rep, oldId, ops } = await oldDevice(1);
  putOps(cloud, oldId, ops);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.deepEqual(back.recovery().confirmedUploaded, [ops[0].opId]);
  assert.deepEqual(back.recovery().quarantined, []);
  assert.equal(back.visible().w1.text, 't1');
  assert.equal(back.quarantined().length, 0);
  assert.equal((await rawStore(f, 'ops_pending')).length, 0);
  assert.equal((await rawStore(f, 'ops_inbox')).length, 1);
});

test('CR-03 partial: seq 1 uploaded, seq 2-3 not: 1 confirmed and visible, 2-3 quarantined', async () => {
  // input: 3 pending ops; cloud has seq 1 only; device_state lost
  // expected: confirmed [seq1]; quarantined [seq2, seq3]; visible w1 only
  const { f, cloud, oldId, ops } = await oldDevice(3);
  putOps(cloud, oldId, [ops[0]]);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.deepEqual(back.recovery().confirmedUploaded, [ops[0].opId]);
  assert.deepEqual(back.quarantined().map((q) => q.deviceSeq), [2, 3]);
  assert.deepEqual(Object.keys(back.visible()), ['w1']);
});

test('CR-04 cloud sequence gap (seq 2 file missing): halt, no writes, data kept; restoring the file resumes', async () => {
  // input: cloud has seq 1 and seq 3 (separate files), seq 2 missing; 3 pending; device_state lost
  // expected: halt reason cloud-status-unknown (gap); ops_pending 3 rows, no quarantine, no device_state
  // then: seq 2 file restored -> reopen confirms all three
  const { f, cloud, oldId, ops } = await oldDevice(3);
  const n1 = putOps(cloud, oldId, [ops[0]]);
  const n2 = putOps(cloud, oldId, [ops[1]]);
  const n3 = putOps(cloud, oldId, [ops[2]]);
  cloud.files.delete(n2);
  await loseState(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().status, 'halted');
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.match(halt.recovery().detail.why, /gap at seq 2/);
  assert.equal((await rawStore(f, 'ops_pending')).length, 3);
  assert.equal((await rawStore(f, 'ops_quarantine')).length, 0);
  assert.equal((await rawStore(f, 'device_state')).length, 0);
  assert.equal(halt.state().deviceId, null);
  await assert.rejects(halt.createOp('upsert', 'x', {}, 't'), /halted: cloud-status-unknown/);
  assert.equal(putOps(cloud, oldId, [ops[1]]), n2, 'restored file has the original name');
  assert.ok(cloud.files.has(n1) && cloud.files.has(n3));
  const back = await Replica.open(f, 'zv', { cloud });
  assert.equal(back.recovery().status, 'ok');
  assert.equal(back.recovery().confirmedUploaded.length, 3);
  assert.equal(back.quarantined().length, 0);
  assert.equal(Object.keys(back.visible()).length, 3);
});

test('CR-05 cloud file fails content verification: halt, data kept, nothing overwritten', async () => {
  // input: cloud file for seq 1 altered (ops content changed, opsSha256 not updated)
  // expected: halt reason cloud-status-unknown (file verification failed); pending intact; cloud file unchanged
  const { f, cloud, oldId, ops } = await oldDevice(1);
  const name = putOps(cloud, oldId, ops);
  const tampered = { ...cloud.files.get(name), ops: [{ ...ops[0], payload: { id: 'w1', text: 'evil' } }] };
  cloud.files.set(name, tampered);
  await loseState(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.match(halt.recovery().detail.why, /verification failed/);
  assert.equal((await rawStore(f, 'ops_pending')).length, 1);
  assert.equal(cloud.files.get(name), tampered, 'cloud file not overwritten');
});

test('CR-06 cloud listing failure: halt, no writes; recovers when listing returns', async () => {
  // input: cloud listing fails; 2 pending ops; device_state lost
  // expected: halt; then listing restored -> rotation proceeds and quarantines both
  const { f, cloud } = await oldDevice(2);
  await loseState(f);
  cloud.faults.listFail = true;
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.equal((await rawStore(f, 'ops_pending')).length, 2);
  cloud.faults.listFail = false;
  const back = await Replica.open(f, 'zv', { cloud });
  assert.equal(back.recovery().status, 'ok');
  assert.equal(back.quarantined().length, 2);
});

test('CR-07 cloud listing incomplete: treated as unknown, halt', async () => {
  // input: cloud reports incomplete listing; 1 pending op; device_state lost
  // expected: halt reason cloud-status-unknown (listing incomplete); no quarantine written
  const { f, cloud } = await oldDevice(1);
  await loseState(f);
  cloud.faults.listIncomplete = true;
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.match(halt.recovery().detail.why, /incomplete/);
  assert.equal((await rawStore(f, 'ops_quarantine')).length, 0);
});

test('CR-08 cloud holds a DIFFERENT op at the same seq: halt cloud-conflict, nothing overwritten', async () => {
  // input: cloud seq 1 file contains a valid op with same deviceId/seq but different content
  // expected: halt reason cloud-conflict; local pending intact; cloud file unchanged
  const { f, cloud, oldId, ops } = await oldDevice(1);
  const other = makeDeviceOp({ deviceId: oldId, deviceSeq: 1, lc: 1, vv: {}, kind: 'upsert', wordId: 'other', payload: { id: 'other' }, updatedAt: 't' });
  const name = putOps(cloud, oldId, [other]);
  await loseState(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-conflict');
  assert.equal((await rawStore(f, 'ops_pending')).length, 1);
  assert.equal(canonical(cloud.files.get(name).ops[0]), canonical(other));
});

test('CR-09 rotation with no cloud configured: halt no-cloud, no writes', async () => {
  // input: device_state lost, no cloud option
  // expected: halt reason no-cloud (identity cannot be cloud-checked); nothing written
  const f = new IDBFactory();
  const r = await Replica.open(f, 'zv', {});
  assert.equal(r.recovery().reason, 'no-cloud');
  assert.equal((await rawStore(f, 'device_state')).length, 0);
});

test('CR-10 mixed recovery is stable across restarts (no further changes)', async () => {
  // input: seq 1 confirmed, seq 2-3 quarantined; open, then reopen twice
  // expected: same identity, pending, quarantine and visible state on every open
  const { f, cloud, oldId, ops } = await oldDevice(3);
  putOps(cloud, oldId, [ops[0]]);
  await loseState(f);
  const first = await Replica.open(f, 'zv', { cloud });
  const snap = (r) => JSON.stringify({ id: r.state().deviceId, seq: r.state().deviceSeq, q: r.quarantined(), v: r.visible(), p: r.pendingOps().length });
  const s1 = snap(first);
  const second = await Replica.open(f, 'zv', { cloud });
  const third = await Replica.open(f, 'zv', { cloud });
  assert.equal(snap(second), s1);
  assert.equal(snap(third), s1);
  assert.equal(second.recovery().mode, 'normal');
});

test('CR-11 after mixed recovery, new ops are causally clean: vv references only the confirmed prefix; another device applies them', async () => {
  // input: seq 1 confirmed (in cloud), seq 2 quarantined; new device creates one op; device B downloads cloud
  // expected: new op vv = { oldId: 1 }; B shows w1 and the new word, not w2; B has nothing waiting
  const { f, cloud, oldId, ops } = await oldDevice(2);
  putOps(cloud, oldId, [ops[0]]);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  const n = await back.createOp('upsert', 'w9', { id: 'w9', text: 'new' }, 't');
  assert.deepEqual(n.vv, { [oldId]: 1 });
  putOps(cloud, back.state().deviceId, back.pendingOps());
  const b = newDevice(ID_W);
  receive(b, cloud.allOps());
  const vis = visibleWords(b);
  assert.equal(vis.w1.text, 't1');
  assert.equal(vis.w9.text, 'new');
  assert.equal(vis.w2, undefined);
  assert.equal([...b.inbox.values()].filter((e) => e.state === 'verified').length, 0);
});

// ---------- Task 2: cloud-checked deviceId uniqueness ----------

test('UU-01 first UUID already has a cloud file, second is free: second chosen, attempts 2', async () => {
  // input: generator returns X then Y; cloud already has an operation file for X
  // expected: deviceId Y; uuidAttempts 2; cloud has no files for Y
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  putOps(cloud, ID_X, [makeDeviceOp({ deviceId: ID_X, deviceSeq: 1, lc: 1, vv: {}, kind: 'upsert', wordId: 's', payload: { id: 's' }, updatedAt: 't' })]);
  const r = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_X, ID_Y) });
  assert.equal(r.state().deviceId, ID_Y);
  assert.equal(r.recovery().uuidAttempts, 2);
  assert.equal(cloud.listDeviceFiles(ID_Y).count, 0);
});

test('UU-02 several collisions then success: attempts 4, final id confirmed free', async () => {
  // input: generator returns X, Y, Z (all with cloud files), then W (free)
  // expected: deviceId W; attempts 4; cloud listing for W reliable and empty
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  for (const id of [ID_X, ID_Y, ID_Z]) {
    putOps(cloud, id, [makeDeviceOp({ deviceId: id, deviceSeq: 1, lc: 1, vv: {}, kind: 'upsert', wordId: 's', payload: { id: 's' }, updatedAt: 't' })]);
  }
  const r = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_X, ID_Y, ID_Z, ID_W) });
  assert.equal(r.state().deviceId, ID_W);
  assert.equal(r.recovery().uuidAttempts, 4);
  const listing = cloud.listDeviceFiles(ID_W);
  assert.equal(listing.reliable, true);
  assert.equal(listing.count, 0);
});

test('UU-03 cloud listing fails during uniqueness: halt, not treated as unique, no device_state', async () => {
  // input: listing fails; generator returns X
  // expected: halt uniqueness-unverified; no deviceId exposed; no device_state written
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  cloud.faults.listFail = true;
  const r = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_X) });
  // The applied/import check runs before uniqueness and also fails closed on a failed listing.
  // Either way the open halts; uniqueness is never assumed.
  assert.equal(r.recovery().status, 'halted');
  assert.equal(r.recovery().reason, 'cloud-status-unknown');
  assert.equal(r.state().deviceId, null);
  assert.equal((await rawStore(f, 'device_state')).length, 0);
});

test('UU-04 collisions exhaust the retry budget: halt uniqueness-retry-exhausted', async () => {
  // input: every generated id (X) already has a cloud file; maxUuidAttempts 3
  // expected: halt with attempts 3; nothing written
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  putOps(cloud, ID_X, [makeDeviceOp({ deviceId: ID_X, deviceSeq: 1, lc: 1, vv: {}, kind: 'upsert', wordId: 's', payload: { id: 's' }, updatedAt: 't' })]);
  const r = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_X), maxUuidAttempts: 3 });
  assert.equal(r.recovery().reason, 'uniqueness-retry-exhausted');
  assert.equal(r.recovery().detail.attempts, 3);
  assert.equal((await rawStore(f, 'device_state')).length, 0);
});

test('UU-05 generator returns a non-UUIDv4 value: halt invalid-generated-id', async () => {
  // input: generator returns "not-a-uuid"
  // expected: halt; no device_state written
  const f = new IDBFactory();
  const r = await Replica.open(f, 'zv', { cloud: new MemoryDrive(), newDeviceId: () => 'not-a-uuid' });
  assert.equal(r.recovery().reason, 'invalid-generated-id');
  assert.equal((await rawStore(f, 'device_state')).length, 0);
});

test('UU-06 default generator: produces a UUIDv4 and the cloud confirms no files for it', async () => {
  // input: default generator, empty cloud
  // expected: deviceId matches UUIDv4; cloud listing for that id reliable and empty; attempts 1
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  assert.match(r.state().deviceId, UUID_V4);
  assert.equal(r.recovery().uuidAttempts, 1);
  assert.deepEqual(cloud.listDeviceFiles(r.state().deviceId), { reliable: true, count: 0 });
});

test('UU-07 halted uniqueness is not silently retried: reopen after fixing listing succeeds', async () => {
  // input: listing fails on first open, then recovers
  // expected: first open halts; second open rotates to a confirmed-free id
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  cloud.faults.listFail = true;
  const first = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_X) });
  assert.equal(first.recovery().status, 'halted');
  cloud.faults.listFail = false;
  const second = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_X) });
  assert.equal(second.recovery().status, 'ok');
  assert.equal(second.state().deviceId, ID_X);
});
