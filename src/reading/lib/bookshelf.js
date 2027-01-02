// 書櫃進階資料：狀態、讀完日期、類型/題材、頁數、實體書閱讀紀錄。
// 舊書沒有這些欄位時用既有欄位推定，不捏造日期；使用者編輯後才寫入新欄位。
import { isFinishedPercent } from './progress.js';

export const STATUS = [
  { key: 'want', label: '想讀' },
  { key: 'reading', label: '在讀' },
  { key: 'finished', label: '讀過' },
];
export const statusLabel = (key) => STATUS.find((s) => s.key === key)?.label || '在讀';

export const CATEGORIES = [
  '小說', '懸疑推理', '漫畫繪本', '言情', '心理成長', '傳記・回憶', '散文隨筆',
  '商業理財', '語言學習', '科技', '歷史', '生活', '其他',
];

// 書的狀態：優先用使用者設定的 status；舊書推定：
// 電子書讀到 99% 以上或實體書標記 finished → 讀過；
// 電子書有進度/讀過紀錄、或實體書（登錄了多半在讀，維持舊版「閱讀中」歸類）→ 在讀；
// 其餘電子書 → 想讀。
export function statusOfBook(book) {
  if (book.status && STATUS.some((s) => s.key === book.status)) return book.status;
  if (book.physical ? book.finished : isFinishedPercent(book.percent)) return 'finished';
  if (book.physical || (book.percent || 0) > 0 || book.lastRead) return 'reading';
  return 'want';
}

export const isFinishedBook = (book) => statusOfBook(book) === 'finished';

// 讀完日期 'YYYY-MM-DD'；舊書沒有就回 null（顯示尚未紀錄，不自動補假日期）
export function finishedDateOf(book) {
  return /^\d{4}-\d{2}-\d{2}$/.test(book.finishedAt || '') ? book.finishedAt : null;
}

// 有紀錄的年份（讀完年份），新到舊；至少含今年
export function finishedYears(books, thisYear = new Date().getFullYear()) {
  const years = new Set([thisYear]);
  for (const b of books) {
    const d = finishedDateOf(b);
    if (d && isFinishedBook(b)) years.add(Number(d.slice(0, 4)));
  }
  return [...years].sort((a, b) => b - a);
}

// 某年讀完的書（依讀完日期新到舊）
export function finishedInYear(books, year) {
  return books
    .filter((b) => isFinishedBook(b) && finishedDateOf(b)?.startsWith(`${year}-`))
    .sort((a, b) => finishedDateOf(b).localeCompare(finishedDateOf(a)));
}

// 某年 12 個月的讀完書單：[{ month: 1..12, books: [...] }]
export function finishedByMonth(books, year) {
  const months = Array.from({ length: 12 }, (_, i) => ({ month: i + 1, books: [] }));
  for (const b of finishedInYear(books, year)) {
    months[Number(finishedDateOf(b).slice(5, 7)) - 1].books.push(b);
  }
  return months;
}

// 已讀完但沒有讀完日期的舊書
export const finishedUndated = (books) =>
  books.filter((b) => isFinishedBook(b) && !finishedDateOf(b));

// 類型分布（只算有填類型的書；沒填的不硬歸類）
export function categoryCounts(books) {
  const counts = new Map();
  for (const b of books) {
    const c = (b.category || '').trim();
    if (c) counts.set(c, (counts.get(c) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

// 題材/標籤分布（一本書可有多個標籤）
export function tagCounts(books) {
  const counts = new Map();
  for (const b of books) {
    for (const t of b.tags || []) {
      const name = String(t).trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
}

export const parseTags = (text) =>
  [...new Set(String(text || '').split(/[,，、\s]+/).map((t) => t.trim()).filter(Boolean))].slice(0, 12);

// ---- 閱讀紀錄（實體書計時/補登；電子書手動補登也走這裡）----
// session: { id, bookId, date:'YYYY-MM-DD', seconds, startPage, endPage, note,
//            source:'timer'|'manual', createdAt, updatedAt, deleted? }
export const liveSessions = (sessions) => (sessions || []).filter((s) => s && !s.deleted && s.seconds > 0);

// 把手動/計時紀錄併進每日統計 { 'YYYY-MM-DD': { bookId: seconds } }（不改原物件）
// 電子書自動計時只存在 stats，實體書紀錄只存在 sessions，合併顯示不會重複計算。
export function combineStats(stats, sessions) {
  const out = {};
  for (const [day, byBook] of Object.entries(stats || {})) out[day] = { ...byBook };
  for (const s of liveSessions(sessions)) {
    out[s.date] = out[s.date] || {};
    out[s.date][s.bookId] = (out[s.date][s.bookId] || 0) + s.seconds;
  }
  return out;
}

export function sessionsOfBook(sessions, bookId) {
  return liveSessions(sessions)
    .filter((s) => s.bookId === bookId)
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || 0) - (a.createdAt || 0));
}

// 同步合併：同 id 取 updatedAt 較新（含 deleted 墓碑，刪除才不會被別台復活）
export function mergeSessions(local, remote) {
  const byId = new Map();
  for (const s of [...(remote || []), ...(local || [])]) {
    if (!s?.id) continue;
    const cur = byId.get(s.id);
    if (!cur || (s.updatedAt || s.createdAt || 0) >= (cur.updatedAt || cur.createdAt || 0)) byId.set(s.id, s);
  }
  return [...byId.values()].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
}

// 計時異常門檻：超過 12 小時多半是忘記按結束，存檔前要使用者確認實際分鐘數
export const TIMER_CONFIRM_SECONDS = 12 * 3600;

// ---- 書背外觀（穩定生成：同一本書每次長一樣）----
const hashOf = (s) => [...String(s || '')].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7);

export function spineStyle(book) {
  const h = hashOf(book.title);
  const hue = h % 360;
  // 寬度依頁數：200 頁約 30px、600 頁約 52px；沒填頁數用書名推一個穩定寬度
  const pages = Number(book.pageCount) || 0;
  const width = pages > 0
    ? Math.round(Math.min(58, Math.max(24, 20 + pages / 16)))
    : 28 + (h % 18);
  const height = 196 + (h % 34); // 196–229px，書架上有高有低
  return {
    width,
    height,
    background: `linear-gradient(90deg, hsl(${hue} 38% 26%), hsl(${hue} 42% 38%) 18%, hsl(${hue} 40% 32%) 82%, hsl(${hue} 38% 22%))`,
  };
}

export const DONUT_COLORS = ['#d9a441', '#5b84ae', '#7fb069', '#d97b8f', '#6fb3a6', '#c07a3e', '#9aa5b1', '#8e6fb8', '#b85c5c', '#4e7a6a', '#c9b458', '#6a7fb8', '#a66a8a'];
