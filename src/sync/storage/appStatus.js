// Read-only sync status for the app (phase 6). Builds the dependencies once per call and always closes its connection.
// Never writes, never switches the read source, and never rejects.
import { openProductionDb } from './db.js';
import { entriesMirror } from './mirror.js';
import { createReadSource } from './readSource.js';

export async function observeAppSync({
  open = openProductionDb,
  mirror = entriesMirror(),
  storage = globalThis.localStorage,
  hasLocks = () => !!globalThis.navigator?.locks,
} = {}) {
  let db;
  try {
    db = await open();
  } catch (e) {
    const m = mirror.status();
    return {
      activeSource: 'localStorage',
      switchEnabled: false,
      mirror: { state: m.state, lastError: m.lastError, savedDigest: m.savedDigest, count: m.count, migration: null },
      integrity: { status: 'check-failed', reason: String(e?.message || e), sourceCount: null, mirrorCount: null },
      observedAt: new Date().toISOString(),
    };
  }
  try {
    return await createReadSource({ db, storage, mirror, hasLocks }).observe();
  } finally {
    db.close();
  }
}
