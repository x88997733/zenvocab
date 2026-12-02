// Pure sync core (R3.5 §21.1, §7.C). No I/O. A device is { state, inbox, pending }.
const randomUUID = () => globalThis.crypto.randomUUID();
import { canonical, cmpCodePoint } from './canon.js';
import { validateOp, makeDeviceOp } from './ops.js';

export function newDevice(deviceId = randomUUID()) {
  return {
    state: { deviceId, deviceSeq: 0, lc: 0 },
    inbox: new Map(), // opId -> { op, state: 'verified' | 'applied' }
    pending: new Map(), // deviceSeq -> op (not yet uploaded)
    rejected: [],
    warnings: [],
  };
}

// V_local[d] = largest k such that (d,1..k) are all applied. Legacy ops excluded.
export function computeV(inbox) {
  const seqs = new Map();
  for (const { op, state } of inbox.values()) {
    if (state !== 'applied' || op.origin !== undefined) continue;
    if (!seqs.has(op.deviceId)) seqs.set(op.deviceId, new Set());
    seqs.get(op.deviceId).add(op.deviceSeq);
  }
  const V = {};
  for (const [d, set] of seqs) {
    let k = 0;
    while (set.has(k + 1)) k++;
    V[d] = k;
  }
  return V;
}

export function depsSatisfied(op, V) {
  for (const [d, k] of Object.entries(op.vv)) {
    if ((V[d] ?? 0) < k) return false;
  }
  return (V[op.deviceId] ?? 0) === op.deviceSeq - 1;
}

// Apply every verified op whose dependencies are satisfied, until stable.
export function settle(dev) {
  let changed = true;
  while (changed) {
    changed = false;
    const V = computeV(dev.inbox);
    for (const entry of dev.inbox.values()) {
      if (entry.state !== 'verified') continue;
      const ready = entry.op.origin === 'legacy-import' || depsSatisfied(entry.op, V);
      if (ready) {
        entry.state = 'applied';
        dev.state.lc = Math.max(dev.state.lc, entry.op.lc);
        changed = true;
        break; // recompute V before continuing
      }
    }
  }
  return dev;
}

export function createLocal(dev, { kind, wordId, payload, updatedAt }) {
  const V = computeV(dev.inbox);
  if ((V[dev.state.deviceId] ?? 0) !== dev.state.deviceSeq) {
    throw new Error('invariant violated: V_local[own] != deviceSeq');
  }
  const vv = {};
  for (const [d, k] of Object.entries(V)) if (k > 0) vv[d] = k;
  const deviceSeq = dev.state.deviceSeq + 1;
  const lc = dev.state.lc + 1;
  const op = makeDeviceOp({ deviceId: dev.state.deviceId, deviceSeq, lc, vv, kind, wordId, payload, updatedAt });
  dev.inbox.set(op.opId, { op, state: 'applied' });
  dev.pending.set(deviceSeq, op);
  dev.state.deviceSeq = deviceSeq;
  dev.state.lc = lc;
  return op;
}

export function receive(dev, ops, { allowMigrationDelete = false } = {}) {
  const result = { accepted: 0, duplicate: 0, rejected: [] };
  for (const op of ops) {
    const v = validateOp(op, { allowMigrationDelete });
    if (!v.ok) {
      result.rejected.push({ opId: op && op.opId, reason: v.reason });
      continue;
    }
    const prev = dev.inbox.get(op.opId);
    if (prev) {
      if (canonical(prev.op) === canonical(op)) result.duplicate++;
      else result.rejected.push({ opId: op.opId, reason: 'same opId, different content' });
      continue;
    }
    dev.inbox.set(op.opId, { op, state: 'verified' });
    result.accepted++;
  }
  settle(dev);
  return result;
}

export function dominates(B, A) {
  return (B.vv[A.deviceId] ?? 0) >= A.deviceSeq;
}

function cmpVer(a, b) {
  return (a.lc - b.lc) || cmpCodePoint(a.deviceId, b.deviceId) || cmpCodePoint(a.opId, b.opId);
}

// §7.C fold over applied upsert/delete ops, grouped per word.
export function fold(dev) {
  const byWord = new Map();
  for (const { op, state } of dev.inbox.values()) {
    if (state !== 'applied') continue;
    if (op.kind !== 'upsert' && op.kind !== 'delete') continue;
    if (!byWord.has(op.wordId)) byWord.set(op.wordId, []);
    byWord.get(op.wordId).push(op);
  }
  const out = new Map();
  for (const [word, C] of byWord) {
    const M = C.filter((A) => !C.some((B) => B !== A && dominates(B, A)));
    let win;
    if (M.length === 1) {
      win = M[0];
    } else {
      const dels = M.filter((o) => o.kind === 'delete');
      const pool = dels.length ? dels : M.filter((o) => o.kind === 'upsert');
      win = pool.reduce((a, b) => (cmpVer(a, b) >= 0 ? a : b));
    }
    const nonLegacy = M.filter((o) => o.origin === undefined);
    out.set(word, {
      present: win.kind === 'upsert',
      payload: win.kind === 'upsert' ? win.payload : undefined,
      winnerOpId: win.opId,
      conflict: nonLegacy.length > 1 ? nonLegacy.map((o) => o.opId).sort(cmpCodePoint) : null,
      legacyVersions: M.filter((o) => o.origin === 'legacy-import' && o.kind === 'upsert').length,
    });
  }
  return out;
}

export function visibleWords(dev) {
  const res = {};
  for (const [w, r] of fold(dev)) if (r.present) res[w] = r.payload;
  return res;
}

export function markUploaded(dev, seqs) {
  for (const s of seqs) dev.pending.delete(s);
  return dev;
}
