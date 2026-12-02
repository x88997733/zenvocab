// Migration add-only temporary mode (R3.5 §7.G, §7.G.1 blocked). Known-risk tests are labeled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDevice, receive, visibleWords, createLocal } from '../src/core.js';
import { makeLegacyOp } from '../src/ops.js';
import { put, legacyUpsert, A_ID, B_ID } from './helpers.js';

test('add-only: words present in the old file become visible', () => {
  const a = newDevice(A_ID);
  receive(a, [legacyUpsert('o1', 'x'), legacyUpsert('o2', 'y')]);
  assert.deepEqual(Object.keys(visibleWords(a)).sort(), ['o1', 'o2']);
});

test('add-only: a word absent from a later old file is NOT removed (known risk, blocked §7.G.1)', () => {
  // Old client deleted o2 and overwrote the file; add-only migration cannot see the deletion.
  const a = newDevice(A_ID);
  receive(a, [legacyUpsert('o1', 'x'), legacyUpsert('o2', 'y')]);
  // second migration reads the new file, which lacks o2: only o1 is re-imported
  receive(a, [legacyUpsert('o1', 'x')]);
  assert.equal(visibleWords(a).o2.text, 'y', 'known-risk: old-client deletion not propagated');
});

test('migration delete ops are refused by the validator in production mode', () => {
  const a = newDevice(A_ID);
  const del = makeLegacyOp({ kind: 'delete', wordId: 'o2', fromMd5: 'a'.repeat(32), toMd5: 'b'.repeat(32) });
  const r = receive(a, [del]);
  assert.equal(r.accepted, 0);
  assert.equal(r.rejected.length, 1);
  assert.match(r.rejected[0].reason, /blocked/);
});

test('new-device words are never affected by a migration import', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const mine = put(a, 'new-only', 'created on A');
  receive(b, [mine]);
  receive(b, [legacyUpsert('o1', 'old')]);
  assert.equal(visibleWords(b)['new-only'].text, 'created on A');
  assert.equal(visibleWords(b).o1.text, 'old');
});

test('migration upsert does not overwrite a later new edit', () => {
  const a = newDevice(A_ID);
  const mig = legacyUpsert('o1', 'old');
  receive(a, [mig]);
  put(a, 'o1', 'edited on A');
  receive(a, [mig]); // re-import of the same old content
  assert.equal(visibleWords(a).o1.text, 'edited on A');
});

test('repeated import of the same content is idempotent', () => {
  const a = newDevice(A_ID);
  const mig = legacyUpsert('o1', 'old');
  const r1 = receive(a, [mig]);
  const r2 = receive(a, [mig]);
  assert.equal(r1.accepted, 1);
  assert.equal(r2.accepted, 0);
  assert.equal(a.inbox.size, 1);
});
