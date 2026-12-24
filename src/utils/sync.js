import { norm } from './vocab';

// 刪除紀錄：{ 單字 id: 刪除時間 }，避免另一台裝置把已刪除的字又同步回來。
const TOMB_KEY = 'zen_vocab_tomb';

export function loadTombs() {
  try {
    return JSON.parse(localStorage.getItem(TOMB_KEY) || '{}');
  } catch {
    return {};
  }
}

export function addTomb(id) {
  const t = loadTombs();
  t[id] = new Date().toISOString();
  try {
    localStorage.setItem(TOMB_KEY, JSON.stringify(t));
  } catch {
    /* 儲存空間不足時略過 */
  }
}

// 復原刪除時移除刪除紀錄，讓單字能正常同步。
export function removeTomb(id) {
  const t = loadTombs();
  delete t[id];
  try {
    localStorage.setItem(TOMB_KEY, JSON.stringify(t));
  } catch {
    /* 儲存空間不足時略過 */
  }
}

// 合併本機與雲端：同一個 id 取較新的 updatedAt；同一個字只留一筆；被刪除且刪除時間較新的不保留。
export function mergeSync(local, remote, tombs) {
  const byId = new Map();
  const put = (e) => {
    if (!e || !e.id) return;
    const cur = byId.get(e.id);
    if (!cur || (e.updatedAt || '') > (cur.updatedAt || '')) byId.set(e.id, e);
  };
  local.forEach(put);
  remote.forEach(put);

  const byWord = new Map();
  for (const e of byId.values()) {
    const deletedAt = tombs[e.id];
    if (deletedAt && deletedAt >= (e.updatedAt || '')) continue;
    const k = norm(e.word);
    const cur = byWord.get(k);
    if (!cur || (e.updatedAt || '') > (cur.updatedAt || '')) byWord.set(k, e);
  }
  return [...byWord.values()].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}
