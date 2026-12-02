// File-level validation for the sync op files (R3.5 §7.A, §7.E, §7.G, §12).
// Pure functions. They take a LISTING instead of calling Drive:
//   listing = { ok: true, files: Map<fileName, fileObject> }   or   { ok: false, reason: string }
// The caller is responsible for producing an honest listing. Any uncertainty must be reported as ok: false.
import { canonical, sha256Hex } from './canon.js';
import { validateOp } from './ops.js';

const pad = (n) => String(n).padStart(6, '0');
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

export const IMPORT_PREFIX = 'zenvocab.import.';
export const IMPORT_NAME_RE = /^zenvocab\.import\.[0-9a-f]{32}\.json$/;

export function opsDigest(ops) {
  return 'sha256:' + sha256Hex(canonical(ops));
}

export function verifyOpsFile(file) {
  if (!file || file.schemaVersion !== 1 || !Array.isArray(file.ops)) return { ok: false, reason: 'shape' };
  if (file.opsSha256 !== opsDigest(file.ops)) return { ok: false, reason: 'opsSha256 mismatch' };
  return { ok: true };
}

export function makeDeviceFile(deviceId, ops) {
  const seqs = ops.map((o) => o.deviceSeq).sort((a, b) => a - b);
  const from = seqs[0], to = seqs[seqs.length - 1];
  if (seqs.length !== to - from + 1) throw new Error('device file must be a contiguous seq range');
  const file = { schemaVersion: 1, deviceId, ops, opsSha256: opsDigest(ops) };
  return { name: `zenvocab.ops.${deviceId}.${pad(from)}-${pad(to)}.json`, file };
}

export function makeImportFile(md5, ops) {
  return { name: `zenvocab.import.${md5}.json`, file: { schemaVersion: 1, ops, opsSha256: opsDigest(ops) } };
}

// Whether a single file may be stored: digest valid, every op valid (migration delete is never accepted here).
export function checkFileForStore(file) {
  const v = verifyOpsFile(file);
  if (!v.ok) return v;
  for (const op of file.ops) {
    const r = validateOp(op, { allowMigrationDelete: false });
    if (!r.ok) return { ok: false, reason: 'invalid op: ' + r.reason };
  }
  return { ok: true };
}

const bad = (reason) => ({ reliable: false, reason, max: 0, ops: new Map() });

// Count of files whose names start with this deviceId's op prefix. Used for deviceId uniqueness.
export function countDeviceFiles(listing, deviceId) {
  if (!listing.ok) return { reliable: false, reason: listing.reason, count: 0 };
  const prefix = `zenvocab.ops.${deviceId}.`;
  let count = 0;
  for (const name of listing.files.keys()) if (name.startsWith(prefix)) count++;
  return { reliable: true, count };
}

// Validated view of one device's uploaded ops. Reliable only if every file verifies, names match contents,
// no seq has conflicting content, and seqs are contiguous from 1 to max.
export function viewDevice(listing, deviceId) {
  if (!listing.ok) return bad(listing.reason);
  const prefix = `zenvocab.ops.${deviceId}.`;
  const nameRe = new RegExp(`^${escapeRe(prefix)}(\\d{6})-(\\d{6})\\.json$`);
  const ops = new Map();
  for (const [name, file] of listing.files) {
    if (!name.startsWith(prefix)) continue;
    const m = nameRe.exec(name);
    if (!m) return bad(`unrecognized file name: ${name}`);
    const from = Number(m[1]), to = Number(m[2]);
    const v = verifyOpsFile(file);
    if (!v.ok) return bad(`file verification failed: ${name} (${v.reason})`);
    if (file.deviceId !== deviceId) return bad(`file deviceId mismatch: ${name}`);
    const seqs = file.ops.map((o) => o.deviceSeq).sort((a, b) => a - b);
    if (seqs.length !== to - from + 1 || seqs[0] !== from || seqs[seqs.length - 1] !== to) {
      return bad(`file range does not match contents: ${name}`);
    }
    for (const op of file.ops) {
      if (op.deviceId !== deviceId) return bad(`op deviceId mismatch in ${name}`);
      const r = validateOp(op, { allowMigrationDelete: false });
      if (!r.ok) return bad(`invalid op in ${name}: ${r.reason}`);
      const prev = ops.get(op.deviceSeq);
      if (prev && canonical(prev) !== canonical(op)) return bad(`conflicting content at seq ${op.deviceSeq}`);
      ops.set(op.deviceSeq, op);
    }
  }
  const max = ops.size ? Math.max(...ops.keys()) : 0;
  for (let s = 1; s <= max; s++) if (!ops.has(s)) return bad(`gap at seq ${s} (max ${max})`);
  return { reliable: true, reason: null, max, ops };
}

// Validated view of all migration import files: Map opId -> op. A malformed name under the import prefix
// is never ignored: it makes the whole view unreliable (R3.5 §7.A, P0 import-filename fix).
export function viewImports(listing) {
  if (!listing.ok) return { reliable: false, reason: listing.reason, ops: new Map() };
  const ops = new Map();
  const fail = (reason) => ({ reliable: false, reason, ops: new Map() });
  for (const [name, file] of listing.files) {
    if (!name.startsWith(IMPORT_PREFIX)) continue;
    if (!IMPORT_NAME_RE.test(name)) return fail(`malformed import file name: ${name}`);
    const v = verifyOpsFile(file);
    if (!v.ok) return fail(`import file verification failed: ${name} (${v.reason})`);
    for (const op of file.ops) {
      const r = validateOp(op, { allowMigrationDelete: false });
      if (!r.ok) return fail(`invalid import op in ${name}: ${r.reason}`);
      const prev = ops.get(op.opId);
      if (prev && canonical(prev) !== canonical(op)) return fail(`conflicting import content for ${op.opId}`);
      ops.set(op.opId, op);
    }
  }
  return { reliable: true, reason: null, ops };
}
