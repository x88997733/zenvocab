// Phase 5: read-source adapter. localStorage stays the only formal source; nothing here switches it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb } from '../storage/db.js';
import { createEntriesMirror } from '../storage/mirror.js';
import { createReadSource, SWITCH_ENABLED } from '../storage/readSource.js';
import { APP_LIST_KEY } from '../storage/integrity.js';

class FakeLocks {
  constructor() { this.tail = Promise.resolve(); }
  request(_n, _o, cb) { const p = this.tail.then(() => cb()); this.tail = p.catch(() => {}); return p; }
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
const W = (id, word, extra = {}) => ({ id, word, favorite: false, box: 0, ...extra });

// App-style save: localStorage first, then the mirror.
async function appSave(storage, mirror, list) {
  storage.setItem(APP_LIST_KEY, JSON.stringify(list));
  mirror.save(list);
  await mirror.flush();
}

async function setup({ locks = new FakeLocks() } = {}) {
  const f = new IDBFactory();
  const storage = new FakeStorage();
  const mirror = createEntriesMirror({ openDb: () => DeviceDb.open(f, 'zenvocab-sync'), locks: () => locks, storage });
  const db = await DeviceDb.open(f, 'zenvocab-sync');
  const readSource = createReadSource({ db, storage, mirror, hasLocks: () => !!locks });
  return { f, storage, mirror, db, readSource };
}

function guard(db, storage) {
  const orig = db.commit.bind(db);
  const g = { commits: 0, writesBefore: storage.writes };
  db.commit = (...a) => { g.commits++; return orig(...a); };
  g.assertReadOnly = () => {
    assert.equal(g.commits, 0, 'no IndexedDB commits');
    assert.equal(storage.writes, g.writesBefore, 'localStorage untouched');
  };
  return g;
}

test('formal source is localStorage; selecting anything else throws and leaves the source unchanged', async () => {
  const { mirror, db, storage, readSource } = await setup();
  assert.equal(readSource.activeSource(), 'localStorage');
  assert.throws(() => readSource.selectSource('indexeddb'), /read-source-switch-disabled/);
  assert.equal(readSource.activeSource(), 'localStorage');
  assert.equal(SWITCH_ENABLED, false);
  readSource.selectSource('localStorage'); // the formal source itself is accepted
  await mirror.close(); db.close();
});

test('readFormal parses the list and returns a status instead of throwing on bad data', async () => {
  const { mirror, db, storage, readSource } = await setup();
  assert.deepEqual(readSource.readFormal(), { ok: true, list: [] });
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'a')]));
  assert.deepEqual(readSource.readFormal().list, [W('1', 'a')]);
  storage.setItem(APP_LIST_KEY, '{bad');
  assert.deepEqual(readSource.readFormal(), { ok: false, reason: 'app-list-not-json' });
  storage.setItem(APP_LIST_KEY, '{"a":1}');
  assert.equal(readSource.readFormal().reason, 'app-list-not-an-array');
  const throwing = { getItem() { throw new Error('denied'); } };
  const r2 = createReadSource({ db, storage: throwing, mirror, hasLocks: () => true });
  assert.deepEqual(r2.readFormal(), { ok: false, reason: 'storage-read-failed' });
  await mirror.close(); db.close();
});

test('pre-switch check: criteria met on a consistent state, but switching stays disabled', async () => {
  const { mirror, db, storage, readSource } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  const g = guard(db, storage);
  const r = await readSource.preSwitchCheck();
  assert.equal(r.criteriaMet, true);
  assert.equal(r.switchEnabled, false);
  assert.equal(r.allowed, false, 'allowed requires switchEnabled, which is false in phase 5');
  assert.deepEqual(r.blockers, []);
  assert.equal(readSource.activeSource(), 'localStorage');
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('pre-switch check lists every blocker: no Web Locks, diverged, corrupt', async () => {
  const noLocks = await setup({ locks: null });
  await appSave(noLocks.storage, noLocks.mirror, [W('1', 'a')]);
  const r1 = await noLocks.readSource.preSwitchCheck();
  assert.equal(r1.criteriaMet, false);
  assert.ok(r1.blockers.includes('web-locks-unavailable'));
  await noLocks.mirror.close(); noLocks.db.close();

  const diverged = await setup();
  await appSave(diverged.storage, diverged.mirror, [W('1', 'a')]);
  diverged.storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'changed')]));
  const r2 = await diverged.readSource.preSwitchCheck(); // flush first; still diverged
  assert.ok(r2.blockers.includes('integrity-diverged'));
  assert.equal(r2.allowed, false);
  await diverged.mirror.close(); diverged.db.close();

  const corrupt = await setup();
  await appSave(corrupt.storage, corrupt.mirror, [W('1', 'a')]);
  const row = await corrupt.db.get('entries', 'current');
  await corrupt.db.rawCommit([{ op: 'put', store: 'entries', key: 'current', value: { ...row, list: [W('1', 'evil')] } }]);
  const r3 = await corrupt.readSource.preSwitchCheck();
  assert.ok(r3.blockers.includes('integrity-corrupt'));
  await corrupt.mirror.close(); corrupt.db.close();
});

test('reconcile repairs an unmirrored localStorage edit, writes no localStorage, deletes no rows', async () => {
  const { mirror, db, storage, readSource } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple'), W('2', 'pear')])); // not mirrored
  const legacyBefore = (await db.getAllEntries('legacy_snapshot')).length;
  const g = guard(db, storage);
  const r = await readSource.reconcile();
  assert.equal(r.before, 'diverged');
  assert.equal(r.repaired, true);
  assert.equal(r.after, 'consistent');
  assert.equal((await db.getAllEntries('legacy_snapshot')).length, legacyBefore, 'no legacy rows removed');
  assert.equal((await db.get('entries', 'current')).list.length, 2);
  // reconcile writes to the mirror on purpose, so only the localStorage write count is asserted here.
  assert.equal(storage.writes, g.writesBefore, 'localStorage untouched');
  await mirror.close(); db.close();
});

