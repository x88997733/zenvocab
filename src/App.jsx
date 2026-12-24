import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Loader2 } from 'lucide-react';
import Nav from './components/Nav';
import Toast from './components/Toast';
import WordDetail from './components/WordDetail';
import HomePage from './pages/HomePage';
import SearchPage from './pages/SearchPage';
import LibraryPage from './pages/LibraryPage';
import SettingsPage from './pages/SettingsPage';
import { lookupWord } from './services/api';
import { cleanEntry, dueEntries, gradeEntry, loadEntries, mergeEntries, norm, saveEntries } from './utils/vocab';
import { isSignedIn, pullRemote, pushRemote, signIn, signOut } from './services/drive';
import { addTomb, loadTombs, mergeSync, removeTomb } from './utils/sync';
import { currentStreak, recordStudyDay } from './utils/streak';

// 書櫃（含閱讀器）、掃描、複習點到才載入，首頁開啟更快。
const ScanPage = lazy(() => import('./pages/ScanPage'));
const ReviewPage = lazy(() => import('./pages/ReviewPage'));
const ReadingApp = lazy(() => import('./reading/ReadingApp'));

export default function App() {
  const [page, setPage] = useState('home');
  const [entries, setEntries] = useState(loadEntries);
  const [selected, setSelected] = useState(null);
  const [toasts, setToasts] = useState([]);
  const [drive, setDrive] = useState({ signedIn: false, busy: false, last: '' });
  const [streak, setStreak] = useState(() => currentStreak());
  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const applyingRemote = useRef(false);
  const pushTimer = useRef(null);
  const syncedOnce = useRef(false);
  const syncing = useRef(false);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const d = q.get('drive');
    if (!d) return;
    window.history.replaceState(null, '', window.location.pathname);
    if (d === 'ok') toast('Google 雲端硬碟已連接');
    else toast('連接失敗，請再試一次', 'error');
  }, []);

  useEffect(() => {
    isSignedIn().then((ok) => {
      setDrive((s) => ({ ...s, signedIn: ok }));
      if (ok) runSync();
    });
  }, []);

  useEffect(() => {
    if (applyingRemote.current) {
      applyingRemote.current = false;
      return;
    }
    if (!syncedOnce.current) return;
    clearTimeout(pushTimer.current);
    pushTimer.current = setTimeout(() => runSync(), 2000);
    return () => clearTimeout(pushTimer.current);
  }, [entries]);

  useEffect(() => {
    if (!saveEntries(entries)) toast('瀏覽器儲存空間不足，請先匯出單字備份', 'error');
  }, [entries]);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const w = (q.get('add') || '').trim();
    if (!w) return;
    window.history.replaceState(null, '', window.location.pathname);
    setPage('search');
    toast('正在查詢並加入…', 'info');
    lookupWord(w.slice(0, 200))
      .then((r) => {
        const n = addEntries([r]);
        toast(n ? `已加入「${r.word}」` : '單字已存在', n ? 'success' : 'info');
      })
      .catch((e) => toast(e.message || '加入失敗', 'error'));
  }, []);

  // 先從雲端取回、與本機合併，再寫回雲端。合併後的資料會更新畫面。
  async function runSync() {
    if (syncing.current) return;
    syncing.current = true;
    setDrive((s) => ({ ...s, busy: true }));
    try {
      const { id, data } = await pullRemote();
      const remote = Array.isArray(data) ? data : [];
      const merged = mergeSync(entriesRef.current, remote, loadTombs());
      applyingRemote.current = true;
      setEntries(merged);
      await pushRemote(id, merged);
      syncedOnce.current = true;
      setDrive({
        signedIn: true,
        busy: false,
        last: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' }),
      });
    } catch (e) {
      const reauth = e.code === 'reauth';
      if (reauth) {
        syncedOnce.current = false;
        setDrive((s) => ({ ...s, signedIn: false, busy: false }));
      } else {
        setDrive((s) => ({ ...s, busy: false }));
      }
      toast(reauth ? '雲端登入已過期，請到設定重新連接' : '同步失敗，資料仍保存在這台裝置', 'error');
    } finally {
      syncing.current = false;
    }
  }

  async function disconnectDrive() {
    await signOut();
    syncedOnce.current = false;
    setDrive({ signedIn: false, busy: false, last: '' });
    toast('已中斷雲端同步，資料仍保留在這台裝置', 'info');
  }

  function toast(message, type = 'success', action = null) {
    const id = crypto.randomUUID();
    setToasts((v) => [...v, { id, message, type, action }]);
    setTimeout(() => setToasts((v) => v.filter((x) => x.id !== id)), action ? 6000 : 3000);
  }

  function addEntries(list) {
    const before = new Set(entries.map((x) => norm(x.word)));
    const clean = list.map(cleanEntry).filter(Boolean);
    const count = clean.filter((x) => !before.has(norm(x.word))).length;
    setEntries((old) => mergeEntries(clean, old));
    if (count > 0) setStreak(recordStudyDay());
    return count;
  }

  function remove(id) {
    const entry = entries.find((x) => x.id === id);
    addTomb(id);
    setEntries((v) => v.filter((x) => x.id !== id));
    if (selected?.id === id) setSelected(null);
    toast(
      '單字已刪除',
      'info',
      entry
        ? {
            label: '復原',
            onClick: () => {
              removeTomb(id);
              setEntries((v) => mergeEntries([entry], v));
              toast('已復原單字');
            },
          }
        : null,
    );
  }

  function favorite(id) {
    setEntries((v) => v.map((x) => (x.id === id ? { ...x, favorite: !x.favorite, updatedAt: new Date().toISOString() } : x)));
    setSelected((s) => (s?.id === id ? { ...s, favorite: !s.favorite } : s));
  }

  function grade(id, g) {
    setEntries((v) => v.map((x) => (x.id === id ? gradeEntry(x, g) : x)));
    setStreak(recordStudyDay());
  }

  async function importData(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed)) throw new Error();
      const before = entries.length;
      setEntries((v) => mergeEntries(parsed, v));
      toast(`匯入完成，讀取 ${parsed.length} 筆單字${before ? '並與現有單字合併' : ''}`);
    } catch {
      toast('備份檔格式不正確', 'error');
    }
  }

  function clear() {
    if (confirm('確定要清除全部單字嗎？書籍、心得與閱讀紀錄不會被刪除。此動作無法復原。')) {
      entries.forEach((e) => addTomb(e.id));
      setEntries([]);
      setSelected(null);
      toast('全部單字已清除', 'info');
    }
  }

  const due = dueEntries(entries).length;
  const stats = useMemo(
    () => ({
      total: entries.length,
      due,
      mastered: entries.filter((x) => x.box >= 3).length,
      streak,
    }),
    [entries, due, streak],
  );

  let content;
  if (page === 'home') content = <HomePage stats={stats} setPage={setPage} />;
  else if (page === 'search') content = <SearchPage addEntries={addEntries} toast={toast} />;
  else if (page === 'scan') content = <ScanPage addEntries={addEntries} toast={toast} />;
  else if (page === 'library') content = <LibraryPage entries={entries} onOpen={setSelected} onDelete={remove} onFavorite={favorite} />;
  else if (page === 'review') content = <ReviewPage entries={entries} onGrade={grade} toast={toast} addEntries={addEntries} />;
  else if (page === 'books') content = <ReadingApp addEntries={addEntries} toast={toast} />;
  else {
    content = (
      <SettingsPage
        entries={entries}
        onImport={importData}
        onClear={clear}
        toast={toast}
        drive={drive}
        onSyncNow={runSync}
        onSignIn={signIn}
        onSignOut={disconnectDrive}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <BookOpen />
          <div>
            <strong>ZenVocab</strong>
            <span>英文學習與閱讀</span>
          </div>
        </div>
      </header>
      <main>
        <Suspense
          fallback={
            <div className="page page-loading">
              <Loader2 className="spin" />
              <span>載入中…</span>
            </div>
          }
        >
          {content}
        </Suspense>
      </main>
      <Nav page={page} setPage={setPage} due={due} />
      <Toast items={toasts} />
      <WordDetail
        item={selected && entries.find((x) => x.id === selected.id)}
        onClose={() => setSelected(null)}
        onFavorite={favorite}
      />
    </div>
  );
}
