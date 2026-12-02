// Causality (vv, deviceSeq, lc), delivery order, dedupe, fold (R3.5 §5, §7.C, §21.1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newDevice, createLocal, receive, computeV, fold, visibleWords, dominates } from '../src/core.js';
import { put, del, legacyUpsert, A_ID, B_ID, C_ID } from './helpers.js';

test('local ops: deviceSeq, lc and vv follow the rules', () => {
  // input: device A creates two ops in sequence
  const a = newDevice(A_ID);
  const o1 = put(a, 'w1', 'apple');
  const o2 = put(a, 'w2', 'banana');
  // expected: seq 1 then 2; first op has empty vv; second has vv {A:1}; lc 1 then 2
  assert.equal(o1.deviceSeq, 1);
  assert.deepEqual(o1.vv, {});
  assert.equal(o1.lc, 1);
  assert.equal(o2.deviceSeq, 2);
  assert.deepEqual(o2.vv, { [A_ID]: 1 });
  assert.equal(o2.lc, 2);
});

test('invariant: V_local[own] equals deviceSeq after each local op', () => {
  const a = newDevice(A_ID);
  for (let i = 1; i <= 5; i++) {
    put(a, 'w' + i, 'x');
    assert.equal(computeV(a.inbox)[A_ID], i);
  }
});

test('A -> B -> C transitivity: C applies B only after A and sees A as causal', () => {
  // A creates a1; B receives a1, creates b1; C receives b1 first, then a1.
  const a = newDevice(A_ID), b = newDevice(B_ID), c = newDevice(C_ID);
  const a1 = put(a, 'w1', 'a');
  receive(b, [a1]);
  const b1 = put(b, 'w2', 'b');
  // C gets b1 before a1: b1 must wait
  receive(c, [b1]);
  assert.equal(c.inbox.get(b1.opId).state, 'verified');
  assert.equal(visibleWords(c).w2, undefined);
  // then a1 arrives: both apply
  receive(c, [a1]);
  assert.equal(c.inbox.get(b1.opId).state, 'applied');
  // expected: dominates(b1, a1) holds, so a1 is not concurrent with b1
  assert.equal(dominates(b1, a1), true);
  assert.deepEqual([...fold(c).keys()].sort(), ['w1', 'w2']);
});

test('out-of-order delivery gives the same fold as in-order delivery', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const a1 = put(a, 'w1', 'a1');
  const a2 = put(a, 'w1', 'a2');
  receive(b, [a1, a2]);
  const b1 = put(b, 'w1', 'b1');
  const inOrder = newDevice(C_ID);
  receive(inOrder, [a1, a2, b1]);
  const reversed = newDevice(C_ID);
  receive(reversed, [b1, a2, a1]);
  assert.deepEqual(visibleWords(inOrder), visibleWords(reversed));
});

test('duplicate delivery is idempotent', () => {
  const a = newDevice(A_ID), c = newDevice(C_ID);
  const a1 = put(a, 'w1', 'a');
  const first = receive(c, [a1]);
  const second = receive(c, [a1, a1]);
  assert.equal(first.accepted, 1);
  assert.equal(second.accepted, 0);
  assert.equal(second.duplicate, 2);
  assert.equal(c.inbox.size, 1);
});

test('missing dependency: descendants stay waiting and are excluded from fold', () => {
  // input: B's op depends on A1, but A1 never arrives
  const a = newDevice(A_ID), b = newDevice(B_ID), c = newDevice(C_ID);
  const a1 = put(a, 'w1', 'a');
  receive(b, [a1]);
  const b1 = put(b, 'w2', 'b');
  receive(c, [b1]);
  // expected: b1 waiting, fold empty
  assert.equal(c.inbox.get(b1.opId).state, 'verified');
  assert.deepEqual(visibleWords(c), {});
});

test('lc is monotonic: a local op after receiving lc=50 gets lc >= 51', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  // B reaches lc 50 by creating 50 ops
  let last;
  for (let i = 0; i < 50; i++) last = put(b, 'w' + i, 'x');
  receive(a, [...b.inbox.values()].map((e) => e.op).sort((x, y) => x.deviceSeq - y.deviceSeq));
  const a1 = put(a, 'z', 'z');
  assert.equal(last.lc, 50);
  assert.ok(a1.lc >= 51, `expected >= 51, got ${a1.lc}`);
});

test('causal edit after delete resurrects the word (no conflict)', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  put(a, 'w1', 'v1');
  receive(b, [...a.inbox.values()].map((e) => e.op));
  const dA = del(a, 'w1');
  receive(b, [dA]);
  // B saw the delete, then recreates the same wordId
  const bUp = put(b, 'w1', 'v2');
  receive(a, [bUp]);
  assert.equal(visibleWords(a).w1.text, 'v2');
  assert.equal(visibleWords(b).w1.text, 'v2');
  assert.equal(fold(a).get('w1').conflict, null);
});

test('concurrent upserts: LWW by lc, then deviceId, identical on both sides', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  const a1 = put(a, 'w1', 'from-a');
  const b1 = put(b, 'w1', 'from-b');
  receive(a, [b1]);
  receive(b, [a1]);
  // both have lc 1, so winner is the larger deviceId (B_ID > A_ID)
  assert.equal(visibleWords(a).w1.text, 'from-b');
  assert.equal(visibleWords(b).w1.text, 'from-b');
  assert.deepEqual(fold(a).get('w1').conflict, fold(b).get('w1').conflict);
});

test('ops from a different device with higher lc win concurrency', () => {
  const a = newDevice(A_ID), b = newDevice(B_ID);
  put(a, 'x', 'a0'); put(a, 'x', 'a1'); put(a, 'x', 'a2'); // lc up to 3 on A
  const a3 = put(a, 'w1', 'a-high');
  const b1 = put(b, 'w1', 'b-low');
  receive(a, [b1]);
  // B must receive all of A's ops first (a3 depends on a0..a2)
  receive(b, [...a.inbox.values()].map((e) => e.op));
  assert.equal(visibleWords(a).w1.text, 'a-high');
  assert.equal(visibleWords(b).w1.text, 'a-high');
});
