// 書櫃雲端同步（方案 B：連電子書檔案一起同步）
// 沿用單字同步的 Google Drive appDataFolder（App 隱藏資料夾），不需要新的帳號或金鑰。
//
// 雲端檔案：
//   zenvocab-books.json   manifest：書單（含進度）、讀書心得、閱讀統計、刪除紀錄、每本書的檔案對照
//   zvbook-<id>.json      每本書的內容包：全文段落、目錄、書籤/劃線、AI 解析、實體書內頁、封面（base64）
//   zvfile-<id>           電子書原檔（EPUB/PDF/TXT，新匯入的書才有；舊書沒有原檔，靠內容包跨裝置閱讀）
//
// 合併規則：
//   書單/心得：同 id 取 updatedAt 較新的；刪除紀錄比書新就刪掉（不會從別台裝置復活）。
//   統計：每一天每一本取較大的秒數（避免重複同步把時間灌水）。
//   內容包/原檔：本機有改過就上傳；本機沒改而雲端較新就下載。兩邊都改時以本機為準。
import { listAppFiles, downloadAppFile, uploadAppFile, deleteAppFile, isSignedIn } from '../../services/drive.js';
import {
  loadBooks, saveBooksRaw, loadText, saveText, loadCover, saveCover,
  loadChapters, saveChapters, loadAnno, saveAnno, loadAnalysis, saveAnalysis,
  loadPhysPages, savePhysPages, loadStats, saveStats, loadOriginalFile,
  saveOriginalFile, loadBookTombs, saveBookTombs, loadSyncState, saveSyncState,
  deleteBookData, loadSessions, saveSessions,
} from './store.js';
import { mergeSessions } from './bookshelf.js';
import { loadNotes, saveNotes } from './notes.js';

const MANIFEST = 'zenvocab-books.json';
const bundleName = (id) => `zvbook-${id}.json`;
const fileName = (id) => `zvfile-${id}`;

let running = null;
let timer = null;
const listeners = new Set();
export function onBookSyncStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
function emit(status) {
  listeners.forEach((fn) => { try { fn(status); } catch { /* ignore */ } });
}

// 內容指紋：判斷本機內容包自上次同步後有沒有改過（FNV-1a，夠用就好）
function hash(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16);
}

async function blobToBase64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < buf.length; i += CH) bin += String.fromCharCode(...buf.subarray(i, i + CH));
  return btoa(bin);
}
function base64ToBlob(b64, type) {
  const bin = atob(b64);
  const buf = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) buf[i] = bin.charCodeAt(i);
  return new Blob([buf], { type: type || 'image/jpeg' });
}

async function buildBundle(book) {
  const [text, chapters, anno, analysis, phys, cover] = await Promise.all([
    loadText(book.id), loadChapters(book.id), loadAnno(book.id),
    loadAnalysis(book.id), loadPhysPages(book.id), loadCover(book.id),
  ]);
  return {
    version: 1,
    text, chapters, anno, analysis, phys,
    cover: cover ? { type: cover.type, data: await blobToBase64(cover) } : null,
  };
}

async function applyBundle(book, bundle) {
  await saveText(book.id, bundle.text || []);
  if (bundle.chapters) await saveChapters(book.id, bundle.chapters);
  if (bundle.anno) await saveAnno(book.id, bundle.anno);
  if (bundle.analysis) await saveAnalysis(book.id, bundle.analysis);
  if (bundle.phys) await savePhysPages(book.id, bundle.phys);
  if (bundle.cover?.data) await saveCover(book.id, base64ToBlob(bundle.cover.data, bundle.cover.type));
}

function mergeByUpdatedAt(local, remote, tombs) {
  const byId = new Map();
  for (const item of [...remote, ...local]) {
    if (!item?.id) continue;
    const cur = byId.get(item.id);
    if (!cur || (item.updatedAt || item.addedAt || 0) >= (cur.updatedAt || cur.addedAt || 0)) byId.set(item.id, item);
  }
  return [...byId.values()].filter((item) => {
    const deletedAt = tombs[item.id];
    return !deletedAt || deletedAt < (item.updatedAt || item.addedAt || 0);
  });
}

function mergeStats(local, remote) {
  const out = JSON.parse(JSON.stringify(remote || {}));
  for (const [day, books] of Object.entries(local || {})) {
    out[day] = out[day] || {};
    for (const [id, sec] of Object.entries(books)) {
      out[day][id] = Math.max(out[day][id] || 0, sec || 0);
    }
  }
  return out;
}

