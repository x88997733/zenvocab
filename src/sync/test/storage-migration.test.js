// localStorage -> IndexedDB copy migration. The source is never written; re-runs never duplicate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb } from '../storage/db.js';
import { migrateLegacyStorage, readSourceStatus, readLegacySnapshot } from '../storage/migration.js';

// Storage-like source. Records every write attempt so tests can assert the source is untouched.
class FakeStorage {
  constructor(obj) { this.map = new Map(Object.entries(obj)); this.writes = 0; }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.writes++; this.map.set(k, String(v)); }
  removeItem(k) { this.writes++; this.map.delete(k); }
  clear() { this.writes++; this.map.clear(); }
  snapshot() { return Object.fromEntries(this.map); }
}

const SAMPLE = {
  zen_vocab_v5: JSON.stringify([{ id: 'w1', text: 'apple' }]),
  zen_vocab_list: JSON.stringify(['old-1']),
  zen_vocab_list_v2: JSON.stringify(['old-2']),
  zen_vocab_list_v3: JSON.stringify(['old-3']),
  zen_vocab_list_permanent: JSON.stringify(['keep']),
  zen_vocab_tomb: JSON.stringify({ w9: 1 }),
  zen_streak: '7',
};

// Counts db.commit calls so tests can assert "no writes happened".
function countingDb(db) {
  const orig = db.commit.bind(db);
  const c = { calls: 0 };
  db.commit = (writes, opts) => { c.calls++; return orig(writes, opts); };
  return c;
}

async function freshDb() {
  return DeviceDb.open(new IDBFactory(), 'zv');
}

test('copies every key verbatim, including historical zen_vocab_* keys, and never writes the source', async () => {
  const db = await freshDb();
  const src = new FakeStorage(SAMPLE);
  const before = src.snapshot();
  const r = await migrateLegacyStorage(db, src);
  assert.equal(r.status, 'complete');
  assert.equal(r.count, Object.keys(SAMPLE).length);
  assert.equal(src.writes, 0, 'localStorage was never written, removed or cleared');
  assert.deepEqual(src.snapshot(), before);
  const row = await db.get('legacy_snapshot', r.digest);
  const copied = Object.fromEntries(row.entries.map((e) => [e.key, e.value]));
  assert.deepEqual(copied, SAMPLE);
  db.close();
});

test('re-running after success writes nothing and leaves exactly one snapshot', async () => {
  const db = await freshDb();
  const src = new FakeStorage(SAMPLE);
  await migrateLegacyStorage(db, src);
  const c = countingDb(db);
  const again = await migrateLegacyStorage(db, src);
  assert.equal(again.status, 'already-complete');
  assert.equal(again.wrote, false);
  assert.equal(c.calls, 0, 'no commit on the second run');
  assert.equal((await db.getAllEntries('legacy_snapshot')).length, 1, 'no duplicate import');
  db.close();
});

test('fault: copy transaction aborts -> nothing stored, source intact, retry completes once', async () => {
  const db = await freshDb();
  const src = new FakeStorage(SAMPLE);
  const before = src.snapshot();
  await assert.rejects(migrateLegacyStorage(db, src, { copyCommit: { abortAfter: 1 } }), /aborted/);
  assert.equal(await db.get('meta', 'legacy_migration'), undefined);
  assert.equal((await db.getAllEntries('legacy_snapshot')).length, 0);
  assert.deepEqual(src.snapshot(), before);
  const r = await migrateLegacyStorage(db, src);
  assert.equal(r.status, 'complete');
  assert.equal((await db.getAllEntries('legacy_snapshot')).length, 1);
  db.close();
});

test('fault: completion transaction aborts -> status stays pending, cannot switch, retry completes', async () => {
  const db = await freshDb();
  const src = new FakeStorage(SAMPLE);
  await assert.rejects(migrateLegacyStorage(db, src, { completeCommit: { abortAfter: 1 } }), /aborted/);
  assert.equal((await db.get('meta', 'legacy_migration')).status, 'pending');
  assert.equal((await readSourceStatus(db)).canSwitch, false);
  const r = await migrateLegacyStorage(db, src);
  assert.equal(r.status, 'complete');
  assert.equal((await db.getAllEntries('legacy_snapshot')).length, 1, 'same digest, no duplicate row');
  assert.equal((await readSourceStatus(db)).canSwitch, true);
  db.close();
});

test('source changes between copy and re-read -> pending, no completion, next run recopies', async () => {
  const db = await freshDb();
  const src = new FakeStorage(SAMPLE);
  const r = await migrateLegacyStorage(db, src, {
    betweenSteps: async () => src.setItem('zen_streak', '8'),
  });
  assert.equal(r.status, 'pending');
  assert.equal(r.reason, 'source-changed-during-migration');
  assert.equal((await readSourceStatus(db)).canSwitch, false);
  const again = await migrateLegacyStorage(db, src);
  assert.equal(again.status, 'complete');
  assert.equal(again.count, Object.keys(SAMPLE).length);
  db.close();
});

test('a tampered stored snapshot blocks the read-source gate (fail-closed)', async () => {
  const db = await freshDb();
  const src = new FakeStorage(SAMPLE);
  const r = await migrateLegacyStorage(db, src);
  const row = await db.get('legacy_snapshot', r.digest);
  await db.rawCommit([{
    op: 'put', store: 'legacy_snapshot', key: r.digest,
    value: { ...row, entries: [...row.entries, { key: 'zen_extra', value: 'x' }], count: row.count + 1 },
  }]);
  const gate = await readSourceStatus(db);
  assert.equal(gate.canSwitch, false);
  assert.equal(gate.reason, 'snapshot-digest-mismatch');
  db.close();
});

test('unreadable source (non-string value) is reported and nothing is written', async () => {
  const db = await freshDb();
  const src = new FakeStorage({ zen_vocab_v5: '[]' });
  src.getItem = () => 42;
  const c = countingDb(db);
  const r = await migrateLegacyStorage(db, src);
  assert.equal(r.status, 'source-unreadable');
  assert.equal(c.calls, 0);
  db.close();
});

test('missing storage object is reported, not treated as empty', async () => {
  const db = await freshDb();
  assert.equal((await migrateLegacyStorage(db, null)).status, 'source-unreadable');
  assert.equal(readLegacySnapshot(undefined).reason, 'no-legacy-storage');
  db.close();
});

test('empty localStorage completes with count 0', async () => {
  const db = await freshDb();
  const r = await migrateLegacyStorage(db, new FakeStorage({}));
  assert.equal(r.status, 'complete');
  assert.equal(r.count, 0);
  db.close();
});

test('read-source gate is closed before any migration', async () => {
  const db = await freshDb();
  const gate = await readSourceStatus(db);
  assert.equal(gate.canSwitch, false);
  assert.equal(gate.reason, 'migration-not-complete');
  db.close();
});
