// Phase 3 snapshot mirror: Web Locks serialization, restart, add/edit/delete, migration, failure handling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb } from '../storage/db.js';
import { createEntriesMirror } from '../storage/mirror.js';
import { getLockManager, withLock, ENTRIES_LOCK } from '../storage/locks.js';

// In-memory Web Locks stand-in: exclusive per name, FIFO. Records the maximum concurrent holders.
class FakeLocks {
  constructor() { this.tail = Promise.resolve(); this.active = 0; this.max = 0; this.granted = []; }
  request(name, { mode }, cb) {
    const run = async () => {
      this.active++; this.max = Math.max(this.max, this.active); this.granted.push(name);
      try { return await cb(); } finally { this.active--; }
    };
    const p = this.tail.then(run);
    this.tail = p.catch(() => {});
    return p;
  }
}

class FakeStorage {
  constructor(obj = {}) { this.map = new Map(Object.entries(obj)); this.writes = 0; }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.writes++; this.map.set(k, String(v)); }
  removeItem(k) { this.writes++; this.map.delete(k); }
  clear() { this.writes++; this.map.clear(); }
}

const mirrorFor = (factory, { locks = new FakeLocks(), storage = new FakeStorage() } = {}) => ({
  mirror: createEntriesMirror({ openDb: () => DeviceDb.open(factory, 'zenvocab-sync'), locks: () => locks, storage }),
  locks, storage,
});

const W = (id, word) => ({ id, word, favorite: false, box: 0 });

test('add, edit and delete are mirrored; the final list survives restart', async () => {
  const f = new IDBFactory();
  const { mirror } = mirrorFor(f);
  await mirror.save([W('1', 'apple')]);
  await mirror.save([W('1', 'apple'), W('2', 'pear')]);
  await mirror.save([{ ...W('1', 'apple'), box: 3 }]); // edit 1, delete 2
  await mirror.flush();
  assert.equal(mirror.status().state, 'ok');
  await mirror.close();

  const again = createEntriesMirror({ openDb: () => DeviceDb.open(f, 'zenvocab-sync'), locks: () => new FakeLocks(), storage: new FakeStorage() });
  const back = await again.read();
  assert.equal(back.ok, true);
  assert.deepEqual(back.list, [{ ...W('1', 'apple'), box: 3 }]);
  await again.close();
});

test('rapid saves are applied in call order and the last one wins', async () => {
  const f = new IDBFactory();
  const { mirror, locks } = mirrorFor(f);
  for (let i = 0; i < 20; i++) mirror.save([W(String(i), 'w' + i)]);
  await mirror.flush();
  assert.equal((await mirror.read()).list[0].id, '19');
  assert.equal(locks.max, 1, 'never more than one holder of the entries lock');
  assert.ok(locks.granted.every((n) => n === ENTRIES_LOCK));
  await mirror.close();
});

test('mirror never writes localStorage, and migration copies the source once without changing it', async () => {
  const f = new IDBFactory();
  const storage = new FakeStorage({ zen_vocab_v5: '[1]', zen_vocab_list_v2: '[2]', zen_vocab_tomb: '{}' });
  const before = [...storage.map.entries()];
  const { mirror } = mirrorFor(f, { storage });
  await mirror.save([W('1', 'a')]);
  await mirror.save([W('1', 'b')]);
  await mirror.flush();
  assert.equal(storage.writes, 0, 'localStorage untouched by the mirror and the migration');
  assert.deepEqual([...storage.map.entries()], before);
  assert.equal(mirror.status().migration.status, 'complete');
  const db = await DeviceDb.open(f, 'zenvocab-sync');
  assert.equal((await db.getAllEntries('legacy_snapshot')).length, 1, 'migration copied once');
  db.close();
  await mirror.close();
});

test('no Web Locks manager: the write is refused and recorded, nothing is written to IndexedDB', async () => {
  const f = new IDBFactory();
  const mirror = createEntriesMirror({
    openDb: () => DeviceDb.open(f, 'zenvocab-sync'),
    locks: () => { throw new Error('web-locks-unavailable: fail-closed'); },
    storage: new FakeStorage(),
  });
  await mirror.save([W('1', 'a')]);
  assert.equal(mirror.status().state, 'error');
  assert.match(mirror.status().lastError, /web-locks-unavailable/);
  assert.deepEqual(await mirror.read().catch((e) => e.message), { ok: false, reason: 'empty' });
  await mirror.close();
});

test('IndexedDB unavailable: save resolves without throwing and records the error', async () => {
  const mirror = createEntriesMirror({
    openDb: () => Promise.reject(new Error('indexeddb-unavailable: fail-closed')),
    locks: () => new FakeLocks(),
    storage: new FakeStorage(),
  });
  await assert.doesNotReject(mirror.save([W('1', 'a')]));
  assert.equal(mirror.status().state, 'error');
  assert.match(mirror.status().lastError, /indexeddb-unavailable/);
  await mirror.close();
});

test('blocked open is not cached: a later save succeeds once the blocker closes', async () => {
  const f = new IDBFactory();
  // A v3 database held open by a connection that ignores versionchange, so the v4 upgrade is blocked.
  const blocker = await new Promise((res, rej) => {
    const req = f.open('zenvocab-sync', 3);
    req.onupgradeneeded = () => { for (const s of ['device_state','ops_inbox','ops_pending','ops_quarantine','meta','legacy_snapshot']) req.result.createObjectStore(s); };
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
  const { mirror } = mirrorFor(f);
  await mirror.save([W('1', 'a')]);
  assert.equal(mirror.status().state, 'error');
  assert.match(mirror.status().lastError, /indexeddb-blocked/);
  blocker.close();
  await mirror.save([W('1', 'a')]);
  await mirror.flush();
  assert.equal(mirror.status().state, 'ok');
  assert.equal((await mirror.read()).ok, true);
  await mirror.close();
});

test('tampered stored snapshot is reported by read(), never returned as data', async () => {
  const f = new IDBFactory();
  const { mirror } = mirrorFor(f);
  await mirror.save([W('1', 'a')]);
  await mirror.flush();
  const db = await DeviceDb.open(f, 'zenvocab-sync');
  const row = await db.get('entries', 'current');
  await db.rawCommit([{ op: 'put', store: 'entries', key: 'current', value: { ...row, list: [W('1', 'evil')] } }]);
  db.close();
  assert.deepEqual(await mirror.read(), { ok: false, reason: 'digest-mismatch' });
  await mirror.close();
});

test('the caller array is copied at save time: later mutation does not change the mirrored snapshot', async () => {
  const f = new IDBFactory();
  const { mirror } = mirrorFor(f);
  const list = [W('1', 'a')];
  const p = mirror.save(list);
  list[0].word = 'mutated';
  await p;
  await mirror.flush();
  assert.equal((await mirror.read()).list[0].word, 'a');
  await mirror.close();
});

test('withLock and getLockManager: fail closed without navigator.locks', async () => {
  assert.throws(() => getLockManager({}), /web-locks-unavailable/);
  const m = new FakeLocks();
  assert.equal(await withLock(m, 'x', async () => 7), 7);
});
