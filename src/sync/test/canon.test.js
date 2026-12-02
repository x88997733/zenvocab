// canonical() and the pure-JS SHA-256 (R3.5 §12.1). The reference is node:crypto, used only in tests.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonical, sha256Hex, cmpCodePoint } from '../canon.js';

const ref = (s) => createHash('sha256').update(s, 'utf8').digest('hex');

test('SHA-256 matches node:crypto for empty, short, and padding-boundary inputs', () => {
  // inputs: lengths 0,1,3,54,55,56,57,63,64,65,119,120,128 bytes; ASCII
  for (const n of [0, 1, 3, 54, 55, 56, 57, 63, 64, 65, 119, 120, 128]) {
    const s = 'a'.repeat(n);
    assert.equal(sha256Hex(s), ref(s), `length ${n}`);
  }
});

test('SHA-256 matches node:crypto for multi-byte UTF-8 (CJK, emoji)', () => {
  // input: Chinese and emoji strings, where byte length differs from string length
  for (const s of ['中文單字', '英文 vocab 測試', '🙂🙃', 'mixed 混合 text 🚀 end']) {
    assert.equal(sha256Hex(s), ref(s), s);
  }
});

test('SHA-256 known vector: "abc"', () => {
  // expected: FIPS 180-4 test vector
  assert.equal(sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('canonical sorts keys by code point and omits undefined', () => {
  // input: keys inserted out of order, one undefined field
  assert.equal(canonical({ b: 1, a: { d: [2, 1], c: 'z' }, u: undefined }), '{"a":{"c":"z","d":[2,1]},"b":1}');
});

test('canonical rejects non-finite numbers and unsupported types', () => {
  assert.throws(() => canonical({ a: Infinity }), /non-finite/);
  assert.throws(() => canonical({ a: () => 1 }), /unsupported/);
});

test('cmpCodePoint orders by code point, not UTF-16 unit', () => {
  // input: U+FFFD vs U+1F600 (surrogate pair in UTF-16)
  assert.equal(cmpCodePoint('�', '\u{1F600}'), -1);
});
