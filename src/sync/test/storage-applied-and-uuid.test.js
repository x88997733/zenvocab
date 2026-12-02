// P0-1: applied operations must be provably in the cloud before rotation.
// P0-2: a new deviceId must not reuse any deviceId found in local records; quarantined ops stay out of memory and DB.
// MemoryDrive = in-memory stand-in only. No Google Drive. Each case: input -> expected -> actual (asserted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { Replica } from '../storage/replica.js';
import { DeviceDb } from '../storage/db.js';
import { MemoryDrive, makeDeviceFile, makeImportFile } from './support/memoryDrive.js';
import { makeLegacyOp } from '../ops.js';
import { canonical } from '../canon.js';

const ID_NEW = '55555555-5555-4555-8555-555555555555';
const ID_NEW2 = '66666666-6666-4666-8666-666666666666';
const STORES = ['device_state', 'ops_inbox', 'ops_pending', 'ops_quarantine'];

const rawStore = async (f, store) => (await DeviceDb.open(f, 'zv')).getAllEntries(store);
const snapAll = async (f) => {
  const out = {};
  for (const s of STORES) out[s] = canonical(await rawStore(f, s));
  return out;
};
const loseState = async (f) => (await DeviceDb.open(f, 'zv')).commit([{ op: 'delete', store: 'device_state', key: 'self' }]);
const putOps = (cloud, deviceId, ops) => {
  const { name, file } = makeDeviceFile(deviceId, ops);
  cloud.put(name, file);
  return name;
};
const gen = (...ids) => { let i = 0; return () => ids[Math.min(i++, ids.length - 1)]; };

// A remote device (Y) creates n ops and uploads each as its own file. Returns { id, ops, names }.
async function remoteDevice(cloud, n) {
  const fy = new IDBFactory();
  const y = await Replica.open(fy, 'zv', { cloud });
  for (let i = 1; i <= n; i++) await y.createOp('upsert', 'y' + i, { id: 'y' + i, text: 'remote' + i }, 't');
  const id = y.state().deviceId;
  const ops = y.pendingOps();
  const names = ops.map((op) => putOps(cloud, id, [op]));
  return { id, ops, names };
}

// ---------- P0-1: applied ops are confirmed in the cloud before rotation ----------

test('AS-01 markUploaded but cloud has no matching op: halt applied-op-not-in-cloud, nothing written', async () => {
  // input: local op w1 (seq 1) marked uploaded locally, cloud empty; device_state lost
  // expected: halt applied-op-not-in-cloud with the old deviceId and seq 1; all stores unchanged
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  await r.markUploaded([1]);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().status, 'halted');
  assert.equal(halt.recovery().reason, 'applied-op-not-in-cloud');
  assert.deepEqual(halt.recovery().detail, { deviceId: oldId, seq: 1, opId: r.inboxOpIds()[0] });
  assert.deepEqual(await snapAll(f), before);
});

test('AS-02 markUploaded and cloud holds the identical op: rotation succeeds, op stays applied and visible', async () => {
  // input: local op w1 seq 1 uploaded to cloud, markUploaded; device_state lost
  // expected: status ok; appliedChecked 1; w1 visible; new op vv references the old op
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  putOps(cloud, oldId, r.pendingOps());
  await r.markUploaded([1]);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.equal(back.recovery().status, 'ok');
  assert.equal(back.recovery().appliedChecked, 1);
  assert.equal(back.visible().w1.text, 'a');
  const n = await back.createOp('upsert', 'w2', {}, 't');
  assert.deepEqual(n.vv, { [oldId]: 1 });
});