test('reconcile never overwrites a corrupt mirror; it reports it', async () => {
  const { mirror, db, storage, readSource } = await setup();
  await appSave(storage, mirror, [W('1', 'a')]);
  const row = await db.get('entries', 'current');
  const tampered = [W('1', 'evil')];
  await db.rawCommit([{ op: 'put', store: 'entries', key: 'current', value: { ...row, list: tampered } }]);
  const r = await readSource.reconcile();
  assert.equal(r.repaired, false);
  assert.equal(r.after, 'corrupt');
  assert.deepEqual((await db.get('entries', 'current')).list, tampered, 'evidence preserved');
  await mirror.close(); db.close();
});

test('reconcile creates a missing mirror when localStorage has data', async () => {
  const { mirror, db, storage, readSource } = await setup();
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'a')]));
  const r = await readSource.reconcile();
  assert.equal(r.before, 'incomplete');
  assert.equal(r.repaired, true);
  assert.equal(r.after, 'consistent');
  await mirror.close(); db.close();
});

test('observe is read-only and reports mirror and integrity state', async () => {
  const { mirror, db, storage, readSource } = await setup();
  await appSave(storage, mirror, [W('1', 'a')]);
  const g = guard(db, storage);
  const o = await readSource.observe();
  assert.equal(o.activeSource, 'localStorage');
  assert.equal(o.switchEnabled, false);
  assert.equal(o.mirror.state, 'ok');
  assert.equal(o.mirror.migration, 'complete');
  assert.equal(o.integrity.status, 'consistent');
  assert.equal(o.integrity.mirrorCount, 1);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('observe never rejects, even when the database is closed', async () => {
  const { mirror, db, storage, readSource } = await setup();
  await appSave(storage, mirror, [W('1', 'a')]);
  db.close();
  const o = await readSource.observe();
  assert.equal(o.integrity.status, 'check-failed');
  await mirror.close();
});

test('observe never rejects when localStorage getItem throws', async () => {
  const { mirror, db, readSource } = await setup();
  const throwing = { getItem() { throw new Error('denied'); } };
  const ro = createReadSource({ db, storage: throwing, mirror, hasLocks: () => true });
  const o = await ro.observe();
  assert.equal(o.integrity.status, 'source-unreadable');
  assert.equal(o.integrity.reason, 'storage-read-failed');
  await mirror.close(); db.close();
});

test('reconcile without Web Locks: no attempt, repaired false, after stays diverged (not consistent)', async () => {
  const { mirror, db, storage } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple'), W('2', 'pear')])); // unmirrored edit
  const noLocks = createReadSource({ db, storage, mirror, hasLocks: () => false });
  const writesBefore = storage.writes;
  const r = await noLocks.reconcile();
  assert.equal(r.attempted, false);
  assert.equal(r.repaired, false);
  assert.equal(r.before, 'diverged');
  assert.equal(r.after, 'diverged', 'after reflects the real check, not a false consistent');
  assert.equal((await db.get('entries', 'current')).list.length, 1, 'mirror unchanged');
  assert.equal(storage.writes, writesBefore, 'localStorage untouched');
  await mirror.close(); db.close();
});

test('reconcile when the mirror write fails: repaired false, after diverged, error reported', async () => {
  const { mirror, db, storage } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple'), W('2', 'pear')])); // unmirrored edit
  // Share the same database, but make every write to the entries store fail.
  const orig = db.commit.bind(db);
  db.commit = (writes, opts) =>
    writes.some((w) => w.store === 'entries') ? Promise.reject(new Error('disk full')) : orig(writes, opts);
  const failingMirror = createEntriesMirror({ openDb: () => Promise.resolve(db), locks: () => new FakeLocks(), storage });
  const ro = createReadSource({ db, storage, mirror: failingMirror, hasLocks: () => true });
  const writesBefore = storage.writes;
  const r = await ro.reconcile();
  assert.equal(r.attempted, true);
  assert.equal(r.repaired, false);
  assert.equal(r.mirrorState, 'error');
  assert.match(r.mirrorError, /disk full/);
  assert.equal(r.after, 'diverged', 'after reflects the real check, not a false consistent');
  assert.notEqual(r.after, 'consistent');
  assert.equal(storage.writes, writesBefore, 'localStorage untouched');
  await failingMirror.close(); db.close();
});

test('default hasLocks (not passed) is fail-closed: reconcile never calls mirror.save', async () => {
  const { mirror, db, storage } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple'), W('2', 'pear')])); // unmirrored edit
  let saveCalls = 0;
  const origSave = mirror.save.bind(mirror);
  mirror.save = (list) => { saveCalls++; return origSave(list); };
  const defaulted = createReadSource({ db, storage, mirror }); // no hasLocks passed
  const writesBefore = storage.writes;
  const r = await defaulted.reconcile();
  assert.equal(saveCalls, 0, 'mirror.save must not be called without explicit Web Locks');
  assert.equal(r.attempted, false);
  assert.equal(r.repaired, false);
  assert.equal(r.before, 'diverged');
  assert.equal(r.after, 'diverged');
  assert.equal(storage.writes, writesBefore, 'localStorage untouched');
  // Without Web Locks the pre-switch gate also blocks.
  const gate = await defaulted.preSwitchCheck();
  assert.ok(gate.blockers.includes('web-locks-unavailable'));
  await mirror.close(); db.close();
});
