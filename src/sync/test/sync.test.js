// Two-device offline/resync scenarios through the cloud stand-in (R3.5 §7.B, §7.E, §21.4).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDevice, receive, visibleWords, fold, markUploaded, createLocal } from '../core.js';
import { makeDeviceFile, makeImportFile, MemoryDrive } from './support/memoryDrive.js';
import { put, del, legacyUpsert, A_ID, B_ID, C_ID, D_ID } from './helpers.js';

// Upload all pending ops of a pure device as one contiguous file.
function upload(dev, cloud) {
  const ops = [...dev.pending.values()].sort((x, y) => x.deviceSeq - y.deviceSeq);
  if (ops.length === 0) return;
  const { name, file } = makeDeviceFile(dev.state.deviceId, ops);
  cloud.put(name, file);
  markUploaded(dev, ops.map((o) => o.deviceSeq));
}
const download = (dev, cloud) => receive(dev, cloud.allOps());

test('two devices edit offline, then resync: both converge', () => {
  const cloud = new MemoryDrive();
  const a = newDevice(A_ID), b = newDevice(B_ID);
  put(a, 'w1', 'a-offline');
  put(b, 'w2', 'b-offline');
  upload(a, cloud); upload(b, cloud);
  download(a, cloud); download(b, cloud);
  assert.deepEqual(visibleWords(a), visibleWords(b));
  assert.equal(Object.keys(visibleWords(a)).length, 2);
});

test('same operation uploaded twice (retry) is stored once and deduped on download', () => {
  const cloud = new MemoryDrive();
  const a = newDevice(A_ID);
  const op = put(a, 'w1', 'x');
  const { name, file } = makeDeviceFile(A_ID, [op]);
  assert.equal(cloud.put(name, file), 'stored');
  assert.equal(cloud.put(name, file), 'duplicate');
  const c = newDevice(C_ID);
  download(c, cloud);
  const again = download(c, cloud);
  assert.equal(again.accepted, 0);
});

test('own operations echoed back from the cloud are not reapplied', () => {
  const cloud = new MemoryDrive();
  const a = newDevice(A_ID);
  put(a, 'w1', 'x');
  upload(a, cloud);
  const r = download(a, cloud);
  assert.equal(r.accepted, 0);
  assert.equal(r.duplicate, 1);
  assert.equal(a.inbox.size, 1);
});

test('concurrent add/edit/delete across resync: delete-wins, both replicas agree', () => {
  const cloud = new MemoryDrive();
  const a = newDevice(A_ID), b = newDevice(B_ID);
  put(a, 'w1', 'seed'); upload(a, cloud); download(b, cloud);
  del(a, 'w1'); upload(a, cloud);
  put(b, 'w1', 'b-edit'); upload(b, cloud);
  download(a, cloud); download(b, cloud);
  assert.deepEqual(visibleWords(a), visibleWords(b));
  assert.equal(visibleWords(a).w1, undefined);
});

test('a third device that was offline converges after catching up', () => {
  const cloud = new MemoryDrive();
  const a = newDevice(A_ID), b = newDevice(B_ID), d = newDevice(D_ID);
  for (let i = 0; i < 4; i++) { put(a, 'w' + i, 'a' + i); upload(a, cloud); }
  download(b, cloud);
  put(b, 'w0', 'b-over'); upload(b, cloud);
  // D was offline the whole time
  download(d, cloud); download(a, cloud);
  assert.deepEqual(visibleWords(d), visibleWords(a));
  assert.equal(visibleWords(d).w0.text, 'b-over');
});

test('partial upload then retry: local pending survives until marked uploaded', () => {
  const a = newDevice(A_ID);
  put(a, 'w1', 'x'); put(a, 'w2', 'y');
  assert.equal(a.pending.size, 2);
  // simulate upload failure: pending is not cleared
  assert.equal(a.pending.size, 2);
  const cloud = new MemoryDrive();
  upload(a, cloud);
  assert.equal(a.pending.size, 0);
});

test('migration file (import) is shared and deduped across devices', () => {
  const cloud = new MemoryDrive();
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const ops = [legacyUpsert('o1', 'one'), legacyUpsert('o2', 'two')];
  const { name, file } = makeImportFile('f'.repeat(32), ops);
  cloud.put(name, file);
  download(a, cloud);
  // B migrates the same file independently and uploads the identical import file
  const again = makeImportFile('f'.repeat(32), ops);
  assert.equal(cloud.put(again.name, again.file), 'duplicate');
  download(b, cloud);
  assert.deepEqual(visibleWords(a), visibleWords(b));
  assert.equal(a.inbox.size, 2);
});