test('AS-03 several deviceIds in the inbox, all confirmed: rotation succeeds, vv covers each', async () => {
  // input: remote Y ops (2) received from cloud; local old-id op uploaded; device_state lost
  // expected: appliedChecked 3; all words visible; new op vv = { oldId: 1, Y: 2 }
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 2);
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.receive(cloud.allOps());
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  putOps(cloud, oldId, r.pendingOps());
  await r.markUploaded([1]);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.equal(back.recovery().status, 'ok');
  assert.equal(back.recovery().appliedChecked, 3);
  assert.deepEqual(Object.keys(back.visible()).sort(), ['w1', 'y1', 'y2']);
  const n = await back.createOp('upsert', 'w9', {}, 't');
  assert.deepEqual(n.vv, { [oldId]: 1, [y.id]: 2 });
});

test('AS-04 applied remote op whose cloud file was removed: halt, names that deviceId', async () => {
  // input: device Y op applied locally, then Y's file deleted from cloud; device_state lost
  // expected: halt applied-op-not-in-cloud with Y's deviceId and seq; stores unchanged
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 1);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive(cloud.allOps());
  cloud.files.delete(y.names[0]);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'applied-op-not-in-cloud');
  assert.equal(halt.recovery().detail.deviceId, y.id);
  assert.equal(halt.recovery().detail.seq, 1);
  assert.deepEqual(await snapAll(f), before);
});

test('AS-05 applied remote op with a sequence gap in its device files: halt cloud-status-unknown', async () => {
  // input: Y has seq 1 and seq 2 applied; Y's seq 1 file removed (gap); device_state lost
  // expected: halt cloud-status-unknown with a gap reason; stores unchanged
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 2);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive(cloud.allOps());
  cloud.files.delete(y.names[0]);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.match(halt.recovery().detail.why, /gap at seq 1/);
  assert.deepEqual(await snapAll(f), before);
});

test('AS-06 cloud holds a DIFFERENT op at an applied seq: halt cloud-conflict, cloud not overwritten', async () => {
  // input: Y seq 1 applied; cloud file for Y seq 1 replaced by a valid op with different content
  // expected: halt cloud-conflict; that cloud file is unchanged; stores unchanged
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 1);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive(cloud.allOps());
  const { makeDeviceOp } = await import('../ops.js');
  const other = makeDeviceOp({ deviceId: y.id, deviceSeq: 1, lc: 1, vv: {}, kind: 'upsert', wordId: 'zz', payload: { id: 'zz' }, updatedAt: 't' });
  const replacement = makeDeviceFile(y.id, [other]).file;
  cloud.files.set(y.names[0], replacement);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-conflict');
  assert.equal(canonical(cloud.files.get(y.names[0])), canonical(replacement));
  assert.deepEqual(await snapAll(f), before);
});

test('AS-07 cloud listing unreliable: halt cloud-status-unknown, stores unchanged', async () => {
  // input: 1 pending op and 1 applied op; cloud listing fails; device_state lost
  // expected: halt; every store identical before and after the failed open
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  putOps(cloud, r.state().deviceId, [r.pendingOps()[0]]);
  await r.markUploaded([1]);
  await loseState(f);
  const before = await snapAll(f);
  cloud.faults.listIncomplete = true;
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.deepEqual(await snapAll(f), before);
});

test('AS-08 new op references only operations confirmed in the cloud', async () => {
  // input: seq 1 uploaded and marked; seq 2 pending, never uploaded; device_state lost
  // expected: seq 2 quarantined; new op vv = { old: 1 }; every vv entry is covered by the cloud view
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', {}, 't');
  putOps(cloud, oldId, r.pendingOps());
  await r.markUploaded([1]);
  await r.createOp('upsert', 'w2', {}, 't');
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.deepEqual(back.quarantined().map((q) => q.deviceSeq), [2]);
  const n = await back.createOp('upsert', 'w3', {}, 't');
  assert.deepEqual(n.vv, { [oldId]: 1 });
  for (const [dev, k] of Object.entries(n.vv)) {
    const v = cloud.view(dev);
    assert.equal(v.reliable, true);
    assert.ok(v.max >= k, `vv entry ${dev}:${k} must be confirmed in cloud`);
  }
});

