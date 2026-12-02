// Legacy import filename validation (R3.5 §7.A): zenvocab.import.{md5}.json, md5 = 32 lowercase hex.
// A malformed name under the zenvocab.import. prefix is never ignored: importView() is unreliable, and rotation halts.
// Cloud = in-memory stand-in. Each case: input -> expected -> actual (asserted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { Replica } from '../src/replica.js';
import { DeviceDb } from '../src/store.js';
import { Cloud, makeImportFile, makeDeviceFile, IMPORT_NAME_RE } from '../src/cloud.js';
import { makeLegacyOp } from '../src/ops.js';
import { canonical } from '../src/canon.js';

const STORES = ['device_state', 'ops_inbox', 'ops_pending', 'ops_quarantine'];
const snapAll = async (f) => {
  const db = await DeviceDb.open(f, 'zv');
  const out = {};
  for (const s of STORES) out[s] = canonical(await db.getAllEntries(s));
  return out;
};
const loseState = async (f) => (await DeviceDb.open(f, 'zv')).commit([{ op: 'delete', store: 'device_state', key: 'self' }]);
const L = () => makeLegacyOp({ kind: 'upsert', wordId: 'L1', payload: { id: 'L1', text: 'legacy' } });

// Store a file under an arbitrary name (put() does not validate names; the view must).
function storeRaw(cloud, name, file) {
  cloud.files.set(name, file);
}

test('IF-01 correct name (32 lowercase hex) with valid content: accepted, op visible in importView', () => {
  // input: zenvocab.import.<32 x a>.json containing one valid legacy upsert
  // expected: importView reliable; the op is present by opId
  const cloud = new Cloud();
  const op = L();
  const imp = makeImportFile('a'.repeat(32), [op]);
  cloud.put(imp.name, imp.file);
  const v = cloud.importView();
  assert.equal(v.reliable, true);
  assert.ok(v.ops.has(op.opId));
  assert.equal(IMPORT_NAME_RE.test(imp.name), true);
});

test('IF-02 md5 too short (31 chars): importView unreliable, reason names the file', () => {
  // input: zenvocab.import.<31 x a>.json with valid content
  // expected: reliable false; reason malformed import file name
  const cloud = new Cloud();
  const imp = makeImportFile('a'.repeat(31), [L()]);
  storeRaw(cloud, `zenvocab.import.${'a'.repeat(31)}.json`, imp.file);
  const v = cloud.importView();
  assert.equal(v.reliable, false);
  assert.match(v.reason, /malformed import file name: zenvocab\.import\.a{31}\.json/);
});

test('IF-03 uppercase hex in md5: importView unreliable', () => {
  // input: zenvocab.import.<32 x A>.json
  // expected: reliable false (R3.5 requires lowercase)
  const cloud = new Cloud();
  const imp = makeImportFile('a'.repeat(32), [L()]);
  storeRaw(cloud, `zenvocab.import.${'A'.repeat(32)}.json`, imp.file);
  const v = cloud.importView();
  assert.equal(v.reliable, false);
  assert.match(v.reason, /malformed import file name/);
});

test('IF-04 non-hex character in md5 (g): importView unreliable', () => {
  // input: zenvocab.import.g<31 x a>.json
  // expected: reliable false
  const cloud = new Cloud();
  const imp = makeImportFile('a'.repeat(32), [L()]);
  storeRaw(cloud, `zenvocab.import.g${'a'.repeat(31)}.json`, imp.file);
  const v = cloud.importView();
  assert.equal(v.reliable, false);
  assert.match(v.reason, /malformed import file name/);
});

test('IF-05 missing .json extension: importView unreliable', () => {
  // input: zenvocab.import.<32 x a> with no extension
  // expected: reliable false
  const cloud = new Cloud();
  const imp = makeImportFile('a'.repeat(32), [L()]);
  storeRaw(cloud, `zenvocab.import.${'a'.repeat(32)}`, imp.file);
  const v = cloud.importView();
  assert.equal(v.reliable, false);
  assert.match(v.reason, /malformed import file name/);
});

test('IF-06 malformed import file present, no legacy op applied: rotation halts, every IndexedDB store unchanged', async () => {
  // input: one device op uploaded and marked (so no pending); malformed import file in cloud (uppercase md5); device_state lost
  // expected: halt cloud-status-unknown with kind import; ops_inbox, ops_pending, ops_quarantine, device_state byte-identical
  const f = new IDBFactory();
  const cloud = new Cloud();
  const r = await Replica.open(f, 'zv', { cloud });
  const oldId = r.state().deviceId;
  await r.createOp('upsert', 'w1', { id: 'w1', text: 'a' }, 't');
  const { name, file } = makeDeviceFile(oldId, r.pendingOps());
  cloud.put(name, file);
  await r.markUploaded([1]);
  const imp = makeImportFile('b'.repeat(32), [L()]);
  storeRaw(cloud, `zenvocab.import.${'B'.repeat(32)}.json`, imp.file);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().status, 'halted');
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.equal(halt.recovery().detail.kind, 'import');
  assert.deepEqual(await snapAll(f), before);
});

test('IF-07 malformed import file present with a legacy op applied: rotation halts, stores unchanged', async () => {
  // input: legacy op applied from a valid import file, then a malformed import name added; device_state lost
  // expected: halt cloud-status-unknown (import); stores unchanged
  const f = new IDBFactory();
  const cloud = new Cloud();
  const op = L();
  const good = makeImportFile('c'.repeat(32), [op]);
  cloud.put(good.name, good.file);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive([op]);
  storeRaw(cloud, `zenvocab.import.${'d'.repeat(31)}X.json`, good.file);
  await loseState(f);
  const before = await snapAll(f);
  const halt = await Replica.open(f, 'zv', { cloud });
  assert.equal(halt.recovery().reason, 'cloud-status-unknown');
  assert.equal(halt.recovery().detail.kind, 'import');
  assert.deepEqual(await snapAll(f), before);
});

test('IF-08 control: valid import files only, rotation succeeds and the legacy op is confirmed', async () => {
  // input: valid import file holding the legacy op; device_state lost
  // expected: status ok; appliedChecked 1 (legacy confirmed by opId and content)
  const f = new IDBFactory();
  const cloud = new Cloud();
  const op = L();
  const good = makeImportFile('e'.repeat(32), [op]);
  cloud.put(good.name, good.file);
  const r = await Replica.open(f, 'zv', { cloud });
  await r.receive([op]);
  await loseState(f);
  const back = await Replica.open(f, 'zv', { cloud });
  assert.equal(back.recovery().status, 'ok');
  assert.equal(back.recovery().appliedChecked, 1);
});