async function doSync() {
  if (!(await isSignedIn())) {
    emit({ state: 'signed-out' });
    return { ok: false, reason: 'signed-out' };
  }
  emit({ state: 'syncing' });
  const files = await listAppFiles();
  const byName = new Map(files.map((f) => [f.name, f]));
  const manifestFile = byName.get(MANIFEST);
  let remote = { books: [], notes: [], stats: {}, tombs: {}, bundles: {}, sessions: [] };
  if (manifestFile) {
    try { remote = { ...remote, ...(await (await downloadAppFile(manifestFile.id)).json()) }; } catch { /* 雲端 manifest 壞掉就以本機重建 */ }
  }

  const [localBooks, localNotes, localStats, localTombs, state, localSessions] = await Promise.all([
    loadBooks(), loadNotes(), loadStats(), loadBookTombs(), loadSyncState(), loadSessions(),
  ]);
  const tombs = { ...(remote.tombs || {}) };
  for (const [id, at] of Object.entries(localTombs)) tombs[id] = Math.max(tombs[id] || 0, at);

  const books = mergeByUpdatedAt(localBooks, remote.books || [], tombs)
    .sort((a, b) => (b.lastRead || 0) - (a.lastRead || 0) || (b.addedAt || 0) - (a.addedAt || 0));
  const notes = mergeByUpdatedAt(localNotes, remote.notes || [], {});
  const stats = mergeStats(localStats, remote.stats);
  // 實體書閱讀紀錄：同 id 取較新（含刪除墓碑）
  const sessions = mergeSessions(localSessions, remote.sessions);

  // 套用刪除：本機有、但合併後消失的書，清掉本機資料
  const keepIds = new Set(books.map((b) => b.id));
  for (const b of localBooks) {
    if (!keepIds.has(b.id)) await deleteBookData(b.id);
  }

  const bundles = { ...(remote.bundles || {}) };
  const nextState = { ...state };
  let uploaded = 0;
  let downloaded = 0;

  for (const book of books) {
    const name = bundleName(book.id);
    const remoteFile = byName.get(name);
    const remoteInfo = bundles[book.id] || {};
    const localBundle = await buildBundle(book);
    const localJson = JSON.stringify(localBundle);
    const localHash = hash(localJson);
    const synced = state[book.id] || {};
    const localDirty = synced.hash !== localHash;
    const remoteNewer = remoteFile && (remoteInfo.updatedAt || 0) > (synced.remoteUpdatedAt || 0);

    if (localDirty || !remoteFile) {
      // 本機有改（或雲端還沒有）→ 上傳。舊書第一次同步也走這裡，自動遷移上雲端。
      const id = await uploadAppFile(remoteFile?.id, name, localJson, 'application/json');
      const updatedAt = Date.now();
      bundles[book.id] = { ...remoteInfo, bundleId: id, updatedAt, hash: localHash };
      nextState[book.id] = { ...synced, hash: localHash, remoteUpdatedAt: updatedAt };
      uploaded += 1;
    } else if (remoteNewer) {
      const bundle = await (await downloadAppFile(remoteFile.id)).json();
      await applyBundle(book, bundle);
      const appliedHash = hash(JSON.stringify(await buildBundle(book)));
      nextState[book.id] = { ...synced, hash: appliedHash, remoteUpdatedAt: remoteInfo.updatedAt };
      downloaded += 1;
    }

    // 電子書原檔
    const origName = fileName(book.id);
    const remoteOrig = byName.get(origName);
    const localOrig = await loadOriginalFile(book.id);
    if (localOrig && (!remoteOrig || Number(remoteOrig.size || 0) !== localOrig.size)) {
      const id = await uploadAppFile(remoteOrig?.id, origName, localOrig, book.fileType || localOrig.type || 'application/octet-stream');
      bundles[book.id] = { ...(bundles[book.id] || {}), fileId: id };
      uploaded += 1;
    } else if (!localOrig && remoteOrig) {
      const blob = await (await downloadAppFile(remoteOrig.id)).blob();
      await saveOriginalFile(book.id, blob);
      downloaded += 1;
    }
  }

  // 清掉已刪除書的雲端檔案
  for (const id of Object.keys(tombs)) {
    if (keepIds.has(id)) continue;
    for (const name of [bundleName(id), fileName(id)]) {
      const f = byName.get(name);
      if (f) { try { await deleteAppFile(f.id); } catch { /* 下次再清 */ } }
    }
    delete bundles[id];
    delete nextState[id];
  }

  await saveBooksRaw(books);
  await saveNotes(notes);
  await saveStats(stats);
  await saveSessions(sessions);
  await saveBookTombs(tombs);
  await saveSyncState(nextState);

  const manifest = { version: 1, updatedAt: Date.now(), books, notes, stats, tombs, bundles, sessions };
  await uploadAppFile(manifestFile?.id, MANIFEST, JSON.stringify(manifest), 'application/json');

  const result = { ok: true, books: books.length, uploaded, downloaded, at: Date.now() };
  emit({ state: 'done', ...result });
  return result;
}

// 同步書櫃。重複呼叫會共用同一次執行，不會同時跑兩份。
export function syncBooks() {
  if (!running) {
    running = doSync()
      .catch((e) => {
        const result = { ok: false, reason: e.code === 'reauth' ? 'reauth' : 'error', message: e.message };
        emit({ state: result.reason, ...result });
        return result;
      })
      .finally(() => { running = null; });
  }
  return running;
}

// 變更後延遲同步（閱讀進度頻繁更新時不會一直打雲端）
export function scheduleBookSync(delay = 4000) {
  clearTimeout(timer);
  timer = setTimeout(() => { syncBooks(); }, delay);
}
