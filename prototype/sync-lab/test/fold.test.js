// Fold rules (R3.5 §7.C): delete-wins, migration precedence, permutation determinism.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDevice, receive, fold, visibleWords, createLocal } from '../src/core.js';
import { put, del, legacyUpsert, A_ID, B_ID, C_ID, D_ID } from './helpers.js';

test('concurrent add/edit/delete: delete wins on both replicas', () => {
  // A deletes w1 while B edits it concurrently
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const seed = put(a, 'w1', 'seed');
  receive(b, [seed]);
  const aDel = del(a, 'w1');
  const bEdit = put(b, 'w1', 'b-edit');
  receive(a, [bEdit]);
  receive(b, [aDel]);
  assert.equal(visibleWords(a).w1, undefined);
  assert.equal(visibleWords(b).w1, undefined);
  const conflict = fold(a).get('w1').conflict;
  assert.deepEqual([...conflict].sort(), [aDel.opId, bEdit.opId].sort());
});

test('migration value is visible when a word has no new operations', () => {
  const c = newDevice(C_ID);
  receive(c, [legacyUpsert('old1', 'legacy text')]);
  assert.equal(visibleWords(c).old1.text, 'legacy text');
});

test('migration value loses to any new upsert even if new op was created later on another device', () => {
  // A has migrated 'w1'; B edits w1 concurrently (B did not apply the migration).
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const mig = legacyUpsert('w1', 'old');
  receive(a, [mig]);
  const bEdit = put(b, 'w1', 'new');
  receive(a, [bEdit]);
  receive(b, [mig]);
  assert.equal(visibleWords(a).w1.text, 'new');
  assert.equal(visibleWords(b).w1.text, 'new');
});

test('migration value loses to a concurrent new delete? no: delete-wins applies (AD-25 default)', () => {
  // Documented policy check: the migration upsert has lc 0; a concurrent new delete wins.
  const a = newDevice(A_ID), b = newDevice(B_ID);
  receive(a, [legacyUpsert('w1', 'old')]);
  const bDel = del(b, 'w1');
  receive(a, [bDel]);
  assert.equal(visibleWords(a).w1, undefined);
});

test('two different migration versions of one word: deterministic winner and legacyVersions=2', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const v1 = legacyUpsert('w1', 'version-1');
  const v2 = legacyUpsert('w1', 'version-2');
  receive(a, [v1, v2]);
  receive(b, [v2, v1]);
  assert.deepEqual(visibleWords(a), visibleWords(b));
  assert.equal(fold(a).get('w1').legacyVersions, 2);
});

test('permutation determinism: all 120 delivery orders of 5 ops give identical state', () => {
  // Build five ops across three devices with real causal links.
  const a = newDevice(A_ID), b = newDevice(B_ID), c = newDevice(C_ID);
  const a1 = put(a, 'w1', 'a1');
  const a2 = put(a, 'w2', 'a2');
  receive(b, [a1, a2]);
  const b1 = put(b, 'w1', 'b1');
  receive(c, [a1]);
  const c1 = put(c, 'w2', 'c1');
  const ops = [a1, a2, b1, c1, del(a, 'w1')];

  const perms = (xs) => xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((p) => [x, ...p]));
  const signatures = new Set();
  let count = 0;
  for (const order of perms(ops)) {
    count++;
    const d = newDevice(D_ID);
    receive(d, order);
    const f = [...fold(d)].sort(([x],[y]) => (x < y ? -1 : x > y ? 1 : 0)).map(([w, r]) => [w, r.present, r.payload?.text ?? null, r.conflict, r.legacyVersions]);
    signatures.add(JSON.stringify(f));
  }
  assert.equal(count, 120);
  assert.equal(signatures.size, 1, `expected one outcome, got ${signatures.size}`);
});

test('duplicate ops from different orders never double count', () => {
  const a = newDevice(A_ID);
  const a1 = put(a, 'w1', 'a1');
  const d = newDevice(D_ID);
  receive(d, [a1, a1, a1]);
  assert.equal(d.inbox.size, 1);
});