test('AS-09 applied legacy op: confirmed against import files; removing the import file halts', async () => {
  // input: legacy upsert L applied from an import file, then device_state lost
  // expected: first open ok (appliedChecked 1); after the import file is removed, open halts applied-op-not-in-cloud (kind legacy)
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const L = makeLegacyOp({ kind: 'upsert', wordId: 'L1', payload: { id: 'L1', text: 'legacy' } });
  const imp = makeImportFile('b'.repeat(32), [L]);
  cloud.put(imp.name, imp.file);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive([L]);
  await loseState(f);
  const ok = await Replica.open(f, 'zv', { cloud });
  assert.equal(ok.recovery().status, 'ok');
  assert.equal(ok.recovery().appliedChecked, 1);
  assert.equal(ok.visible().L1.text, 'legacy');

  // second scenario: the import file disappears from the cloud
  cloud.files.delete(imp.name);
  await loseState(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'applied-op-not-in-cloud');
  assert.equal(halt.recovery().detail.kind, 'legacy');
});

test('AS-10 halt keeps every store byte-identical (pending + applied + quarantine candidates present)', async () => {
  // input: pending seq 1 not uploaded (quarantine candidate), applied seq 2 not in cloud; device_state lost
  // expected: halt applied-op-not-in-cloud; snapshot of all four stores unchanged
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  await r.markUploaded([2]);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().status, 'halted');
  assert.equal(halt.state().deviceId, null);
  await assert.rejects(halt.createOp('upsert', 'x', {}, 't'), /halted: applied-op-not-in-cloud/);
  assert.deepEqual(await snapAll(f), before);
});

// ---------- P0-2: new deviceId never reuses a local identity; quarantine is out of memory and DB ----------

test('LU-01 candidate equals an old pending deviceId (no cloud file): skipped, next candidate used', async () => {
  // input: pending op under oldId (never uploaded); generator returns oldId, then NEW; device_state lost
  // expected: deviceId NEW; attempts 2; localCollisions 1; cloud has no file for oldId (so only the local check saved it)
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', {}, 't');
  await loseState(f);
  assert.equal(cloud.listDeviceFiles(oldId).count, 0);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(oldId, ID_NEW) });
  assert.equal(back.state().deviceId, ID_NEW);
  assert.equal(back.recovery().uuidAttempts, 2);
  assert.equal(back.recovery().uuidInfo.localCollisions, 1);
});

test('LU-02 candidate equals a deviceId already in the inbox (remote op): skipped', async () => {
  // input: remote Y op applied (file in cloud); generator returns Y then NEW; device_state lost
  // expected: deviceId NEW; localCollisions 1
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 1);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive(cloud.allOps());
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(y.id, ID_NEW) });
  assert.equal(back.state().deviceId, ID_NEW);
  assert.equal(back.recovery().uuidInfo.localCollisions, 1);
});

test('LU-03 local collision then another local collision then success: attempts 3', async () => {
  // input: pending under oldId; remote Y applied; generator returns oldId, Y, NEW; device_state lost
  // expected: deviceId NEW; attempts 3; localCollisions 2
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 1);
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.receive(cloud.allOps());
  await r.createOp('upsert', 'w1', {}, 't');
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(oldId, y.id, ID_NEW) });
  assert.equal(back.state().deviceId, ID_NEW);
  assert.equal(back.recovery().uuidAttempts, 3);
  assert.equal(back.recovery().uuidInfo.localCollisions, 2);
});

