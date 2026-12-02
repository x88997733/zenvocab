// Word-list mirror (phase 3, snapshot mode). The app keeps writing localStorage exactly as before.
// This module mirrors each saved list into IndexedDB as a verified snapshot. It never writes localStorage
// and never removes anything. Reads still come from localStorage until a later stage switches the source.
//
// Guarantees:
//  - Writes are serialized in call order (promise chain) and under the cross-tab Web Lock.
//  - A failed mirror write is recorded in status(); it never throws into the caller or blocks the UI.
//  - No lock manager, no IndexedDB, or a blocked open: the write is refused and recorded (fail-closed).
//  - A failed open is not cached, so a later save retries (e.g. after another tab closes its connection).
//  - read() re-verifies the stored digest and reports tampering instead of returning the list.
import { DeviceDb } from './db.js';
import { digestOf, migrateLegacyStorage } from './migration.js';
import { withLock, ENTRIES_LOCK } from './locks.js';

export function createEntriesMirror({ openDb, locks, storage }) {
  let dbPromise = null;
  let chain = Promise.resolve();
  let migrated = false;
  const state = { state: 'idle', lastError: null, savedDigest: null, count: 0, migration: null };

  const getDb = () => {
    if (!dbPromise) {
      dbPromise = openDb().catch((e) => {
        dbPromise = null; // do not cache failure: the next save retries the open
        throw e;
      });
    }
    return dbPromise;
  };

  async function writeSnapshot(list) {
    const db = await getDb();
    const digest = digestOf(list);
    await db.commit([{
      op: 'put', store: 'entries', key: 'current',
      value: { list, digest, count: list.length, savedAt: new Date().toISOString() },
    }]);
    return digest;
  }

  async function migrateOnce(db) {
    if (migrated) return;
    state.migration = await migrateLegacyStorage(db, storage);
    // Only a settled migration stops retries. Pending or unreadable sources are retried on the next save.
    migrated = state.migration.status === 'complete' || state.migration.status === 'already-complete';
  }

  return {
    // Called after every localStorage save. Resolves when this save has been attempted; never rejects.
    save(list) {
      // Capture the value now: later mutations of the caller's array must not change this snapshot.
      const snapshot = JSON.parse(JSON.stringify(list));
      const run = async () => {
        try {
          const digest = await withLock(locks(), ENTRIES_LOCK, async () => {
            const db = await getDb();
            await migrateOnce(db);
            return writeSnapshot(snapshot);
          });
          state.state = 'ok';
          state.lastError = null;
          state.savedDigest = digest;
          state.count = snapshot.length;
        } catch (e) {
          state.state = 'error';
          state.lastError = String(e?.message || e);
        }
      };
      chain = chain.then(run, run);
      return chain;
    },

    // Read the mirrored list and verify it against its digest. Read-only.
    async read() {
      const db = await getDb();
      const row = await db.get('entries', 'current');
      if (!row) return { ok: false, reason: 'empty' };
      if (!Array.isArray(row.list) || digestOf(row.list) !== row.digest) {
        return { ok: false, reason: 'digest-mismatch' };
      }
      return { ok: true, list: row.list, digest: row.digest };
    },

    status() {
      return { ...state };
    },

    // Wait for every queued save to finish (used by tests and by shutdown paths).
    flush() {
      return chain;
    },

    async close() {
      await chain;
      if (dbPromise) {
        const db = await dbPromise.catch(() => null);
        db?.close();
      }
      dbPromise = null;
      migrated = false;
    },
  };
}

// Production singleton. Built lazily so importing this module has no side effects in tests or SSR.
let singleton = null;
export function entriesMirror() {
  if (!singleton) {
    singleton = createEntriesMirror({
      openDb: () => {
        if (!globalThis.indexedDB) return Promise.reject(new Error('indexeddb-unavailable: fail-closed'));
        return DeviceDb.open(globalThis.indexedDB);
      },
      locks: () => {
        const m = globalThis.navigator?.locks;
        if (!m) throw new Error('web-locks-unavailable: fail-closed, cannot serialize writes across tabs');
        return m;
      },
      storage: globalThis.localStorage,
    });
  }
  return singleton;
}
