// Phase 4: read-only data integrity check between the app's localStorage list and the IndexedDB mirror.
//
// This module never writes (no db.commit, no storage writes) and never switches the read source.
// `switchAllowed` is always false here. `eligibleForSwitch` only reports whether a later stage MAY consider
// switching, once the data is shown to be complete. Callers should flush the mirror before checking,
// otherwise a save that is still queued shows up as 'diverged'.
import { canonical } from '../canon.js';
import { digestOf, readSourceStatus } from './migration.js';

// The key the app writes its word list to (src/utils/vocab.js, KEY).
export const APP_LIST_KEY = 'zen_vocab_v5';

// Status priority: source-unreadable > corrupt > incomplete > diverged > consistent.
//
// Legacy migration is verified with readSourceStatus() from migration.js, which checks the complete status,
// the stored snapshot, its structure, its count and its digest. Its reasons map to statuses as follows:
//   migration-not-complete, snapshot-missing           -> incomplete
//   snapshot-malformed, snapshot-count-mismatch,
//   snapshot-digest-mismatch                           -> corrupt
export async function checkIntegrity(db, storage) {
  const base = { switchAllowed: false };

  if (!storage || typeof storage.getItem !== 'function') {
    return { ...base, status: 'source-unreadable', reason: 'no-legacy-storage', eligibleForSwitch: false };
  }

  // 1. Source: the list the app reads today.
  let raw;
  try {
    raw = storage.getItem(APP_LIST_KEY);
  } catch {
    // A throwing Storage (e.g. security or quota errors) is an unreadable source, never an exception to the caller.
    return { ...base, status: 'source-unreadable', reason: 'storage-read-failed', eligibleForSwitch: false };
  }
  let source;
  if (raw === null) {
    source = [];
  } else {
    let parsed;
    try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
    if (!Array.isArray(parsed)) {
      return { ...base, status: 'source-unreadable', reason: 'app-list-not-an-array', eligibleForSwitch: false };
    }
    source = parsed;
  }

  // 2. Mirror: must exist and verify against its own digest.
  const row = await db.get('entries', 'current');
  const mirrorCorrupt = row && (!Array.isArray(row.list) || digestOf(row.list) !== row.digest);

  // 3. Legacy migration: verified in full by migration.js, never by its status field alone.
  const legacy = await readSourceStatus(db);
  const LEGACY_INCOMPLETE = new Set(['migration-not-complete', 'snapshot-missing']);
  const legacyState = legacy.canSwitch ? 'verified' : LEGACY_INCOMPLETE.has(legacy.reason) ? 'incomplete' : 'corrupt';

  const sourceDigest = digestOf(source);
  const common = {
    sourceCount: source.length,
    mirrorCount: row?.list?.length ?? null,
    sourceDigest,
    mirrorDigest: row?.digest ?? null,
    migrationComplete: legacyState === 'verified',
    migrationReason: legacy.canSwitch ? null : legacy.reason,
    mirrorSavedAt: row?.savedAt ?? null,
  };

  // Corrupt outranks incomplete, so a damaged copy is never reported as merely missing.
  if (mirrorCorrupt || legacyState === 'corrupt') {
    return {
      ...base, ...common, status: 'corrupt',
      reason: mirrorCorrupt ? 'mirror-digest-mismatch' : legacy.reason,
      eligibleForSwitch: false,
    };
  }
  if (!row) {
    return { ...base, ...common, status: 'incomplete', reason: 'mirror-missing', eligibleForSwitch: false };
  }
  if (legacyState === 'incomplete') {
    return { ...base, ...common, status: 'incomplete', reason: legacy.reason, eligibleForSwitch: false };
  }

  if (sourceDigest !== row.digest) {
    return { ...base, ...common, status: 'diverged', reason: 'source-and-mirror-differ', diff: diffLists(source, row.list), eligibleForSwitch: false };
  }
  return { ...base, ...common, status: 'consistent', eligibleForSwitch: true };
}

// Item-level differences by id. Duplicate ids keep the last occurrence.
export function diffLists(source, mirror) {
  const a = new Map(source.map((x) => [x?.id, x]));
  const b = new Map(mirror.map((x) => [x?.id, x]));
  const onlyInSource = [];
  const onlyInMirror = [];
  const changed = [];
  for (const [id, item] of a) {
    if (!b.has(id)) onlyInSource.push(id);
    else if (canonical(item) !== canonical(b.get(id))) changed.push(id);
  }
  for (const id of b.keys()) if (!a.has(id)) onlyInMirror.push(id);
  return { onlyInSource, onlyInMirror, changed };
}