test('LU-04 quarantined ops are absent from pendingOps(), ops_pending, and ops_inbox; not uploaded later', async () => {
  // input: 2 pending ops under oldId (not uploaded); device_state lost; then a new op and an upload of pendingOps
  // expected: quarantined ids absent from memory pending, DB pending, DB inbox; present only in ops_quarantine;
  //           re-opening after another loss does not re-queue them; the uploaded file contains no quarantined op
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  await r.createOp('upsert', 'w1', {}, 't');
  await r.createOp('upsert', 'w2', {}, 't');
  const quarantinedIds = r.pendingOps().map((o) => o.opId);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_NEW) });
  const memPending = back.pendingOps().map((o) => o.opId);
  assert.deepEqual(memPending, []);
  assert.deepEqual((await rawStore(f, 'ops_pending')), []);
  const inboxIds = (await rawStore(f, 'ops_inbox')).map((e) => e.key);
  for (const id of quarantinedIds) assert.ok(!inboxIds.includes(id) && !back.inboxOpIds().includes(id));
  assert.deepEqual((await rawStore(f, 'ops_quarantine')).map((e) => e.key).sort(), [...quarantinedIds].sort());

  const n = await back.createOp('upsert', 'w3', {}, 't');
  assert.deepEqual(back.pendingOps().map((o) => o.opId), [n.opId]);
  const names = putOps(cloud, back.state().deviceId, back.pendingOps());
  const uploaded = cloud.files.get(names).ops.map((o) => o.opId);
  assert.deepEqual(uploaded, [n.opId]);
  for (const id of quarantinedIds) assert.ok(!cloud.allOps().some((o) => o.opId === id));

  await loseState(f);
  const again = await Replica.open(f, 'zv', { cloud });
  assert.equal(again.pendingOps().length, 0, 'quarantined ops not re-queued on another rotation');
  assert.equal(again.quarantined().length, 2);
});

test('LU-05 DB and memory agree after rotation and after reopen (pending, inbox, quarantine, device_state)', async () => {
  // input: mixed state: 1 confirmed uploaded op, 1 quarantined pending op; rotation; reopen
  // expected: DB keys == in-memory views for each store; same after reopen
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', {}, 't');
  putOps(cloud, oldId, r.pendingOps());
  await r.createOp('upsert', 'w2', {}, 't');
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_NEW) });
  const check = async (rep) => {
    assert.deepEqual((await rawStore(f, 'ops_pending')).map((e) => e.key), rep.pendingOps().map((o) => o.deviceSeq));
    assert.deepEqual((await rawStore(f, 'ops_inbox')).map((e) => e.key).sort(), rep.inboxOpIds());
    assert.deepEqual((await rawStore(f, 'ops_quarantine')).map((e) => e.key).sort(), rep.quarantined().map((q) => q.opId).sort());
    assert.equal((await rawStore(f, 'device_state'))[0].value.deviceId, rep.state().deviceId);
  };
  await check(back);
  const reopened = await Replica.open(f, 'zv', { cloud });
  await check(reopened);
  assert.equal(reopened.state().deviceId, ID_NEW);
});

test('LU-06 a quarantined deviceId is never reused as a new identity on a later rotation', async () => {
  // input: first rotation quarantines an op under oldId; device_state lost again; generator returns oldId, then NEW2
  // expected: deviceId NEW2; oldId rejected because it still appears in quarantine rows
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', {}, 't');
  await loseState(f);
  await Replica.open(f, 'zv', { cloud, newDeviceId: gen(ID_NEW) });
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(oldId, ID_NEW2) });
  assert.equal(back.state().deviceId, ID_NEW2);
  assert.equal(back.recovery().uuidInfo.localCollisions, 1);
});

test('LU-07 chosen deviceId has no local record and the cloud confirms no files for it', async () => {
  // input: several local records under different ids; generator returns a colliding local id first
  // expected: chosen id is UUIDv4, absent from every local store, and cloud listing reliable and empty
  const f = new IDBFactory();
  const cloud = new MemoryDrive();
  const y = await remoteDevice(cloud, 1);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive(cloud.allOps());
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud, newDeviceId: gen(y.id, ID_NEW) });
  const id = back.state().deviceId;
  const local = [
    ...(await rawStore(f, 'ops_inbox')).map((e) => e.value.op.deviceId),
    ...(await rawStore(f, 'ops_pending')).map((e) => e.value.deviceId),
    ...(await rawStore(f, 'ops_quarantine')).map((e) => e.value.op.deviceId),
  ];
  assert.ok(!local.includes(id));
  assert.deepEqual(cloud.listDeviceFiles(id), { reliable: true, count: 0 });
});
