// Operation format, identity and validation (R3.5 §7.A, §7.E, §7.G, §7.G.1).
import { canonical, sha256Hex } from './canon.js';

export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const LEGACY_ID = /^legacy:[0-9a-f]{64}$/;
export const OP_ID = /^sha256:[0-9a-f]{64}$/;

export function deriveOpId(deviceId, deviceSeq) {
  return 'sha256:' + sha256Hex(canonical(['zv-op', deviceId, deviceSeq]));
}

// §7.G: legacy upsert identity is a content hash, independent of md5 and device.
export function legacyUpsertDeviceId(wordId, payload) {
  return 'legacy:' + sha256Hex(canonical({ v: 1, wordId, payload }));
}

// §7.G.1 (blocked in production): delete identity from the md5 transition.
export function legacyDeleteDeviceId(wordId, fromMd5, toMd5) {
  return 'legacy:' + sha256Hex(canonical({ v: 1, op: 'delete', wordId, fromMd5, toMd5 }));
}

export function makeDeviceOp({ deviceId, deviceSeq, lc, vv, kind, wordId, payload, updatedAt }) {
  const op = { schemaVersion: 1, deviceId, deviceSeq, lc, vv, kind, wordId, payload, updatedAt };
  op.opId = deriveOpId(deviceId, deviceSeq);
  return op;
}

export function makeLegacyOp({ kind, wordId, payload, fromMd5, toMd5 }) {
  let deviceId, opPayload;
  if (kind === 'upsert') {
    deviceId = legacyUpsertDeviceId(wordId, payload);
    opPayload = payload;
  } else if (kind === 'delete') {
    deviceId = legacyDeleteDeviceId(wordId, fromMd5, toMd5);
    opPayload = { fromMd5, toMd5 };
  } else {
    throw new Error('makeLegacyOp: unsupported kind ' + kind);
  }
  const op = {
    schemaVersion: 1,
    origin: 'legacy-import',
    deviceId,
    deviceSeq: 1,
    lc: 0,
    vv: {},
    kind,
    wordId,
    payload: opPayload,
    updatedAt: (payload && payload.updatedAt) || null,
  };
  op.opId = deriveOpId(deviceId, 1);
  return op;
}

// Returns { ok, reason }. Mirrors the verifier in R3.5 §7.A.
export function validateOp(op, { allowMigrationDelete = false } = {}) {
  const bad = (reason) => ({ ok: false, reason });
  if (!op || typeof op !== 'object') return bad('not an object');
  if (op.schemaVersion !== 1) return bad('schemaVersion');
  if (!['upsert', 'delete', 'settings'].includes(op.kind)) return bad('kind');
  if (typeof op.wordId !== 'string' || op.wordId === '') return bad('wordId');
  if (!Number.isInteger(op.deviceSeq) || op.deviceSeq < 1) return bad('deviceSeq');
  if (!Number.isInteger(op.lc) || op.lc < 0) return bad('lc');
  if (!op.vv || typeof op.vv !== 'object' || Array.isArray(op.vv)) return bad('vv shape');
  for (const [k, v] of Object.entries(op.vv)) {
    if (!UUID_V4.test(k)) return bad('vv key is not a real device id');
    if (!Number.isInteger(v) || v < 0) return bad('vv value');
  }
  if (op.origin === undefined) {
    if (typeof op.deviceId !== 'string' || !UUID_V4.test(op.deviceId)) return bad('deviceId is not UUIDv4');
    if (op.lc < 1) return bad('device op lc must be >= 1');
    if ((op.vv[op.deviceId] ?? 0) !== op.deviceSeq - 1) return bad('own vv entry must equal deviceSeq-1');
  } else if (op.origin === 'legacy-import') {
    if (op.kind === 'settings') return bad('legacy op cannot be settings');
    if (op.kind === 'delete' && !allowMigrationDelete) return bad('migration delete blocked (R3.5 §7.G.1)');
    if (typeof op.deviceId !== 'string' || !LEGACY_ID.test(op.deviceId)) return bad('legacy deviceId form');
    if (op.deviceSeq !== 1 || op.lc !== 0 || Object.keys(op.vv).length !== 0) return bad('legacy seq/lc/vv');
    try {
      if (op.kind === 'upsert') {
        if (op.deviceId !== legacyUpsertDeviceId(op.wordId, op.payload)) return bad('legacy H mismatch');
      } else {
        const p = op.payload;
        if (!p || typeof p.fromMd5 !== 'string' || typeof p.toMd5 !== 'string') return bad('delete payload');
        if (op.deviceId !== legacyDeleteDeviceId(op.wordId, p.fromMd5, p.toMd5)) return bad('legacy delete H mismatch');
      }
    } catch (e) {
      return bad('canonical failure: ' + e.message);
    }
  } else {
    return bad('unknown origin');
  }
  if (typeof op.opId !== 'string' || !OP_ID.test(op.opId)) return bad('opId form');
  if (op.opId !== deriveOpId(op.deviceId, op.deviceSeq)) return bad('opId mismatch');
  return { ok: true };
}
