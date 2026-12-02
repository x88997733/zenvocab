// Phase 4: read-only data integrity check between the app's localStorage list and the IndexedDB mirror.
//
// This module never writes (no db.commit, no storage writes) and never switches the read source.
// `switchAllowed` is always false here. `eligibleForSwitch` only reports whether a later stage MAY consider
// switching, once the data is shown to be complete. Callers should flush the mirror before checking,
// otherwise a save that is still queued shows up as 'diverged'.
import { canonical } from '../canon.js';
import { digestOf, LEGACY_META_KEY } from './migration.js';

// The key the app writes its word list to (src/utils/vocab.js, KEY).
export const APP_LIST_KEY = 'zen_vocab_v5';

// Status priority: source-unreadable > corrupt > incomplete > diverged > consistent.
export async function checkIntegrity(db, storage) {
  const base = { switchAllowed: false };

  if (!storage || typeof storage.getItem !== 'function') {
    return { ...base, status: 'source-unreadable', reason: 'no-legacy-storage', eligibleForSwitch: false };
  }

  // 1. Source: the list the app reads today.
  const raw = storage.getItem(APP_LIST_KEY);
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
  if (!row) {
    return { ...base, status: 'incomplete', reason: 'mirror-missing', sourceCount: source.length, eligibleForSwitch: false };
  }
  if (!Array.isArray(row.list) || digestOf(row.list) !== row.digest) {
    return { ...base, status: 'corrupt', reason: 'mirror-digest-mismatch', eligibleForSwitch: false };
  }

  // 3. Legacy migration: must be complete, and its stored copy must still be present.
  const meta = await db.get('meta', LEGACY_META_KEY);
  const migrationComplete = meta?.status === 'complete';

  const sourceDigest = digestOf(source);
  const mirrorDigest = row.digest;
  const common = {
    sourceCount: source.length,
    mirrorCount: row.list.length,
    sourceDigest,
    mirrorDigest,
    migrationComplete,
    mirrorSavedAt: row.savedAt ?? null,
  };

  if (sourceDigest !== mirrorDigest) {
    return { ...base, ...common, status: 'diverged', reason: 'source-and-mirror-differ', diff: diffLists(source, row.list), eligibleForSwitch: false };
  }
  if (!migrationComplete) {
    return { ...base, ...common, status: 'incomplete', reason: 'migration-not-complete', eligibleForSwitch: false };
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
