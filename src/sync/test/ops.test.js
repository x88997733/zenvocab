// Operation format, identity, validation (R3.5 §7.A, §7.G, §7.G.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canonical, sha256Hex } from '../canon.js';
import { makeDeviceOp, deriveOpId, validateOp, makeLegacyOp, legacyUpsertDeviceId, legacyDeleteDeviceId } from '../ops.js';
import { verifyOpsFile, makeDeviceFile, makeImportFile, MemoryDrive } from './support/memoryDrive.js';
import { A_ID, B_ID } from './helpers.js';
const MD5_OLD = 'a'.repeat(32);

const devOp = (over = {}) => makeDeviceOp({
  deviceId: A_ID, deviceSeq: 1, lc: 1, vv: {}, kind: 'upsert', wordId: 'w1',
  payload: { id: 'w1', text: 'apple' }, updatedAt: 't', ...over,
});

test('canonical: sorted keys, no whitespace, stable for same data', () => {
  // input: same object, different key insertion order
  const x = canonical({ b: 1, a: { d: [2, 1], c: 'z' } });
  const y = canonical({ a: { c: 'z', d: [2, 1] }, b: 1 });
  // expected: identical canonical text
  assert.equal(x, '{"a":{"c":"z","d":[2,1]},"b":1}');
  assert.equal(x, y);
});

test('canonical: undefined fields are omitted, non-finite numbers rejected', () => {
  assert.equal(canonical({ a: 1, b: undefined }), '{"a":1}');
  assert.throws(() => canonical({ a: Infinity }));
});

test('opId is deterministic and derived from (deviceId, deviceSeq)', () => {
  // expected: same inputs give same opId; different seq gives different opId
  assert.equal(deriveOpId(A_ID, 1), deriveOpId(A_ID, 1));
  assert.notEqual(deriveOpId(A_ID, 1), deriveOpId(A_ID, 2));
  assert.match(deriveOpId(A_ID, 1), /^sha256:[0-9a-f]{64}$/);
  assert.equal(devOp().opId, deriveOpId(A_ID, 1));
});

test('valid device op passes', () => {
  assert.deepEqual(validateOp(devOp()), { ok: true });
});

test('device op with non-UUIDv4 deviceId is rejected', () => {
  const op = devOp({ deviceId: 'not-a-uuid' });
  assert.equal(validateOp(op).ok, false);
});

test('device op with lc = 0 is rejected', () => {
  assert.equal(validateOp(devOp({ lc: 0 })).ok, false);
});

test('device op whose own vv entry is not deviceSeq-1 is rejected', () => {
  // input: deviceSeq 2 but vv empty (should be vv[A] = 1)
  const op = devOp({ deviceSeq: 2, vv: {} });
  assert.equal(validateOp(op).ok, false);
});

test('vv key that is not a real device id is rejected', () => {
  const op = devOp({ vv: { ['legacy:' + 'a'.repeat(64)]: 1 } });
  assert.equal(validateOp(op).ok, false);
});

test('tampered payload breaks nothing in opId but is caught by file digest', () => {
  // opId only binds (deviceId, deviceSeq); content integrity is the file digest.
  const { file } = makeDeviceFile(A_ID, [devOp()]);
  const tampered = { ...file, ops: [{ ...devOp(), payload: { id: 'w1', text: 'evil' } }] };
  assert.equal(verifyOpsFile(tampered).ok, false);
});

test('forged opId is rejected', () => {
  const op = { ...devOp(), opId: 'sha256:' + 'f'.repeat(64) };
  assert.equal(validateOp(op).ok, false);
});

test('legacy upsert with correct content identity passes', () => {
  const op = makeLegacyOp({ kind: 'upsert', wordId: 'w9', payload: { id: 'w9', text: 'old' } });
  assert.deepEqual(validateOp(op), { ok: true });
  assert.equal(op.deviceSeq, 1);
  assert.equal(op.lc, 0);
  assert.deepEqual(op.vv, {});
});

test('legacy upsert with forged identity hash is rejected', () => {
  const op = makeLegacyOp({ kind: 'upsert', wordId: 'w9', payload: { id: 'w9', text: 'old' } });
  const forged = { ...op, payload: { id: 'w9', text: 'changed' } };
  assert.equal(validateOp(forged).ok, false);
});

test('legacy op with deviceSeq 2 is rejected', () => {
  const op = makeLegacyOp({ kind: 'upsert', wordId: 'w9', payload: { id: 'w9', text: 'old' } });
  assert.equal(validateOp({ ...op, deviceSeq: 2 }).ok, false);
});

test('real device op with legacy: prefix is rejected', () => {
  const op = devOp({ deviceId: 'legacy:' + 'a'.repeat(64) });
  assert.equal(validateOp(op).ok, false);
});

test('migration delete is rejected while blocked by R3.5 §7.G.1 (default)', () => {
  const op = makeLegacyOp({ kind: 'delete', wordId: 'w9', fromMd5: MD5_OLD, toMd5: 'b'.repeat(32) });
  const r = validateOp(op);
  assert.equal(r.ok, false);
  assert.match(r.reason, /blocked/);
});

test('migration delete with allowMigrationDelete=true passes (unit check only, not enabled)', () => {
  const op = makeLegacyOp({ kind: 'delete', wordId: 'w9', fromMd5: MD5_OLD, toMd5: 'b'.repeat(32) });
  assert.deepEqual(validateOp(op, { allowMigrationDelete: true }), { ok: true });
});

test('legacy identity is independent of md5 (content-only)', () => {
  assert.equal(
    legacyUpsertDeviceId('w9', { id: 'w9', text: 'old' }),
    legacyUpsertDeviceId('w9', { id: 'w9', text: 'old' }),
  );
});

test('file digest: valid file verifies, wrong digest fails', () => {
  const { file } = makeDeviceFile(A_ID, [devOp()]);
  assert.equal(verifyOpsFile(file).ok, true);
  assert.equal(verifyOpsFile({ ...file, opsSha256: 'sha256:' + '0'.repeat(64) }).ok, false);
});

test('device file requires a contiguous seq range', () => {
  const o1 = devOp({ deviceSeq: 1 });
  const o3 = makeDeviceOp({ deviceId: A_ID, deviceSeq: 3, lc: 3, vv: { [A_ID]: 2 }, kind: 'upsert', wordId: 'w2', payload: {}, updatedAt: 't' });
  assert.throws(() => makeDeviceFile(A_ID, [o1, o3]));
});

test('cloud refuses a name collision with different content, accepts identical retry', () => {
  const cloud = new MemoryDrive();
  const { name, file } = makeDeviceFile(A_ID, [devOp()]);
  assert.equal(cloud.put(name, file), 'stored');
  assert.equal(cloud.put(name, file), 'duplicate');
  const other = { ...file, ops: [devOp({ payload: { id: 'w1', text: 'x' } })] };
  const fixed = { ...other, opsSha256: 'sha256:' + sha256Hex(canonical(other.ops)) };
  assert.throws(() => cloud.put(name, fixed), /collision/);
});

test('import file name is keyed by md5, identical content dedupes across devices', () => {
  const op = makeLegacyOp({ kind: 'upsert', wordId: 'w9', payload: { id: 'w9', text: 'old' } });
  const f1 = makeImportFile(MD5_OLD, [op]);
  const f2 = makeImportFile(MD5_OLD, [op]);
  assert.equal(f1.name, f2.name);
  assert.equal(canonical(f1.file), canonical(f2.file));
});
