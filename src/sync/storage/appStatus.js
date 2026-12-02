// Read-only sync status for the app (phase 6). Builds the dependencies once per call and always closes its connection.
// Never writes, never repairs, never switches the read source, and never rejects: every failure path,
// including default dependency setup and closing the database, resolves with integrity.status 'check-failed'.
import { openProductionDb } from './db.js';
import { entriesMirror } from './mirror.js';
import { createReadSource } from './readSource.js';

const reasonOf = (e) => String(e?.message || e);

// Mirror status is read defensively: a failing status() must not turn into a rejection.
function safeMirrorStatus(mirror) {
  try {
    const s = mirror.status();
    return {
      state: s.state,
      lastError: s.lastError ?? null,
      savedDigest: s.savedDigest ?? null,
      count: s.count ?? null,
      migration: s.migration?.status ?? null,
    };
  } catch (e) {
    return { state: 'unknown', lastError: reasonOf(e), savedDigest: null, count: null, migration: null };
  }
}

function failedView(reason, mirror) {
  return {
    activeSource: 'localStorage',
    switchEnabled: false,
    mirror: mirror ? safeMirrorStatus(mirror) : { state: 'unknown', lastError: null, savedDigest: null, count: null, migration: null },
    integrity: { status: 'check-failed', reason, sourceCount: null, mirrorCount: null },
    observedAt: new Date().toISOString(),
  };
}

export async function observeAppSync(deps = {}) {
  let mirror;
  let storage;
  let hasLocks;
  let open;
  // Default dependency setup is inside the guard too: entriesMirror() or a throwing localStorage getter must not reject.
  try {
    mirror = deps.mirror ?? entriesMirror();
    storage = deps.storage !== undefined ? deps.storage : globalThis.localStorage;
    hasLocks = deps.hasLocks ?? (() => !!globalThis.navigator?.locks);
    open = deps.open ?? openProductionDb;
  } catch (e) {
    return failedView(reasonOf(e), mirror);
  }

  let db = null;
  try {
    db = await open();
    return await createReadSource({ db, storage, mirror, hasLocks }).observe();
  } catch (e) {
    return failedView(reasonOf(e), mirror);
  } finally {
    if (db) {
      // A failing close() must not change the result or reject.
      try { db.close(); } catch { /* ignored: the observation is already determined */ }
    }
  }
}
