// Pure file-level validation (files.js) with listings. No Drive, no network.
// Each case: input -> expected -> actual (asserted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeImportFile, makeDeviceFile, viewImports, viewDevice, countDeviceFiles, checkFileForStore, IMPORT_NAME_RE } from '../files.js';
import { makeLegacyOp, makeDeviceOp } from '../ops.js';

const L = () => makeLegacyOp({ kind: 'upsert', wordId: 'L1', payload: { id: 'L1', text: 'legacy' } });
const listing = (entries) => ({ ok: true, files: new Map(entries) });
const D = '11111111-1111-4111-8111-111111111111';
const dop = (seq, over = {}) => makeDeviceOp({ deviceId: D, deviceSeq: seq, lc: seq, vv: seq > 1 ? { [D]: seq - 1 } : {}, kind: 'upsert', wordId: 'w' + seq, payload: { id: 'w' + seq }, updatedAt: 't', ...over });

test('IF-01 accepted: 32 lowercase hex md5 with valid content', () => {
  // input: zenvocab.import.<32 x a>.json
  // expected: reliable; op present by opId
  const op = L();
  const imp = makeImportFile('a'.repeat(32), [op]);
  const v = viewImports(listing([[imp.name, imp.file]]));
  assert.equal(v.reliable, true);
  assert.ok(v.ops.has(op.opId));
});

test('IF-02 md5 too short: unreliable, reason names the file', () => {
  const file = makeImportFile('a'.repeat(32), [L()]).file;
  const v = viewImports(listing([[`zenvocab.import.${'a'.repeat(31)}.json`, file]]));
  assert.equal(v.reliable, false);
  assert.match(v.reason, /malformed import file name: zenvocab\.import\.a{31}\.json/);
});

test('IF-03 uppercase hex: unreliable', () => {
  const file = makeImportFile('a'.repeat(32), [L()]).file;
  assert.equal(viewImports(listing([[`zenvocab.import.${'A'.repeat(32)}.json`, file]])).reliable, false);
});

test('IF-04 non-hex character: unreliable', () => {
  const file = makeImportFile('a'.repeat(32), [L()]).file;
  assert.equal(viewImports(listing([[`zenvocab.import.g${'a'.repeat(31)}.json`, file]])).reliable, false);
});

test('IF-05 missing .json: unreliable', () => {
  const file = makeImportFile('a'.repeat(32), [L()]).file;
  assert.equal(viewImports(listing([[`zenvocab.import.${'a'.repeat(32)}`, file]])).reliable, false);
});

test('IF-06 regex accepts exactly the R3.5 format', () => {
  // expected: accepted names match; the five malformed variants do not
  assert.equal(IMPORT_NAME_RE.test(`zenvocab.import.${'0'.repeat(32)}.json`), true);
  for (const n of [`zenvocab.import.${'a'.repeat(31)}.json`, `zenvocab.import.${'A'.repeat(32)}.json`,
    `zenvocab.import.g${'a'.repeat(31)}.json`, `zenvocab.import.${'a'.repeat(32)}`, `zenvocab.import.${'a'.repeat(32)}.json.bak`]) {
    assert.equal(IMPORT_NAME_RE.test(n), false, n);
  }
});

test('import view: a tampered file (digest mismatch) makes the whole view unreliable', () => {
  const imp = makeImportFile('b'.repeat(32), [L()]);
  const tampered = { ...imp.file, ops: [{ ...L(), payload: { id: 'L1', text: 'evil' } }] };
  assert.equal(viewImports(listing([[imp.name, tampered]])).reliable, false);
});

test('device view: contiguous valid files are reliable and expose max and ops', () => {
  const a = makeDeviceFile(D, [dop(1)]);
  const b = makeDeviceFile(D, [dop(2)]);
  const v = viewDevice(listing([[a.name, a.file], [b.name, b.file]]), D);
  assert.equal(v.reliable, true);
  assert.equal(v.max, 2);
});

test('device view: missing middle file (gap) is unreliable', () => {
  const a = makeDeviceFile(D, [dop(1)]);
  const c = makeDeviceFile(D, [dop(3)]);
  const v = viewDevice(listing([[a.name, a.file], [c.name, c.file]]), D);
  assert.equal(v.reliable, false);
  assert.match(v.reason, /gap at seq 2/);
});

test('device view: same seq with different content is unreliable', () => {
  const a = makeDeviceFile(D, [dop(1)]);
  // second file with a different name range but the same seq 1 holding different content
  const other = makeDeviceFile(D, [dop(1, { wordId: 'other', payload: { id: 'other' } }), dop(2)]);
  const v = viewDevice(listing([[a.name, a.file], [other.name, other.file]]), D);
  assert.equal(v.reliable, false);
});

test('device view: file whose name range does not match its contents is unreliable', () => {
  const a = makeDeviceFile(D, [dop(1)]);
  const wrongName = `zenvocab.ops.${D}.000001-000002.json`;
  assert.equal(viewDevice(listing([[wrongName, a.file]]), D).reliable, false);
});

test('listing failure propagates as unreliable for every view', () => {
  const fail = { ok: false, reason: 'listing failed' };
  assert.equal(viewDevice(fail, D).reliable, false);
  assert.equal(viewImports(fail).reliable, false);
  assert.equal(countDeviceFiles(fail, D).reliable, false);
});

test('countDeviceFiles counts only this deviceId prefix', () => {
  const a = makeDeviceFile(D, [dop(1)]);
  assert.deepEqual(countDeviceFiles(listing([[a.name, a.file]]), D), { reliable: true, count: 1 });
  assert.deepEqual(countDeviceFiles(listing([[a.name, a.file]]), '22222222-2222-4222-8222-222222222222'), { reliable: true, count: 0 });
});

test('checkFileForStore refuses a bad digest and an invalid op', () => {
  const a = makeDeviceFile(D, [dop(1)]);
  assert.equal(checkFileForStore(a.file).ok, true);
  assert.equal(checkFileForStore({ ...a.file, opsSha256: 'sha256:' + '0'.repeat(64) }).ok, false);
  const badOp = makeLegacyOp({ kind: 'delete', wordId: 'x', fromMd5: 'a'.repeat(32), toMd5: 'b'.repeat(32) });
  const f = { schemaVersion: 1, ops: [badOp], opsSha256: a.file.opsSha256 };
  assert.equal(checkFileForStore(f).ok, false);
});
