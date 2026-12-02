// Minimal IndexedDB wrapper over fake-indexeddb (real IDB semantics in Node, not iOS).
// Writes for one commit go in ONE readwrite transaction across all touched stores.
// ops_quarantine (schema v2): unuploaded ops that belong to a retired deviceId. Never uploaded, never deleted by code.
export const STORES = ['device_state', 'ops_inbox', 'ops_pending', 'ops_quarantine'];
export const SCHEMA_VERSION = 2;

export class DeviceDb {
  static open(factory, name = 'zv-device') {
    return new Promise((resolve, reject) => {
      const req = factory.open(name, SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s);
      };
      req.onsuccess = () => resolve(new DeviceDb(req.result));
      req.onerror = () => reject(req.error);
    });
  }

  constructor(db) {
    this.db = db;
  }

  get(store, key) {
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction(store, 'readonly');
      const q = tx.objectStore(store).get(key);
      q.onsuccess = () => resolve(q.result);
      q.onerror = () => reject(q.error);
    });
  }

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

  // writes: [{ op: 'put'|'delete', store, key, value? }]. One transaction.
  // opts.abortAfter = n: call tx.abort() after the n-th write (fault injection).
  commit(writes, opts = {}) {
    if (writes.length === 0) return Promise.resolve();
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

  // Raw single-store write used only by tests to simulate damage or split transactions.
  rawCommit(writes) {
    return this.commit(writes);
  }
}
