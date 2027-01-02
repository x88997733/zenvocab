import React, { useCallback, useEffect, useState } from 'react';
import { loadBooks } from './lib/store.js';
import { syncBooks, scheduleBookSync, onBookSyncStatus } from './lib/cloudSync.js';
import Shelf from './pages/Shelf.jsx';
import Reader from './pages/Reader.jsx';
import Stats from './pages/Stats.jsx';
import Notes from './pages/Notes.jsx';
import NoteFlow from './pages/NoteFlow.jsx';
import PhysicalPages from './pages/PhysicalPages.jsx';
import './reading.css';

export default function ReadingApp({ addEntries, toast }) {
  const [tab, setTab] = useState('shelf');
  const [books, setBooks] = useState([]);
  const [openId, setOpenId] = useState(null);
  const [noteTarget, setNoteTarget] = useState(null); // { book, existing? }
  const [pagesBook, setPagesBook] = useState(null); // 實體書內頁
  const [syncStatus, setSyncStatus] = useState(''); // 書櫃雲端同步狀態

  const refresh = useCallback(async () => {
    setBooks(await loadBooks());
  }, []);

  useEffect(() => {
    refresh();
    // 進書櫃先跟雲端同步一次（書單/進度/心得/統計/電子書檔案），完成後刷新畫面
    const off = onBookSyncStatus((st) => {
      if (st.state === 'syncing') setSyncStatus('書櫃同步中…');
      else if (st.state === 'done') setSyncStatus(`書櫃已同步 ${new Date(st.at).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })}`);
      else if (st.state === 'signed-out' || st.state === 'reauth') setSyncStatus('書櫃尚未連接雲端（設定裡連接 Google 雲端硬碟後自動同步）');
      else setSyncStatus('書櫃同步失敗，資料仍保存在這台裝置');
    });
    syncBooks().then((r) => { if (r.ok) refresh(); });
    return off;
  }, [refresh]);

  // 本機有變更（匯入、刪除、進度、心得）後，延遲幾秒自動同步
  const refreshAndSync = useCallback(async () => {
    await refresh();
    scheduleBookSync();
  }, [refresh]);

  const openBook = books.find((b) => b.id === openId);

  if (noteTarget) {
    return (
      <div className="rd-root">
        <NoteFlow
          book={noteTarget.book}
          existing={noteTarget.existing}
          toast={toast}
          onDone={() => {
            setNoteTarget(null);
            refreshAndSync();
          }}
        />
      </div>
    );
  }

  if (openBook && !openBook.physical) {
    return (
      <div className="rd-root">
        <Reader
          book={openBook}
          addEntries={addEntries}
          toast={toast}
          onBack={() => {
            setOpenId(null);
            refreshAndSync();
          }}
          onProgress={refresh}
        />
      </div>
    );
  }

  return (
    <div className="rd-root">
      {syncStatus && <p className="rd-sync-status" style={{ margin: '0 0 8px', fontSize: 13, opacity: 0.75 }}>{syncStatus}</p>}
      <div className="rd-seg">
        <button className={tab === 'shelf' ? 'active' : ''} onClick={() => setTab('shelf')}>
          書櫃
        </button>
        <button className={tab === 'notes' ? 'active' : ''} onClick={() => setTab('notes')}>
          讀書心得
        </button>
        <button className={tab === 'stats' ? 'active' : ''} onClick={() => setTab('stats')}>
          閱讀統計
        </button>
      </div>
      {pagesBook && (
        <PhysicalPages
          book={pagesBook}
          addEntries={addEntries}
          toast={toast}
          onClose={() => setPagesBook(null)}
        />
      )}
      {tab === 'shelf' && (
        <Shelf
          books={books}
          onOpen={setOpenId}
          onChanged={refreshAndSync}
          onWriteNote={(book) => setNoteTarget({ book })}
          onPages={setPagesBook}
          onShowStats={() => setTab('stats')}
          toast={toast}
        />
      )}
      {tab === 'notes' && (
        <Notes
          onWrite={(b) => setNoteTarget({ book: b })}
          onEdit={(n) =>
            setNoteTarget({ book: { id: n.bookId, title: n.bookTitle, author: n.bookAuthor }, existing: n })
          }
        />
      )}
      {tab === 'stats' && <Stats books={books} />}
    </div>
  );
}
