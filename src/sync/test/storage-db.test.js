// Storage adapter: stores, single-transaction atomicity, reopen, and schema upgrade from the v2 layout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb, STORES, SCHEMA_VERSION } from '../storage/db.js';

const names = (db) => [...db.db.objectStoreNames].sort();

test('fresh open creates every store', async () => {
  const db = await DeviceDb.open(new IDBFactory(), 'zv');
  assert.deepEqual(names(db), [...STORES].sort());
  assert.equal(SCHEMA_VERSION, 3);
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
