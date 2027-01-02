import { get, set, del } from 'idb-keyval';

// 書櫃清單（不含全文）
export const loadBooks = () => get('books').then((v) => v ?? []);
// 存檔時幫「內容有變」的書蓋 updatedAt，雲端同步靠它判斷哪邊比較新。
export async function saveBooks(books) {
  const prev = new Map((await loadBooks()).map((b) => [b.id, b]));
  const now = Date.now();
  const stamped = books.map((b) => {
    const old = prev.get(b.id);
    if (!old) return { ...b, updatedAt: b.updatedAt || now };
    const strip = ({ updatedAt, ...rest }) => JSON.stringify(rest);
    return strip(old) === strip(b) ? b : { ...b, updatedAt: now };
  });
  await set('books', stamped);
  return stamped;
}

// 每本書的全文段落（轉成繁體後存入）
export const loadText = (id) => get(`text:${id}`).then((v) => v ?? []);
export const saveText = (id, paragraphs) => set(`text:${id}`, paragraphs);

// 閱讀時間：{ "2026-11-11": { bookId: seconds } }
export const loadStats = () => get('stats').then((v) => v ?? {});

export function todayKey(d = new Date()) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// 寫入佇列：避免同時寫入時互相覆蓋
let queue = Promise.resolve();
export function addReadingSeconds(bookId, seconds) {
  if (seconds <= 0) return Promise.resolve();
  queue = queue.then(async () => {
    const stats = await loadStats();
    const day = todayKey();
    stats[day] = stats[day] || {};
    stats[day][bookId] = (stats[day][bookId] || 0) + seconds;
    await set('stats', stats);
  });
  return queue;
}

// 封面圖（Blob）
export const saveCover = (id, blob) => set(`cover:${id}`, blob);
export const loadCover = (id) => get(`cover:${id}`);

// 刪除書時清掉全文與封面
export async function deleteBookData(id) {
  // 刪除紀錄（tombstone）：讓雲端同步知道這本書是被刪掉的，不要從別台裝置同步回來。
  const tombs = (await get('bookTombs')) ?? {};
  tombs[id] = Date.now();
  await set('bookTombs', tombs);
  await del(`text:${id}`);
  await del(`file:${id}`);
  await del(`cover:${id}`);
  await del(`chapters:${id}`);
  await del(`anno:${id}`);
  await del(`analysis:${id}`);
  await del(`phys:${id}`);
}

// 目錄（章節）
export const loadChapters = (id) => get(`chapters:${id}`).then((v) => v ?? null);
export const saveChapters = (id, toc) => set(`chapters:${id}`, toc);

// 書籤、劃線、閱讀設定（每本書）：{ bookmarks: [], highlights: [], settings: {} }
export const loadAnno = (id) => get(`anno:${id}`).then((v) => v ?? { bookmarks: [], highlights: [], settings: null });
export const saveAnno = (id, anno) => set(`anno:${id}`, anno);

// 書籍解析（AI 產生一次後保存，可重新產生）
export const loadAnalysis = (id) => get(`analysis:${id}`).then((v) => v ?? null);
export const saveAnalysis = (id, data) => set(`analysis:${id}`, data);

// 實體書拍下的內頁文字：[{ id, text, createdAt }]
export const loadPhysPages = (id) => get(`phys:${id}`).then((v) => v ?? []);
export const savePhysPages = (id, pages) => set(`phys:${id}`, pages);

// 電子書原檔（EPUB/PDF/TXT 的 Blob），匯入時保存，雲端同步會一起上傳。
export const saveOriginalFile = (id, blob) => set(`file:${id}`, blob);
export const loadOriginalFile = (id) => get(`file:${id}`);

// 實體書閱讀紀錄（計時/手動補登）：[{ id, bookId, date, seconds, startPage, endPage, note, source, createdAt, updatedAt, deleted? }]
// 與電子書自動統計 stats 分開存，顯示時合併，不會重複計算；刪除留墓碑（deleted）供雲端同步。
export const loadSessions = () => get('sessions').then((v) => v ?? []);
export const saveSessions = (sessions) => set('sessions', sessions);

// 進行中的實體書計時（只存本機）：{ bookId, startedAt }，重整/離開頁面回來可接續
export const loadActiveTimer = () => get('activeTimer').then((v) => v ?? null);
export const saveActiveTimer = (timer) => set('activeTimer', timer);
export const clearActiveTimer = () => del('activeTimer');

// 雲端同步狀態與刪除紀錄（cloudSync.js 使用）
export const loadBookTombs = () => get('bookTombs').then((v) => v ?? {});
export const saveBookTombs = (tombs) => set('bookTombs', tombs);
export const loadSyncState = () => get('bookSyncState').then((v) => v ?? {});
export const saveSyncState = (state) => set('bookSyncState', state);
export const saveStats = (stats) => set('stats', stats);
// 同步寫入專用：不蓋 updatedAt，避免兩台裝置互相把時間灌新、同步停不下來。
export const saveBooksRaw = (books) => set('books', books);
