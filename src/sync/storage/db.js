// IndexedDB storage adapter for the sync core (R3.5 §21.0A).
// Every write for one logical commit goes through ONE readwrite transaction across all touched stores.
// A failed or aborted transaction persists nothing; the caller's in-memory state is not advanced.
//
// Stores:
//   device_state       'self' -> { deviceId, deviceSeq, lc }
//   ops_inbox          opId   -> { op, state }            (applied / verified operations)
//   ops_pending        deviceSeq -> op                    (own operations not yet confirmed in the cloud)
//   ops_quarantine     opId   -> { op, reason }           (un-uploaded ops of retired identities; never uploaded or merged)
//   meta               key    -> metadata                 (migration status, etc.)
//   legacy_snapshot    digest -> { digest, entries }      (verbatim copy of the old localStorage values)
//   entries            'current' -> { list, digest, count, savedAt }  (word-list snapshot mirrored from the app)
//
// Schema history: v2 = the four sync stores (Sync Lab). v3 adds meta and legacy_snapshot. v4 adds entries.
// Upgrades only ADD missing stores; existing rows are never rewritten or dropped.

export const DB_NAME = 'zenvocab-sync';
export const STORES = ['device_state', 'ops_inbox', 'ops_pending', 'ops_quarantine', 'meta', 'legacy_snapshot', 'entries'];
export const SCHEMA_VERSION = 4;

export class DbBlockedError extends Error {
  constructor(name) {
    super(`indexeddb-blocked: ${name} is open in another tab/version; refusing to open (fail-closed)`);
    this.name = 'DbBlockedError';
  }
}

export class DeviceDb {
  // factory: an IDBFactory (globalThis.indexedDB in the app, fake-indexeddb in tests).
  //
  // Settlement rules:
  //  - The returned promise settles exactly once (first of: success, error, blocked).
  //  - onblocked settles it with DbBlockedError. The IDB request stays pending until the blocking
  //    connections close, so a late onsuccess is still possible. A late success is NOT a success for
  //    the caller: its connection is closed immediately, so it cannot block later schema upgrades.
  //  - A late upgrade (onupgradeneeded after blocked) is allowed to finish. It only adds empty stores
  //    (additive, idempotent), so completing it cannot change data; the connection is closed afterwards.
  static open(factory, name = DB_NAME) {
    if (!factory) return Promise.reject(new Error('indexeddb-unavailable: fail-closed, sync cannot persist'));
    return new Promise((resolve, reject) => {
      let settled = false;
      const settleResolve = (db) => { if (!settled) { settled = true; resolve(db); } };
      const settleReject = (err) => { if (!settled) { settled = true; reject(err); } };
      const req = factory.open(name, SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      };
      req.onblocked = () => settleReject(new DbBlockedError(name));
      req.onerror = (ev) => { ev.preventDefault?.(); settleReject(req.error); };
      req.onsuccess = () => {
        const db = req.result;
        if (settled) {
          // Blocked (or already failed) before this success: release the connection now.
          db.close();
          return;
        }
        // Another tab wants to upgrade: release our connection so it can proceed.
        db.onversionchange = () => db.close();
        settleResolve(new DeviceDb(db));
      };
    });
  }

  constructor(db) {
    this.db = db;
  }

  close() {
    this.db.close();
  }

  get(store, key) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readonly');
      const q = tx.objectStore(store).get(key);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
  }

  // All [{ key, value }] pairs of one store, read in a single read-only transaction.
  getAllEntries(store) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readonly');
      const os = tx.objectStore(store);
      const kr = os.getAllKeys();
      const vr = os.getAll();
      tx.oncomplete = () => resolve(kr.result.map((k, i) => ({ key: k, value: vr.result[i] })));
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('aborted'));
    });
  }

  // writes: [{ op: 'put'|'delete', store, key, value? }]. Exactly one transaction.
  // opts.abortAfter = n: call tx.abort() after the n-th write (fault injection for tests).
  commit(writes, opts = {}) {
    if (writes.length === 0) return Promise.resolve();
    for (const w of writes) {
      if (!STORES.includes(w.store)) return Promise.reject(new Error(`unknown store: ${w.store}`));
    }
    const names = [...new Set(writes.map((w) => w.store))];
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(names, 'readwrite');
      tx.oncomplete = () => resolve();
      tx.onerror = (ev) => { ev.preventDefault?.(); };
      tx.onabort = () => reject(new Error('transaction aborted'));
      let n = 0;
      for (const w of writes) {
        const os = tx.objectStore(w.store);
        if (w.op === 'delete') os.delete(w.key);
        else os.put(w.value, w.key);
        n++;
        if (opts.abortAfter !== undefined && n === opts.abortAfter) {
          tx.abort();
          return;
        }
      }
    });
  }

  // Raw single commit used only by tests to simulate damage or split transactions.
  rawCommit(writes) {
    return this.commit(writes);
  }
}

// Production entry point. Throws (fail-closed) when IndexedDB is missing, e.g. some private modes.
export function openProductionDb(globalFactory = globalThis.indexedDB, name = DB_NAME) {
  return DeviceDb.open(globalFactory, name);
}
