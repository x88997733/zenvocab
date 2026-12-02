// Storage adapter: stores, single-transaction atomicity, reopen, and schema upgrade from the v2 layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb, DbBlockedError, STORES, SCHEMA_VERSION } from '../storage/db.js';

const names = (db) => [...db.db.objectStoreNames].sort();

test('fresh open creates every store', async () => {
  const db = await DeviceDb.open(new IDBFactory(), 'zv');
  assert.deepEqual(names(db), [...STORES].sort());
  assert.equal(SCHEMA_VERSION, 4);
  db.close();
});

test('upgrade from the v2 layout keeps existing rows and adds meta and legacy_snapshot', async () => {
  const f = new IDBFactory();
  // Build a v2 database exactly as the Sync Lab did: four stores, one row.
  await new Promise((resolve, reject) => {
    const req = f.open('zv', 2);
    req.onupgradeneeded = () => {
      for (const s of ['device_state', 'ops_inbox', 'ops_pending', 'ops_quarantine']) req.result.createObjectStore(s);
    };
    req.onsuccess = () => {
      const tx = req.result.transaction('device_state', 'readwrite');
      tx.objectStore('device_state').put({ deviceId: 'd1', deviceSeq: 4, lc: 9 }, 'self');
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  const db = await DeviceDb.open(f, 'zv');
  assert.deepEqual(names(db), [...STORES].sort());
  assert.deepEqual(await db.get('device_state', 'self'), { deviceId: 'd1', deviceSeq: 4, lc: 9 }, 'existing row untouched');
  db.close();
});

test('upgrade from v3 adds the entries store and keeps existing rows', async () => {
  const f = new IDBFactory();
  const v3Stores = ['device_state', 'ops_inbox', 'ops_pending', 'ops_quarantine', 'meta', 'legacy_snapshot'];
  await new Promise((resolve, reject) => {
    const req = f.open('zv', 3);
    req.onupgradeneeded = () => { for (const st of v3Stores) req.result.createObjectStore(st); };
    req.onsuccess = () => {
      const tx = req.result.transaction('meta', 'readwrite');
      tx.objectStore('meta').put({ status: 'complete', digest: 'd' }, 'legacy_migration');
      tx.oncomplete = () => { req.result.close(); resolve(); };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  const db = await DeviceDb.open(f, 'zv');
  assert.ok(names(db).includes('entries'));
  assert.deepEqual(await db.get('meta', 'legacy_migration'), { status: 'complete', digest: 'd' });
  db.close();
});

test('multi-store commit is visible atomically after reopen', async () => {
  const f = new IDBFactory();
  const db = await DeviceDb.open(f, 'zv');
  await db.commit([
    { op: 'put', store: 'device_state', key: 'self', value: { deviceId: 'd', deviceSeq: 1, lc: 1 } },
    { op: 'put', store: 'ops_inbox', key: 'op1', value: { op: { x: 1 }, state: 'applied' } },
    { op: 'put', store: 'ops_pending', key: 1, value: { x: 1 } },
  ]);
  db.close();
  const back = await DeviceDb.open(f, 'zv');
  assert.equal((await back.get('device_state', 'self')).deviceSeq, 1);
  assert.equal((await back.get('ops_inbox', 'op1')).state, 'applied');
  assert.equal(await back.get('ops_pending', 1) !== undefined, true);
  back.close();
});

test('fault injection: abort midway persists nothing in ANY touched store', async () => {
  const f = new IDBFactory();
  const db = await DeviceDb.open(f, 'zv');
  await assert.rejects(db.commit([
    { op: 'put', store: 'device_state', key: 'self', value: { deviceId: 'd', deviceSeq: 1, lc: 1 } },
    { op: 'put', store: 'ops_inbox', key: 'op1', value: { op: {}, state: 'applied' } },
    { op: 'put', store: 'meta', key: 'm', value: { ok: true } },
  ], { abortAfter: 2 }), /aborted/);
  db.close();
  const back = await DeviceDb.open(f, 'zv');
  assert.equal(await back.get('device_state', 'self'), undefined);
  assert.equal(await back.get('ops_inbox', 'op1'), undefined);
  assert.equal(await back.get('meta', 'm'), undefined);
  back.close();
});

test('unknown store is refused before any write', async () => {
  const db = await DeviceDb.open(new IDBFactory(), 'zv');
  await assert.rejects(db.commit([
    { op: 'put', store: 'device_state', key: 'self', value: { a: 1 } },
    { op: 'put', store: 'nope', key: 'x', value: 1 },
  ]), /unknown store/);
  assert.equal(await db.get('device_state', 'self'), undefined);
  db.close();
});

test('missing IndexedDB factory fails closed', async () => {
  await assert.rejects(DeviceDb.open(undefined, 'zv'), /indexeddb-unavailable/);
});

// ---- blocked-open lifecycle (real blocker connection, fake-indexeddb) ----

// Fails the test instead of hanging when an IDB request never settles.
const within = (p, ms = 2000, msg = 'request never settled (still blocked)') => {
  let timer;
  const t = new Promise((_, rej) => { timer = setTimeout(() => rej(new Error(msg)), ms); });
  return Promise.race([p, t]).finally(() => clearTimeout(timer));
};

// Raw open that reports blocked and never closes its own connection unless asked to.
const openRaw = (f, name, version, { onblocked } = {}) => new Promise((resolve, reject) => {
  const req = f.open(name, version);
  req.onblocked = () => onblocked?.();
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

// A v2 database whose connection ignores versionchange, so any upgrade is blocked.
const blockerAtV2 = async (f) => openRaw(f, 'zv', 2);

test('blocked open rejects with DbBlockedError; late success closes its connection; later upgrade is not blocked', async () => {
  const f = new IDBFactory();
  const blocker = await blockerAtV2(f);
  // The open needs an upgrade (v2 -> v3) and the blocker does not close: onblocked must surface to the caller.
  await assert.rejects(within(DeviceDb.open(f, 'zv')), DbBlockedError);

  // Release the blocker. The abandoned request now succeeds in the background and must close itself.
  blocker.close();

  // A later open at a higher version must not be blocked by that leftover connection.
  let blockedLater = false;
  const v5 = await within(openRaw(f, 'zv', 5, { onblocked: () => { blockedLater = true; } }));
  assert.equal(blockedLater, false, 'leftover connection from the blocked request must not block the next upgrade');
  assert.deepEqual([...v5.objectStoreNames].sort(), [...STORES].sort(), 'additive upgrade completed');
  v5.close();
});

test('retry after the blocker closes succeeds and the blocked attempt is not treated as success', async () => {
  const f = new IDBFactory();
  const blocker = await blockerAtV2(f);
  await assert.rejects(within(DeviceDb.open(f, 'zv')), DbBlockedError);
  blocker.close();
  const db = await within(DeviceDb.open(f, 'zv'));
  assert.ok(db instanceof DeviceDb);
  assert.deepEqual(names(db), [...STORES].sort());
  db.close();
});
