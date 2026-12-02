import { newDevice, createLocal, receive, settle, fold, visibleWords, markUploaded } from '../src/core.js';
import { makeLegacyOp } from '../src/ops.js';

export const A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
export const C_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
export const D_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
export const MD5_OLD = 'a'.repeat(32);

export const dev = (id) => newDevice(id);
export const put = (d, wordId, text, updatedAt = '2026-12-02T00:00:00Z') =>
  createLocal(d, { kind: 'upsert', wordId, payload: { id: wordId, text }, updatedAt });
export const del = (d, wordId) =>
  createLocal(d, { kind: 'delete', wordId, payload: null, updatedAt: '2026-12-02T00:00:00Z' });

// Migration helpers (add-only; R3.5 §7.G)
export const legacyUpsert = (wordId, text) =>
  makeLegacyOp({ kind: 'upsert', wordId, payload: { id: wordId, text }, updatedAt: null });

// Deliver ops to a pure device, returning result.
export const deliver = (d, ops, opts) => receive(d, ops, opts);
export { settle, fold, visibleWords, markUploaded, receive, createLocal, newDevice, makeLegacyOp };
