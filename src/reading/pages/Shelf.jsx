import React, { useEffect, useRef, useState } from 'react';
// parse.js（PDF/EPUB）與 convert.js（OpenCC）體積大，匯入/辨識時才動態載入。
import { loadBooks, saveBooks, saveText, loadStats, saveCover, loadCover, deleteBookData, saveChapters, saveOriginalFile } from '../lib/store.js';
import { statusOf, formatDuration, isFinishedPercent } from '../lib/progress.js';
import { compressImage } from '../../utils/image.js';
import { readBookCover, readToc } from '../../services/api.js';
import { lookupBook } from '../lib/bookinfo.js';
import BookAnalysis from './BookAnalysis.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { BookOpen, Library, CheckCircle2 } from 'lucide-react';

const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
// 沒有封面的書：依書名取色，做成漸層封面
const coverBg = (title) => `linear-gradient(160deg, hsl(${hue(title)} 42% 48%), hsl(${hue(title)} 40% 30%))`;

export default function Shelf({ books, onOpen, onChanged, onWriteNote, onPages, toast }) {
  const inputRef = useRef(null);
  const coverRef = useRef(null);
  const tocRef = useRef(null);
  const [phys, setPhys] = useState(null); // 實體書登錄表單：{ cover, title, author, isbn, description, toc, busy }
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [totals, setTotals] = useState({});
  const [covers, setCovers] = useState({});
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [view, setView] = useState('reading'); // 'reading' | 'finished'
  const [opened, setOpened] = useState(null); // 已讀完書櫃中打開的書
  const [analyzing, setAnalyzing] = useState(null); // 書籍解析
  const [addMenu, setAddMenu] = useState(false); // 「新增書籍」選單
  const [moreFor, setMoreFor] = useState(null); // 卡片「更多」選單開啟的書 id

  // 載入封面（Blob → object URL），換書或卸載時釋放
  useEffect(() => {
    let cancelled = false;
    const urls = [];
    (async () => {
      const next = {};
      for (const b of books) {
        if (!b.hasCover) continue;
        const blob = await loadCover(b.id);
        if (blob) {
          const url = URL.createObjectURL(blob);
          urls.push(url);
          next[b.id] = url;
        }
      }
      if (!cancelled) setCovers(next);
    })();
    return () => {
      cancelled = true;
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [books]);

  useEffect(() => {
    loadStats().then((stats) => {
      const t = {};
      for (const day of Object.values(stats)) {
        for (const [id, sec] of Object.entries(day)) t[id] = (t[id] || 0) + sec;
      }
      setTotals(t);
    });
  }, [books]);

  async function handleFiles(e) {
    const files = [...(e.target.files || [])];
    e.target.value = '';
    if (!files.length) return;
    setError('');
    const [{ parseBook }, { toTraditional }] = await Promise.all([
      import('../lib/parse.js'),
      import('../lib/convert.js'),
    ]);
    const current = await loadBooks();
    for (const file of files) {
      try {
        setBusy(`匯入中：${file.name}`);
        const parsed = await parseBook(file);
        const paragraphs = parsed.paragraphs.map(toTraditional);
        const id = crypto.randomUUID();
        const meta = {
          id,
          title: toTraditional(parsed.title),
          author: parsed.author ? toTraditional(parsed.author) : '',
          index: 0,
          percent: 0,
          chars: paragraphs.reduce((n, p) => n + p.length, 0),
          paragraphCount: paragraphs.length,
          addedAt: Date.now(),
          hasCover: !!parsed.cover,
          lastRead: null,
          fileName: file.name,
          fileType: file.type || '',
          fileSize: file.size,
        };
        await saveText(id, paragraphs);
        await saveOriginalFile(id, file); // 保存原檔，雲端同步會一起上傳
        if (parsed.cover) await saveCover(id, parsed.cover);
        if (parsed.toc?.length) await saveChapters(id, parsed.toc);
        current.push(meta);
        await saveBooks(current);
      } catch (err) {
        setError(`${file.name}：${err.message}`);
      }
    }
    setBusy('');
    onChanged();
  }

  // ---- 實體書登錄 ----
  function startPhysical() {
    setPhys({ cover: null, title: '', author: '', isbn: '', description: '', toc: '', busy: '' });
    setTimeout(() => coverRef.current?.click(), 0);
  }

  async function onCoverPicked(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPhys((p) => ({ ...(p || {}), busy: '辨識封面中…' }));
    try {
      const img = await compressImage(f);
      const r = await readBookCover(img.data, img.mimeType);
      const info = await fetchBookInfo({ isbn: r.isbn, title: r.title, author: r.author });
      setPhys((p) => ({
        ...(p || {}),
        cover: img,
        title: info?.title || r.title || p?.title || '',
        author: info?.author || r.author || p?.author || '',
        isbn: r.isbn || p?.isbn || '',
        description: info?.description || p?.description || '',
        busy: '',
      }));
    } catch (err) {
      setPhys((p) => ({ ...(p || {}), busy: '' }));
      toast?.(err.message, 'error');
    }
  }

  async function fetchBookInfo(query) {
    try {
      const [{ toTraditional }, info] = await Promise.all([import('../lib/convert.js'), lookupBook(query)]);
      if (!info) return null;
      return { title: toTraditional(info.title), author: toTraditional(info.author), description: toTraditional(info.description) };
    } catch {
      return null;
    }
  }

  async function onTocPicked(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setPhys((p) => ({ ...(p || {}), busy: '讀取目錄中…' }));
    try {
      const img = await compressImage(f);
      const r = await readToc(img.data, img.mimeType);
      const { toTraditional } = await import('../lib/convert.js');
      setPhys((p) => ({ ...(p || {}), toc: toTraditional((r.text || '').trim()), busy: '' }));
    } catch (err) {
      setPhys((p) => ({ ...(p || {}), busy: '' }));
      toast?.(err.message, 'error');
    }
  }

  async function savePhysical() {
    if (!phys?.title.trim()) return toast?.('請填入書名', 'info');
    const current = await loadBooks();
    const id = crypto.randomUUID();
    if (phys.cover) {
      const blob = await (await fetch(phys.cover.preview)).blob();
      await saveCover(id, blob);
    }
    await saveText(id, []);
    current.push({
      id,
      title: phys.title.trim(),
      author: phys.author.trim(),
      isbn: phys.isbn.trim(),
      description: phys.description,
      toc: phys.toc,
      physical: true,
      index: 0,
      percent: 0,
      chars: 0,
      paragraphCount: 0,
      addedAt: Date.now(),
      hasCover: !!phys.cover,
      lastRead: null,
    });
    await saveBooks(current);
    setPhys(null);
    toast?.('已登錄實體書');
    onChanged();
  }

  async function removeBook(book) {
    if (!confirm(`確定要刪除《${book.title}》嗎？`)) return;
    const current = (await loadBooks()).filter((b) => b.id !== book.id);
    await saveBooks(current);
    await deleteBookData(book.id);
    onChanged();
  }

  function toggleSelect(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function exitSelecting() {
    setSelecting(false);
    setSelected(new Set());
  }

  const allSelected = books.length > 0 && selected.size === books.length;

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(books.map((b) => b.id)));
  }

  async function deleteSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!confirm(`確定要刪除所選的 ${ids.length} 本書嗎？此動作無法復原。`)) return;
    const remaining = (await loadBooks()).filter((b) => !selected.has(b.id));
    await saveBooks(remaining);
    for (const id of ids) await deleteBookData(id);
    exitSelecting();
    onChanged();
  }

  // 讀完：電子書進度 100%，實體書可手動標記
  const isFinished = (b) => (b.physical ? !!b.finished : isFinishedPercent(b.percent));
  // 閱讀中依最後閱讀時間排序（最近看的在最前面）
  const sortedBooks = [...books].sort((a, b) => (b.lastRead || 0) - (a.lastRead || 0) || (b.addedAt || 0) - (a.addedAt || 0));
  const reading = sortedBooks.filter((b) => !isFinished(b));
  const finished = sortedBooks.filter(isFinished);
  const rows = (list, n) => {
    const out = [];
    for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
    return out;
  };

  async function toggleFinished(book) {
    const current = await loadBooks();
    await saveBooks(current.map((b) => (b.id === book.id ? { ...b, finished: !b.finished } : b)));
    setOpened(null);
    onChanged();
  }

  function renderCard(book) {
    const status = statusOf(book.percent);
    const isSelected = selected.has(book.id);
    return (
      <article
        key={book.id}
        className={`book-card${selecting && isSelected ? ' is-selected' : ''}`}
        onClick={selecting ? () => toggleSelect(book.id) : undefined}
      >
        <button
          className={covers[book.id] ? 'cover has-img' : 'cover cover-fallback'}
          style={covers[book.id] ? undefined : { background: coverBg(book.title) }}
          onClick={selecting ? undefined : () => (book.physical ? onPages?.(book) : onOpen(book.id))}
        >
          {covers[book.id] ? (
            <img src={covers[book.id]} alt="" />
          ) : (
            <>
              <span className="cover-title">{book.title}</span>
              <span className="cover-rule" />
              {book.author && <span className="cover-author">{book.author}</span>}
            </>
          )}
          {selecting && <span className={`check${isSelected ? ' on' : ''}`}>{isSelected ? '✓' : ''}</span>}
        </button>
        <div className="book-info">
          <h2 title={book.title}>{book.title}</h2>
          {book.physical ? (
            <p className="meta">實體書</p>
          ) : (
            <>
              <p className="meta">
                {status} · {book.percent}%
              </p>
              <div className="bar">
                <div style={{ width: `${book.percent}%` }} />
              </div>
              <p className="meta">閱讀 {formatDuration(totals[book.id] || 0)}</p>
            </>
          )}
          {!selecting && (
            <div className="card-actions">
              {book.physical ? (
                <button className="primary" onClick={() => onPages?.(book)}>拍內頁</button>
              ) : (
                <button className="primary" onClick={() => onOpen(book.id)}>{book.percent > 0 ? '繼續閱讀' : '開始閱讀'}</button>
              )}
              <div className="more-wrap">
                <button
                  aria-haspopup="menu"
                  aria-expanded={moreFor === book.id}
                  onClick={() => setMoreFor(moreFor === book.id ? null : book.id)}
                >
                  更多
                </button>
                {moreFor === book.id && (
                  <div className="more-menu" role="menu">
                    <button role="menuitem" onClick={() => { setMoreFor(null); onWriteNote(book); }}>寫心得</button>
                    <button role="menuitem" onClick={() => { setMoreFor(null); setAnalyzing(book); }}>書籍解析</button>
                    {book.physical && (
                      <button role="menuitem" onClick={() => { setMoreFor(null); toggleFinished(book); }}>標記已讀完</button>
                    )}
                    <button role="menuitem" className="danger-text" onClick={() => { setMoreFor(null); removeBook(book); }}>刪除</button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </article>
    );
  }

  return (
    <section className="page">
      <header className="page-header">
        <h1>書櫃</h1>
        <div className="header-actions">
          {selecting ? (
            <>
              <button onClick={toggleAll}>{allSelected ? '取消全選' : '全選'}</button>
              <button className="danger" onClick={deleteSelected} disabled={selected.size === 0}>
                刪除（{selected.size}）
              </button>
              <button onClick={exitSelecting}>完成</button>
            </>
          ) : (
            <>
              <button onClick={() => setSelecting(true)} disabled={books.length === 0}>
                選取
              </button>
              <div className="more-wrap">
                <button
                  className="primary"
                  aria-haspopup="menu"
                  aria-expanded={addMenu}
                  onClick={() => setAddMenu(!addMenu)}
                  disabled={!!busy}
                >
                  新增書籍
                </button>
                {addMenu && (
                  <div className="more-menu" role="menu">
                    <button role="menuitem" onClick={() => { setAddMenu(false); inputRef.current?.click(); }}>
                      匯入電子書（TXT／EPUB／PDF）
                    </button>
                    <button
                      role="menuitem"
                      onClick={() => { setAddMenu(false); startPhysical(); }}
                      disabled={!!phys}
                    >
                      登錄實體書（拍封面）
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".txt,.epub,.pdf"
          multiple
          hidden
          onChange={handleFiles}
        />
      </header>

      {busy && <p className="notice">{busy}</p>}
      {error && <p className="notice error">{error}</p>}

      <input ref={coverRef} type="file" accept="image/*" capture="environment" hidden onChange={onCoverPicked} />
      <input ref={tocRef} type="file" accept="image/*" capture="environment" hidden onChange={onTocPicked} />

      {phys && (
        <section className="phys-form">
          <h2>登錄實體書</h2>
          {phys.cover ? <img className="phys-preview" src={phys.cover.preview} alt="封面" /> : <p className="meta">先拍封面，AI 會幫你填入書名與作者。</p>}
          <div className="note-actions">
            <button onClick={() => coverRef.current?.click()} disabled={!!phys.busy}>拍封面</button>
            <button onClick={() => tocRef.current?.click()} disabled={!!phys.busy}>拍目錄（選填）</button>
          </div>
          {phys.busy && <p className="notice">{phys.busy}</p>}
          <label className="field">書名
            <input value={phys.title} onChange={(e) => setPhys({ ...phys, title: e.target.value })} />
          </label>
          <label className="field">作者
            <input value={phys.author} onChange={(e) => setPhys({ ...phys, author: e.target.value })} />
          </label>
          <label className="field">ISBN（選填）
            <input value={phys.isbn} onChange={(e) => setPhys({ ...phys, isbn: e.target.value })} />
          </label>
          {phys.toc && <p className="meta">目錄：{phys.toc.split('\n').slice(0, 6).join('、')}{phys.toc.split('\n').length > 6 ? '…' : ''}</p>}
          <div className="note-actions">
            <button className="ghost" onClick={() => setPhys(null)}>取消</button>
            <button className="primary" onClick={savePhysical} disabled={!!phys.busy || !phys.title.trim()}>儲存</button>
          </div>
        </section>
      )}

      {books.length === 0 && !busy && (
        <EmptyState
          icon={Library}
          title="書櫃還是空的"
          desc="匯入 TXT、EPUB 或 PDF，或登錄實體書的封面，就能開始。"
          action="匯入電子書"
          onAction={() => inputRef.current?.click()}
        />
      )}

      {!selecting && (
        <div className="rd-seg shelf-seg">
          <button className={view === 'reading' ? 'active' : ''} onClick={() => setView('reading')}>
            閱讀中（{reading.length}）
          </button>
          <button className={view === 'finished' ? 'active' : ''} onClick={() => setView('finished')}>
            已讀完（{finished.length}）
          </button>
        </div>
      )}

      {view === 'reading' || selecting ? (
        <div className="shelf-grid">{(selecting ? sortedBooks : reading).map(renderCard)}</div>
      ) : (
        <div className="bookcase">
          {finished.length === 0 && (
            <EmptyState
              icon={CheckCircle2}
              title="還沒有讀完的書"
              desc="電子書讀到最後一段會自動歸到這裡，實體書可以在閱讀中的卡片上標記。"
            />
          )}
          {rows(finished, 5).map((row, r) => (
            <div key={r} className="bookcase-row">
              <div className="bookcase-spines">
                {row.map((book) => (
                  <button
                    key={book.id}
                    className="spine"
                    style={{ background: `hsl(${hue(book.title)} 38% 34%)` }}
                    onClick={() => setOpened(book)}
                    title={book.title}
                  >
                    <span>{book.title}</span>
                  </button>
                ))}
              </div>
              <div className="bookcase-plank" />
            </div>
          ))}
        </div>
      )}

      {opened && (
        <OpenBook
          book={opened}
          coverUrl={covers[opened.id]}
          onClose={() => setOpened(null)}
          onRead={(id) => {
            setOpened(null);
            onOpen(id);
          }}
          onWriteNote={(b) => {
            setOpened(null);
            onWriteNote(b);
          }}
          onToggleFinished={toggleFinished}
          onAnalyze={(b) => setAnalyzing(b)}
        />
      )}

      {analyzing && <BookAnalysis book={analyzing} toast={toast} onClose={() => setAnalyzing(null)} />}
    </section>
  );
}

// 已讀完的書：點書脊後，封面像翻開書一樣打開，露出書頁資訊
function OpenBook({ book, coverUrl, onClose, onRead, onWriteNote, onToggleFinished, onAnalyze }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setOpen(true), 40);
    return () => clearTimeout(t);
  }, []);
  return (
    <div className="ob-backdrop" onClick={onClose}>
      <div className="ob-stage" onClick={(e) => e.stopPropagation()}>
        <div className={`ob-book${open ? ' is-open' : ''}`}>
          <div className="ob-page">
            <h2>{book.title}</h2>
            {book.author && <p className="meta">{book.author}</p>}
            <p className="meta">{book.physical ? '實體書' : '電子書'} · 已讀完</p>
            <div className="ob-actions">
              {!book.physical && (
                <button className="primary" onClick={() => onRead(book.id)}>
                  再看一次
                </button>
              )}
              <button onClick={() => onWriteNote(book)}>寫心得</button>
              <button onClick={() => onAnalyze(book)}>書籍解析</button>
              {book.physical && <button onClick={() => onToggleFinished(book)}>改為未讀完</button>}
            </div>
            <button className="ghost" onClick={onClose}>
              關閉
            </button>
          </div>
          <div className="ob-cover" style={coverUrl ? undefined : { background: coverBg(book.title) }}>
            {coverUrl ? <img src={coverUrl} alt="" /> : <span className="cover-title">{book.title}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

