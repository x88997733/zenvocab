// Copy-only migration from localStorage into IndexedDB (storage adapter, phase 2).
//
// Guarantees:
//  - The source (localStorage) is READ ONLY here. This module never calls setItem, removeItem or clear.
//  - Every key is copied verbatim (all keys, not only zen_vocab_v5: historical keys such as zen_vocab_list
//    and zen_vocab_tomb are part of the user's data).
//  - The copy is keyed by a SHA-256 digest of its canonical content, so re-running never duplicates it.
//  - The copy is one transaction; completion is marked only after the stored copy is re-read, verified,
//    and the source is confirmed unchanged. Any failure leaves status 'pending' and the source intact.
//  - readSourceStatus() reports whether a later stage may read from IndexedDB. It never switches anything.
import { canonical, sha256Hex, cmpCodePoint } from '../canon.js';

export const LEGACY_META_KEY = 'legacy_migration';

export function digestOf(entries) {
  return sha256Hex(canonical(entries));
}

// Read-only snapshot of every key/value in a Storage-like object (getItem / key / length).
export function readLegacySnapshot(storage) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.key !== 'function') {
    return { ok: false, reason: 'no-legacy-storage' };
  }
  const keys = [];
  for (let i = 0; i < storage.length; i++) keys.push(storage.key(i));
  keys.sort(cmpCodePoint);
  const entries = [];
  for (const key of keys) {
    const value = storage.getItem(key);
    if (typeof value !== 'string') return { ok: false, reason: 'non-string-value', key };
    entries.push({ key, value });
  }
  return { ok: true, entries, digest: digestOf(entries), count: entries.length };
}

// Re-reads the stored copy and checks it against its own digest. Read-only.
const isEntry = (e) => e !== null && typeof e === 'object' && typeof e.key === 'string' && typeof e.value === 'string';

// Structure first (array of unique {key, value} strings), then count, then the digest.
// Malformed content is reported as 'snapshot-malformed' and never reaches the digest computation.
export async function verifyStoredSnapshot(db, digest) {
  const row = await db.get('legacy_snapshot', digest);
  if (!row) return { ok: false, reason: 'snapshot-missing' };
  if (!Array.isArray(row.entries) || !row.entries.every(isEntry)) return { ok: false, reason: 'snapshot-malformed' };
  if (new Set(row.entries.map((e) => e.key)).size !== row.entries.length) return { ok: false, reason: 'snapshot-malformed' };
  if (row.count !== row.entries.length) return { ok: false, reason: 'snapshot-count-mismatch' };
  if (row.digest !== digest) return { ok: false, reason: 'snapshot-digest-mismatch' };
  if (digestOf(row.entries) !== digest) return { ok: false, reason: 'snapshot-digest-mismatch' };
  return { ok: true, count: row.count };
}

// opts.copyCommit / opts.completeCommit: passed to db.commit (fault injection in tests).
// opts.betweenSteps: optional async hook run after the copy is verified, before the source is re-read (tests).
export async function migrateLegacyStorage(db, storage, opts = {}) {
  const first = readLegacySnapshot(storage);
  if (!first.ok) return { status: 'source-unreadable', reason: first.reason };

  const meta = await db.get('meta', LEGACY_META_KEY);
  if (meta?.status === 'complete' && meta.digest === first.digest) {
    const stored = await verifyStoredSnapshot(db, first.digest);
    if (stored.ok) return { status: 'already-complete', digest: first.digest, count: first.count, wrote: false };
    // Completed earlier but the stored copy is now damaged: fall through and copy again.
  }

  // 1. Copy the snapshot and mark it pending, in one transaction.
  await db.commit([
    {
      op: 'put', store: 'legacy_snapshot', key: first.digest,
      value: { digest: first.digest, entries: first.entries, count: first.count },
    },
    { op: 'put', store: 'meta', key: LEGACY_META_KEY, value: { status: 'pending', digest: first.digest, count: first.count } },
  ], opts.copyCommit);

  // 2. Verify the stored copy.
  const stored = await verifyStoredSnapshot(db, first.digest);
  if (!stored.ok) return { status: 'pending', reason: stored.reason, digest: first.digest };

  if (opts.betweenSteps) await opts.betweenSteps();

  // 3. The source must be unchanged since the copy; otherwise stay pending (the next run copies again).
  const second = readLegacySnapshot(storage);
  if (!second.ok || second.digest !== first.digest) {
    return { status: 'pending', reason: 'source-changed-during-migration', digest: first.digest };
  }

  // 4. Mark complete, in its own transaction.
  await db.commit([
    { op: 'put', store: 'meta', key: LEGACY_META_KEY, value: { status: 'complete', digest: first.digest, count: first.count } },
  ], opts.completeCommit);
  return { status: 'complete', digest: first.digest, count: first.count, wrote: true };
}

// Whether a later stage may read from IndexedDB. Read-only; never switches the source.
// Requires: migration complete for a digest, and the stored copy still verifies.
export async function readSourceStatus(db) {
  const meta = await db.get('meta', LEGACY_META_KEY);
  if (!meta || meta.status !== 'complete') return { canSwitch: false, reason: 'migration-not-complete' };
  const stored = await verifyStoredSnapshot(db, meta.digest);
  if (!stored.ok) return { canSwitch: false, reason: stored.reason };
  return { canSwitch: true, digest: meta.digest, count: stored.count };
}
