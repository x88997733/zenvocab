// Phase 4 integrity check: read-only, reports divergence, never switches the read source.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb } from '../storage/db.js';
import { createEntriesMirror } from '../storage/mirror.js';
import { checkIntegrity, diffLists, APP_LIST_KEY } from '../storage/integrity.js';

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

// Mirrors the app's behaviour: write localStorage first, then mirror.
async function appSave(storage, mirror, list) {
  storage.setItem(APP_LIST_KEY, JSON.stringify(list));
  mirror.save(list);
  await mirror.flush();
}

async function setup() {
  const f = new IDBFactory();
  const storage = new FakeStorage();
  const mirror = createEntriesMirror({ openDb: () => DeviceDb.open(f, 'zenvocab-sync'), locks: () => new FakeLocks(), storage });
  const db = await DeviceDb.open(f, 'zenvocab-sync');
  return { f, storage, mirror, db };
}

test('consistent after app saves, and the check writes nothing', async () => {
  const { storage, mirror, db } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  await appSave(storage, mirror, [W('1', 'apple', { box: 2 }), W('2', 'pear')]);
  const writesBefore = storage.writes;
  let commits = 0;
  const orig = db.commit.bind(db);
  db.commit = (...a) => { commits++; return orig(...a); };
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'consistent');
  assert.equal(r.eligibleForSwitch, true);
  assert.equal(r.switchAllowed, false, 'phase 4 never switches the read source');
  assert.equal(storage.writes, writesBefore);
  assert.equal(commits, 0, 'no IndexedDB writes');
  await mirror.close(); db.close();
});

test('a localStorage change that was not mirrored is reported as diverged with the exact diff', async () => {
  const { storage, mirror, db } = await setup();
  await appSave(storage, mirror, [W('1', 'apple'), W('2', 'pear')]);
  // Simulate a save whose mirror write never happened: edit 1, delete 2, add 3.
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple', { box: 5 }), W('3', 'plum')]));
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'diverged');
  assert.equal(r.eligibleForSwitch, false);
  assert.deepEqual(r.diff, { onlyInSource: ['3'], onlyInMirror: ['2'], changed: ['1'] });
  await mirror.close(); db.close();
});

test('flushing the mirror after the save makes the same state consistent again', async () => {
  const { storage, mirror, db } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple'), W('9', 'kiwi')]));
  assert.equal((await checkIntegrity(db, storage)).status, 'diverged');
  mirror.save(JSON.parse(storage.getItem(APP_LIST_KEY)));
  await mirror.flush();
  assert.equal((await checkIntegrity(db, storage)).status, 'consistent');
  await mirror.close(); db.close();
});

test('no mirror row yet: incomplete, not consistent', async () => {
  const { storage, mirror, db } = await setup();
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple')]));
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'incomplete');
  assert.equal(r.reason, 'mirror-missing');
  await mirror.close(); db.close();
});

test('tampered mirror is corrupt, regardless of the source', async () => {
  const { storage, mirror, db } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  const row = await db.get('entries', 'current');
  await db.rawCommit([{ op: 'put', store: 'entries', key: 'current', value: { ...row, list: [W('1', 'evil')] } }]);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'corrupt');
  assert.equal(r.eligibleForSwitch, false);
  await mirror.close(); db.close();
});

test('matching digests but migration not complete: incomplete, not eligible', async () => {
  const { storage, mirror, db } = await setup();
  await appSave(storage, mirror, [W('1', 'apple')]);
  await db.rawCommit([{ op: 'put', store: 'meta', key: 'legacy_migration', value: { status: 'pending', digest: 'x' } }]);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'incomplete');
  assert.equal(r.reason, 'migration-not-complete');
  assert.equal(r.eligibleForSwitch, false);
  await mirror.close(); db.close();
});

test('unparseable or non-array app list is source-unreadable', async () => {
  const { storage, mirror, db } = await setup();
  storage.setItem(APP_LIST_KEY, '{not json');
  assert.equal((await checkIntegrity(db, storage)).status, 'source-unreadable');
  storage.setItem(APP_LIST_KEY, '{"a":1}');
  assert.equal((await checkIntegrity(db, storage)).status, 'source-unreadable');
  assert.equal((await checkIntegrity(db, null)).reason, 'no-legacy-storage');
  await mirror.close(); db.close();
});

test('diffLists: duplicate ids keep the last occurrence; identical items are not changed', () => {
  assert.deepEqual(diffLists([W('1', 'a'), W('1', 'b')], [W('1', 'b')]), { onlyInSource: [], onlyInMirror: [], changed: [] });
  assert.deepEqual(diffLists([W('1', 'a')], [W('1', 'a', { box: 1 })]), { onlyInSource: [], onlyInMirror: [], changed: ['1'] });
});

// ---- legacy migration verification (readSourceStatus) ----

