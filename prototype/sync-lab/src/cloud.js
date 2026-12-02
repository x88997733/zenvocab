// In-memory stand-in for Google Drive appDataFolder (no network, no real Drive).
import { canonical, sha256Hex } from './canon.js';
import { validateOp } from './ops.js';

const pad = (n) => String(n).padStart(6, '0');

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

export class Cloud {
  constructor() {
    this.files = new Map();
  }
  put(name, file) {
    const v = verifyOpsFile(file);
    if (!v.ok) throw new Error('refuse to store invalid file: ' + v.reason);
    for (const op of file.ops) {
      const r = validateOp(op, { allowMigrationDelete: false });
      if (!r.ok) throw new Error('refuse to store invalid op: ' + r.reason);
    }
    const prev = this.files.get(name);
    if (prev) {
      if (canonical(prev) === canonical(file)) return 'duplicate';
      throw new Error('name collision with different content: ' + name);
    }
    this.files.set(name, file);
    return 'stored';
  }
  allOps() {
    const out = [];
    for (const f of this.files.values()) out.push(...f.ops);
    return out;
  }
}
