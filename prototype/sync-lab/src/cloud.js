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

export const IMPORT_NAME_RE = /^zenvocab\.import\.[0-9a-f]{32}\.json$/;

const NAME_RE = (id) => new RegExp(`^zenvocab\\.ops\\.${id.replace(/[-]/g, '\\-')}\\.(\\d{6})-(\\d{6})\\.json$`);

export class Cloud {
  constructor() {
    this.files = new Map();
    // Fault injection (test only): listing is unavailable or incomplete -> status cannot be relied on.
    this.faults = { listFail: false, listIncomplete: false };
  }

  // Raw listing for uniqueness checks: any file whose name starts with this deviceId is "taken".
  listDeviceFiles(deviceId) {
    if (this.faults.listFail) return { reliable: false, reason: 'listing failed', count: 0 };
    if (this.faults.listIncomplete) return { reliable: false, reason: 'listing incomplete', count: 0 };
    const prefix = `zenvocab.ops.${deviceId}.`;
    const count = [...this.files.keys()].filter((n) => n.startsWith(prefix)).length;
    return { reliable: true, count };
  }

  // Validated view of one device's uploaded ops. Reliable only if every file verifies, names match contents,
  // no seq has conflicting content, and seqs are contiguous from 1 to max. Anything else is reported as unreliable.
  view(deviceId) {
    const bad = (reason) => ({ reliable: false, reason, max: 0, ops: new Map() });
    if (this.faults.listFail) return bad('listing failed');
    if (this.faults.listIncomplete) return bad('listing incomplete');
    const nameRe = NAME_RE(deviceId);
    const ops = new Map();
    for (const [name, file] of this.files) {
      if (!name.startsWith(`zenvocab.ops.${deviceId}.`)) continue;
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

  // Validated view of all migration import files: Map opId -> op. Reliable only if every file verifies
  // and no opId has conflicting content. Used to confirm applied legacy ops (they have no device seq).
  importView() {
    const bad = (reason) => ({ reliable: false, reason, ops: new Map() });
    if (this.faults.listFail) return bad('listing failed');
    if (this.faults.listIncomplete) return bad('listing incomplete');
    const ops = new Map();
    for (const [name, file] of this.files) {
      if (!name.startsWith('zenvocab.import.')) continue;
      // R3.5 §7.A: zenvocab.import.{md5}.json, md5 = 32 lowercase hex. A malformed name is never ignored.
      if (!IMPORT_NAME_RE.test(name)) return bad(`malformed import file name: ${name}`);
      const v = verifyOpsFile(file);
      if (!v.ok) return bad(`import file verification failed: ${name} (${v.reason})`);
      for (const op of file.ops) {
        const r = validateOp(op, { allowMigrationDelete: false });
        if (!r.ok) return bad(`invalid import op in ${name}: ${r.reason}`);
        const prev = ops.get(op.opId);
        if (prev && canonical(prev) !== canonical(op)) return bad(`conflicting import content for ${op.opId}`);
        ops.set(op.opId, op);
      }
    }
    return { reliable: true, reason: null, ops };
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
