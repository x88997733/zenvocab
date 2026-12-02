// Phase 6: read-only app status. Injected dependencies; no real browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceDb } from '../storage/db.js';
import { createEntriesMirror } from '../storage/mirror.js';
import { observeAppSync } from '../storage/appStatus.js';
import { viewModel } from '../ui/statusView.js';
import { APP_LIST_KEY } from '../storage/integrity.js';

class FakeLocks { constructor() { this.tail = Promise.resolve(); } request(_n, _o, cb) { const p = this.tail.then(() => cb()); this.tail = p.catch(() => {}); return p; } }
class FakeStorage {
  constructor(obj = {}) { this.map = new Map(Object.entries(obj)); this.writes = 0; }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { this.writes++; this.map.set(k, String(v)); }
  removeItem(k) { this.writes++; this.map.delete(k); }
  clear() { this.writes++; this.map.clear(); }
}
const W = (id, word) => ({ id, word, favorite: false, box: 0 });

async function prepared() {
  const f = new IDBFactory();
  const storage = new FakeStorage();
  const mirror = createEntriesMirror({ openDb: () => DeviceDb.open(f, 'zenvocab-sync'), locks: () => new FakeLocks(), storage });
  storage.setItem(APP_LIST_KEY, JSON.stringify([W('1', 'apple')]));
  mirror.save([W('1', 'apple')]);
  await mirror.flush();
  return { f, storage, mirror };
}

test('observeAppSync reports consistent, writes nothing, and closes its connection', async () => {
  const { f, storage, mirror } = await prepared();
  let captured;
  let commits = 0;
  const open = async () => {
    const db = await DeviceDb.open(f, 'zenvocab-sync');
    const orig = db.commit.bind(db);
    db.commit = (...a) => { commits++; return orig(...a); };
    captured = db;
    return db;
  };
  const writesBefore = storage.writes;
  const obs = await observeAppSync({ open, mirror, storage, hasLocks: () => true });
  assert.equal(obs.integrity.status, 'consistent');
  assert.equal(obs.switchEnabled, false);
  assert.equal(obs.activeSource, 'localStorage');
  assert.equal(commits, 0, 'no IndexedDB writes');
  assert.equal(storage.writes, writesBefore, 'no localStorage writes');
  assert.throws(() => captured.db.transaction('entries'), 'connection closed after observing');
  await mirror.close();
});

test('observeAppSync resolves with check-failed when the database cannot open', async () => {
  const { storage, mirror } = await prepared();
  const obs = await observeAppSync({ open: () => Promise.reject(new Error('indexeddb-unavailable')), mirror, storage, hasLocks: () => true });
  assert.equal(obs.integrity.status, 'check-failed');
  assert.match(obs.integrity.reason, /indexeddb-unavailable/);
  assert.equal(obs.switchEnabled, false);
  await mirror.close();
});

test('observeAppSync with no Web Locks still reports, and the gate stays closed', async () => {
  const { f, storage, mirror } = await prepared();
  const obs = await observeAppSync({ open: () => DeviceDb.open(f, 'zenvocab-sync'), mirror, storage, hasLocks: () => false });
  assert.equal(obs.integrity.status, 'consistent');
  assert.equal(obs.switchEnabled, false);
  await mirror.close();
});

test('viewModel maps statuses to readable text and keeps the switch disabled', () => {
  const ok = viewModel({ activeSource: 'localStorage', integrity: { status: 'consistent', sourceCount: 2, mirrorCount: 2 }, mirror: { state: 'ok', migration: 'complete' }, observedAt: '2026-12-03T00:00:00Z' });
  assert.equal(ok.tone, 'ok');
  assert.equal(ok.headline, '本機與鏡像一致');
  assert.deepEqual(ok.rows[0], ['讀取來源', '本機儲存（切換功能尚未開放）']);
  assert.deepEqual(ok.rows[2], ['單字數（本機 / 鏡像）', '2 / 2']);
  assert.deepEqual(ok.rows[4], ['遷移狀態', '已完成']);
});

test('viewModel: corrupt is an error and says not to switch; unknown statuses fall back', () => {
  const c = viewModel({ integrity: { status: 'corrupt' }, mirror: {} });
  assert.equal(c.tone, 'error');
  assert.match(c.headline, /請勿切換/);
  const u = viewModel({ integrity: { status: 'something-new' }, mirror: {} });
  assert.equal(u.tone, 'error');
  assert.equal(u.headline, '未知狀態');
});

test('viewModel shows the last mirror error text, and missing counts as a dash', () => {
  const v = viewModel({ integrity: { status: 'diverged', sourceCount: null, mirrorCount: 1 }, mirror: { state: 'error', lastError: 'disk full', migration: 'pending' } });
  assert.equal(v.rows[2][1], '— / 1');
  assert.equal(v.rows[3][1], '最近一次寫入失敗：disk full');
  assert.equal(v.rows[4][1], '進行中');
});

// ---- never reject: every failure path resolves with check-failed ----