// Wraps db.commit and records storage writes, so each case can prove the check was read-only.
function guard(db, storage) {
  const orig = db.commit.bind(db);
  const g = { commits: 0 };
  db.commit = (...a) => { g.commits++; return orig(...a); };
  g.writesBefore = storage.writes;
  g.assertReadOnly = () => {
    assert.equal(g.commits, 0, 'integrity check must not call db.commit');
    assert.equal(storage.writes, g.writesBefore, 'integrity check must not modify localStorage');
  };
  return g;
}

async function migratedSetup() {
  const s = await setup();
  await appSave(s.storage, s.mirror, [W('1', 'apple')]);
  const legacy = await s.db.get('meta', 'legacy_migration');
  assert.equal(legacy.status, 'complete', 'precondition: migration completed');
  return { ...s, digest: legacy.digest };
}

test('migration verified and mirror matches: consistent, eligible, still not switched', async () => {
  const { storage, mirror, db } = await migratedSetup();
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'consistent');
  assert.equal(r.eligibleForSwitch, true);
  assert.equal(r.switchAllowed, false);
  assert.equal(r.migrationComplete, true);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('meta complete but the legacy snapshot row is deleted: incomplete, not eligible', async () => {
  const { storage, mirror, db, digest } = await migratedSetup();
  await db.rawCommit([{ op: 'delete', store: 'legacy_snapshot', key: digest }]);
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'incomplete');
  assert.equal(r.reason, 'snapshot-missing');
  assert.equal(r.eligibleForSwitch, false);
  assert.equal(r.migrationComplete, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('meta complete but the legacy snapshot content was tampered: corrupt, not eligible', async () => {
  const { storage, mirror, db, digest } = await migratedSetup();
  const row = await db.get('legacy_snapshot', digest);
  // Change a value but keep count and digest fields, so only the digest check can catch it.
  const entries = row.entries.map((e, i) => (i === 0 ? { ...e, value: e.value + 'X' } : e));
  await db.rawCommit([{ op: 'put', store: 'legacy_snapshot', key: digest, value: { ...row, entries } }]);
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'corrupt');
  assert.equal(r.reason, 'snapshot-digest-mismatch');
  assert.equal(r.eligibleForSwitch, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('legacy snapshot count does not match its entries: corrupt, not eligible', async () => {
  const { storage, mirror, db, digest } = await migratedSetup();
  const row = await db.get('legacy_snapshot', digest);
  await db.rawCommit([{ op: 'put', store: 'legacy_snapshot', key: digest, value: { ...row, count: row.count + 5 } }]);
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'corrupt');
  assert.equal(r.reason, 'snapshot-count-mismatch');
  assert.equal(r.eligibleForSwitch, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('legacy snapshot with a malformed entry (non-string value) is corrupt, without throwing', async () => {
  const { storage, mirror, db, digest } = await migratedSetup();
  const row = await db.get('legacy_snapshot', digest);
  const entries = [{ key: 'zen_vocab_v5', value: 42 }];
  await db.rawCommit([{ op: 'put', store: 'legacy_snapshot', key: digest, value: { ...row, entries, count: 1 } }]);
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'corrupt');
  assert.equal(r.reason, 'snapshot-malformed');
  assert.equal(r.eligibleForSwitch, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('legacy snapshot stored under the wrong key (row digest differs): corrupt, not eligible', async () => {
  const { storage, mirror, db, digest } = await migratedSetup();
  const row = await db.get('legacy_snapshot', digest);
  await db.rawCommit([{ op: 'put', store: 'legacy_snapshot', key: digest, value: { ...row, digest: 'f'.repeat(64) } }]);
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'corrupt');
  assert.equal(r.reason, 'snapshot-digest-mismatch');
  assert.equal(r.eligibleForSwitch, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('corrupt legacy outranks a diverged mirror', async () => {
  const { storage, mirror, db, digest } = await migratedSetup();
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'changed')]));
  const row = await db.get('legacy_snapshot', digest);
  await db.rawCommit([{ op: 'put', store: 'legacy_snapshot', key: digest, value: { ...row, count: 99 } }]);
  const g = guard(db, storage);
  const r = await checkIntegrity(db, storage);
  assert.equal(r.status, 'corrupt');
  assert.equal(r.eligibleForSwitch, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});

test('localStorage getItem throws: source-unreadable with storage-read-failed, resolves instead of rejecting', async () => {
  const { storage, mirror, db } = await migratedSetup();
  const throwing = {
    getItem() { throw new Error('SecurityError: storage access denied'); },
    setItem() { throw new Error('must not write'); },
    removeItem() { throw new Error('must not write'); },
    get writes() { return storage.writes; },
  };
  const g = guard(db, throwing);
  let r;
  await assert.doesNotReject(async () => { r = await checkIntegrity(db, throwing); });
  assert.equal(r.status, 'source-unreadable');
  assert.equal(r.reason, 'storage-read-failed');
  assert.equal(r.eligibleForSwitch, false);
  assert.equal(r.switchAllowed, false);
  g.assertReadOnly();
  await mirror.close(); db.close();
});