test('mirror.status() throwing: resolves with check-failed, not a rejection', async () => {
  const { f, storage, mirror } = await prepared();
  const broken = { status() { throw new Error('status boom'); } };
  const obs = await observeAppSync({ open: () => DeviceDb.open(f, 'zenvocab-sync'), mirror: broken, storage, hasLocks: () => true });
  assert.equal(obs.integrity.status, 'check-failed');
  assert.match(obs.integrity.reason, /status boom/);
  assert.equal(obs.switchEnabled, false);
  assert.equal(obs.mirror.state, 'unknown');
  await mirror.close();
});

test('default mirror initialisation throwing (dependency read throws): resolves with check-failed', async () => {
  const { f, storage, mirror } = await prepared();
  const deps = { open: () => DeviceDb.open(f, 'zenvocab-sync'), storage, hasLocks: () => true };
  Object.defineProperty(deps, 'mirror', { get() { throw new Error('mirror init boom'); } });
  const obs = await observeAppSync(deps);
  assert.equal(obs.integrity.status, 'check-failed');
  assert.match(obs.integrity.reason, /mirror init boom/);
  await mirror.close();
});

test('localStorage access throwing: resolves with check-failed, not a rejection', async () => {
  const { f, mirror } = await prepared();
  const deps = { open: () => DeviceDb.open(f, 'zenvocab-sync'), mirror, hasLocks: () => true };
  Object.defineProperty(deps, 'storage', { get() { throw new Error('SecurityError: storage disabled'); } });
  const obs = await observeAppSync(deps);
  assert.equal(obs.integrity.status, 'check-failed');
  assert.match(obs.integrity.reason, /SecurityError/);
  await mirror.close();
});

test('db.close() throwing: the normal observation is still returned, not a rejection', async () => {
  const { f, storage, mirror } = await prepared();
  const open = async () => {
    const db = await DeviceDb.open(f, 'zenvocab-sync');
    db.close = () => { throw new Error('close boom'); };
    return db;
  };
  const obs = await observeAppSync({ open, mirror, storage, hasLocks: () => true });
  assert.equal(obs.integrity.status, 'consistent');
  await mirror.close();
});

test('open() throwing synchronously: resolves with check-failed', async () => {
  const { storage, mirror } = await prepared();
  const obs = await observeAppSync({ open: () => { throw new Error('sync open boom'); }, mirror, storage, hasLocks: () => true });
  assert.equal(obs.integrity.status, 'check-failed');
  assert.match(obs.integrity.reason, /sync open boom/);
  await mirror.close();
});

test('diverged text makes no promise of automatic repair', () => {
  const v = viewModel({ integrity: { status: 'diverged' }, mirror: {} });
  assert.equal(v.headline, '本機與鏡像資料尚未一致');
  assert.doesNotMatch(v.headline, /自動/);
});

test('viewModel: the startup row shows pending before a check, then the recorded result', () => {
  const before = viewModel({ integrity: { status: 'consistent' }, mirror: {} }, null);
  assert.equal(before.rows[6][0], '啟動檢查');
  assert.equal(before.rows[6][1], '本次開啟尚未完成');
  const after = viewModel({ integrity: { status: 'consistent' }, mirror: {} }, { status: 'diverged', at: '2026-12-03T00:00:00Z' });
  assert.match(after.rows[6][1], /^本機與鏡像資料尚未一致 · /);
});

test('startup row: incomplete is labelled as a historical startup result', () => {
  const v = viewModel({ integrity: { status: 'consistent' }, mirror: {} }, { status: 'incomplete', at: '2026-12-03T00:00:00Z' });
  assert.match(v.rows[6][1], /^啟動時尚未完成初始化（歷史結果） · /);
  assert.doesNotMatch(v.rows[6][1], /資料尚未完整/);
});

test('startup row: other statuses keep their existing wording', () => {
  const at = '2026-12-03T00:00:00Z';
  for (const [status, text] of [
    ['consistent', '本機與鏡像一致'],
    ['diverged', '本機與鏡像資料尚未一致'],
    ['corrupt', '鏡像或遷移資料損毀，請勿切換，需人工檢查'],
    ['check-failed', '完整性檢查失敗'],
  ]) {
    const v = viewModel({ integrity: { status: 'consistent' }, mirror: {} }, { status, at });
    assert.match(v.rows[6][1], new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} · `), status);
  }
});

test('integrity row and headline are unchanged by the startup wording', () => {
  const obs = { integrity: { status: 'incomplete', sourceCount: 0, mirrorCount: null }, mirror: { state: 'ok', migration: 'pending' }, observedAt: '2026-12-03T00:00:00Z' };
  const without = viewModel(obs, null);
  const withIncomplete = viewModel(obs, { status: 'incomplete', at: '2026-12-03T00:00:00Z' });
  assert.equal(withIncomplete.headline, '資料尚未完整（遷移或鏡像尚未完成）');
  assert.equal(withIncomplete.headline, without.headline);
  assert.equal(withIncomplete.tone, without.tone);
  assert.deepEqual(withIncomplete.rows.slice(0, 6), without.rows.slice(0, 6));
  assert.equal(withIncomplete.rows[1][1], '資料尚未完整（遷移或鏡像尚未完成）');
});
