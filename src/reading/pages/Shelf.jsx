import React, { useEffect, useRef, useState } from 'react';
// parse.js（PDF/EPUB）與 convert.js（OpenCC）體積大，匯入/辨識時才動態載入。
import {
  loadBooks, saveBooks, saveText, loadStats, saveCover, loadCover, deleteBookData,
  saveChapters, saveOriginalFile, loadSessions, saveSessions,
  loadActiveTimer, saveActiveTimer, clearActiveTimer, todayKey,
} from '../lib/store.js';
import { formatDuration } from '../lib/progress.js';
import {
  STATUS, statusLabel, CATEGORIES, statusOfBook, finishedInYear, finishedYears,
  finishedUndated, finishedDateOf, combineStats, sessionsOfBook, parseTags,
  spineStyle, TIMER_CONFIRM_SECONDS,
} from '../lib/bookshelf.js';
import { compressImage } from '../../utils/image.js';
import { readBookCover, readToc } from '../../services/api.js';
import { lookupBook } from '../lib/bookinfo.js';
import BookAnalysis from './BookAnalysis.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { Library } from 'lucide-react';

const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
// 沒有封面的書：依書名取色，做成漸層封面
const coverBg = (title) => `linear-gradient(160deg, hsl(${hue(title)} 42% 48%), hsl(${hue(title)} 40% 30%))`;
const fmtClock = (sec) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`
    : `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
};

export default function Shelf({ books, onOpen, onChanged, onWriteNote, onPages, onShowStats, toast }) {
  const inputRef = useRef(null);
  const coverRef = useRef(null);
  const tocRef = useRef(null);
  const [phys, setPhys] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [covers, setCovers] = useState({});
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [filter, setFilter] = useState('all'); // all | want | reading | finished
  const [layout, setLayout] = useState(() => localStorage.getItem('zv-shelf-layout') || 'spine');
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [detailId, setDetailId] = useState(null);
  const [analyzing, setAnalyzing] = useState(null);
  const [addMenu, setAddMenu] = useState(false);
  const [stats, setStats] = useState({});
  const [sessions, setSessions] = useState([]);
  const [timer, setTimer] = useState(null); // { bookId, startedAt }
  const [now, setNow] = useState(Date.now());
  const [sessionForm, setSessionForm] = useState(null); // { book, existing?, longTimer? }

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
    loadStats().then(setStats);
    loadSessions().then(setSessions);
    loadActiveTimer().then(setTimer);
  }, [books]);

  useEffect(() => {
    if (!timer) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [timer]);

  const combined = combineStats(stats, sessions);
  const totals = {};
  for (const day of Object.values(combined)) {
    for (const [id, sec] of Object.entries(day)) totals[id] = (totals[id] || 0) + sec;
  }
  const today = combined[todayKey()] || {};
  const todaySecs = Object.values(today).reduce((a, b) => a + b, 0);
  const todayBookIds = Object.keys(today).filter((id) => today[id] > 0);

  const sortedBooks = [...books].sort(
    (a, b) => (b.lastRead || 0) - (a.lastRead || 0) || (b.addedAt || 0) - (a.addedAt || 0),
  );
  const counts = { all: books.length, want: 0, reading: 0, finished: 0 };
  for (const b of books) counts[statusOfBook(b)] += 1;
  const shown = selecting ? sortedBooks : sortedBooks.filter((b) => filter === 'all' || statusOfBook(b) === filter);
  const yearFinished = finishedInYear(books, year);
  const undated = finishedUndated(books);
  const detailBook = books.find((b) => b.id === detailId) || null;
  const timerBook = timer ? books.find((b) => b.id === timer.bookId) : null;
  const timerSecs = timer ? (now - timer.startedAt) / 1000 : 0;
  const timerLong = timerSecs > TIMER_CONFIRM_SECONDS;

  async function updateBook(id, patch) {
    const current = await loadBooks();
    await saveBooks(current.map((b) => (b.id === id ? { ...b, ...patch } : b)));
    onChanged();
  }

  // 改狀態：標讀過自動記今天為讀完日期（已有日期就保留，可在詳情修改）
  function statusPatch(book, status) {
    return {
      status,
      finished: status === 'finished',
      finishedAt: status === 'finished' ? finishedDateOf(book) || todayKey() : null,
    };
  }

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
          status: 'want',
        };
        await saveText(id, paragraphs);
        await saveOriginalFile(id, file);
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
    setPhys({ cover: null, title: '', author: '', isbn: '', description: '', toc: '', pageCount: '', category: '', busy: '' });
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
        pageCount: info?.pageCount || p?.pageCount || '',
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
      return {
        title: toTraditional(info.title),
        author: toTraditional(info.author),
        description: toTraditional(info.description),
        pageCount: info.pageCount || '',
      };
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
      status: 'reading',
      pageCount: Number(phys.pageCount) || null,
      category: phys.category || '',
    });
    await saveBooks(current);
    setPhys(null);
    toast?.('已登錄實體書，點書背就能開始計時');
    onChanged();
  }

  async function tombstoneSessions(ids) {
    const all = await loadSessions();
    const next = all.map((s) => (ids.has(s.id) || ids.has(s.bookId) ? { ...s, deleted: true, updatedAt: Date.now() } : s));
    await saveSessions(next);
    setSessions(next);
  }

  async function removeBook(book) {
    if (!confirm(`確定要刪除《${book.title}》嗎？`)) return;
    const current = (await loadBooks()).filter((b) => b.id !== book.id);
    await saveBooks(current);
    await deleteBookData(book.id);
    await tombstoneSessions(new Set([book.id]));
    if (timer?.bookId === book.id) { await clearActiveTimer(); setTimer(null); }
    setDetailId(null);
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

  async function deleteSelected() {
    const ids = [...selected];
    if (ids.length === 0) return;
    if (!confirm(`確定要刪除所選的 ${ids.length} 本書嗎？此動作無法復原。`)) return;
    const remaining = (await loadBooks()).filter((b) => !selected.has(b.id));
    await saveBooks(remaining);
    for (const id of ids) await deleteBookData(id);
    await tombstoneSessions(new Set(ids));
    if (timer && selected.has(timer.bookId)) { await clearActiveTimer(); setTimer(null); }
    exitSelecting();
    onChanged();
  }

  // ---- 實體書計時 ----
  async function startTimer(book) {
    if (timer && timer.bookId !== book.id) {
      const other = books.find((b) => b.id === timer.bookId);
      if (!confirm(`《${other?.title || '另一本書'}》還在計時中，要先結束它、改計這本嗎？（結束的那筆會照實際時間記錄）`)) return;
      await stopTimer(true);
    }
    const t = { bookId: book.id, startedAt: Date.now() };
    await saveActiveTimer(t);
    setTimer(t);
    setNow(Date.now());
    if (statusOfBook(book) === 'want') await updateBook(book.id, { status: 'reading' });
    toast?.(`開始計時《${book.title}》，讀完按「結束並記錄」`);
  }

  async function recordSession(book, { date, seconds, startPage, endPage, note, source }) {
    const all = await loadSessions();
    const entry = {
      id: crypto.randomUUID(),
      bookId: book.id,
      date,
      seconds: Math.round(seconds),
      startPage: startPage || null,
      endPage: endPage || null,
      note: note || '',
      source,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    const next = [...all, entry];
    await saveSessions(next);
    setSessions(next);
    await updateBook(book.id, { lastRead: Date.now() });
    return entry;
  }

  async function stopTimer(silent = false) {
    if (!timer) return;
    const book = books.find((b) => b.id === timer.bookId);
    const secs = (Date.now() - timer.startedAt) / 1000;
    if (!book) {
      await clearActiveTimer();
      setTimer(null);
      return;
    }
    if (secs > TIMER_CONFIRM_SECONDS && !silent) {
      // 忘記按結束：不直接灌入超長時間，請使用者填實際分鐘數
      setSessionForm({ book, longTimer: true });
      return;
    }
    await clearActiveTimer();
    setTimer(null);
    if (secs < 20) {
      toast?.('計時太短（不到 20 秒），沒有記錄', 'info');
      return;
    }
    await recordSession(book, {
      date: todayKey(new Date(timer.startedAt)),
      seconds: Math.min(secs, TIMER_CONFIRM_SECONDS),
      source: 'timer',
    });
    toast?.(`已記錄《${book.title}》${formatDuration(secs)}`);
  }

  async function discardTimer() {
    if (!confirm('放棄這次計時，不記錄時間？')) return;
    await clearActiveTimer();
    setTimer(null);
  }

  async function saveSessionForm(values) {
    const { book, existing, longTimer } = sessionForm;
    if (existing) {
      const all = await loadSessions();
      const next = all.map((s) => (s.id === existing.id ? { ...s, ...values, updatedAt: Date.now() } : s));
      await saveSessions(next);
      setSessions(next);
      toast?.('已更新閱讀紀錄');
      onChanged();
    } else {
      await recordSession(book, { ...values, source: longTimer ? 'timer' : 'manual' });
      toast?.(`已記錄《${book.title}》${formatDuration(values.seconds)}`);
    }
    if (longTimer) {
      await clearActiveTimer();
      setTimer(null);
    }
    setSessionForm(null);
  }

  async function deleteSession(session) {
    if (!confirm(`刪除 ${session.date} 的 ${formatDuration(session.seconds)} 紀錄？`)) return;
    const all = await loadSessions();
    const next = all.map((s) => (s.id === session.id ? { ...s, deleted: true, updatedAt: Date.now() } : s));
    await saveSessions(next);
    setSessions(next);
    onChanged();
  }

  function changeLayout(next) {
    setLayout(next);
    localStorage.setItem('zv-shelf-layout', next);
  }

  function renderSpine(book) {
    const st = spineStyle(book);
    const status = statusOfBook(book);
    return (
      <div key={book.id} className="spine-slot">
      <button
        className={`spine2${selecting && selected.has(book.id) ? ' is-selected' : ''}`}
        style={{ width: st.width, height: st.height, background: st.background }}
        onClick={() => (selecting ? toggleSelect(book.id) : setDetailId(book.id))}
        title={`${book.title}${book.author ? ` · ${book.author}` : ''}（${statusLabel(status)}）`}
        aria-label={`${book.title}，${statusLabel(status)}`}
      >
        <span className="spine2-title">{book.title}</span>
        {book.author && <span className="spine2-author">{book.author}</span>}
        <span className={`spine2-dot dot-${status}`} />
        {selecting && selected.has(book.id) && <span className="spine2-check">✓</span>}
      </button>
      </div>
    );
  }

  function renderCoverCard(book) {
    const status = statusOfBook(book);
    const isTiming = timer?.bookId === book.id;
    return (
      <article key={book.id} className={`cover-card${selecting && selected.has(book.id) ? ' is-selected' : ''}`}>
        <button
          className="cover-card-img"
          style={covers[book.id] ? undefined : { background: coverBg(book.title) }}
          onClick={() => (selecting ? toggleSelect(book.id) : setDetailId(book.id))}
          aria-label={book.title}
        >
          {covers[book.id] ? (
            <img src={covers[book.id]} alt="" />
          ) : (
            <span className="cover-fallback-text">
              <span className="cover-title">{book.title}</span>
              <span className="cover-rule" />
              {book.author && <span className="cover-author">{book.author}</span>}
            </span>
          )}
          {selecting && selected.has(book.id) && <span className="check on">✓</span>}
        </button>
        <div className="glass-plank" />
        <div className="cover-card-info">
          <h3 title={book.title}>{book.title}</h3>
          <p>
            <span className={`status-dot dot-${status}`} />
            {statusLabel(status)}
            {book.author ? ` · ${book.author}` : ''}
            {book.physical ? ' · 實體書' : ` · ${book.percent || 0}%`}
          </p>
          {!selecting && (
            book.physical ? (
              <button className="cover-card-action" onClick={() => (isTiming ? stopTimer() : startTimer(book))}>
                {isTiming ? `結束計時 ${fmtClock(timerSecs)}` : '開始計時'}
              </button>
            ) : (
              <button className="cover-card-action" onClick={() => onOpen(book.id)}>
                {(book.percent || 0) > 0 ? '繼續閱讀' : '開始閱讀'}
              </button>
            )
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
              <button onClick={() => setSelected(allSelected ? new Set() : new Set(books.map((b) => b.id)))}>
                {allSelected ? '取消全選' : '全選'}
              </button>
              <button className="danger" onClick={deleteSelected} disabled={selected.size === 0}>
                刪除（{selected.size}）
              </button>
              <button onClick={exitSelecting}>完成</button>
            </>
          ) : (
            <>
              <button onClick={() => setSelecting(true)} disabled={books.length === 0}>選取</button>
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
                    <button role="menuitem" onClick={() => { setAddMenu(false); startPhysical(); }} disabled={!!phys}>
                      登錄實體書（拍封面）
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
        <input ref={inputRef} type="file" accept=".txt,.epub,.pdf" multiple hidden onChange={handleFiles} />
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
          <label className="field">總頁數（選填，書背寬度會依頁數）
            <input type="number" inputMode="numeric" min="1" value={phys.pageCount}
              onChange={(e) => setPhys({ ...phys, pageCount: e.target.value })} />
          </label>
          <label className="field">類型（選填）
            <select value={phys.category} onChange={(e) => setPhys({ ...phys, category: e.target.value })}>
              <option value="">尚未分類</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          {phys.toc && <p className="meta">目錄：{phys.toc.split('\n').slice(0, 6).join('、')}{phys.toc.split('\n').length > 6 ? '…' : ''}</p>}
          <div className="note-actions">
            <button className="ghost" onClick={() => setPhys(null)}>取消</button>
            <button className="primary" onClick={savePhysical} disabled={!!phys.busy || !phys.title.trim()}>儲存</button>
          </div>
        </section>
      )}

      {books.length === 0 && !busy ? (
        <EmptyState
          icon={Library}
          title="書櫃還是空的"
          desc="匯入 TXT、EPUB 或 PDF，或登錄實體書的封面，就能開始。實體書登錄後點書背即可計時記錄閱讀時間。"
          action="匯入電子書"
          onAction={() => inputRef.current?.click()}
        />
      ) : (
        <div className="shelf-dark">
          <div className="shelf-hero">
            <div className="shelf-hero-year">
              <select
                className="shelf-year-select"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                aria-label="選擇年份"
              >
                {finishedYears(books).map((y) => (
                  <option key={y} value={y}>{y} READ</option>
                ))}
              </select>
            </div>
            <p className="shelf-hero-count">{yearFinished.length} 本書</p>
            {undated.length > 0 && (
              <p className="shelf-hero-sub">另有 {undated.length} 本已讀完、尚未紀錄讀完日期（點書背可補填）</p>
            )}
            <div className="shelf-hero-actions">
              <button className="shelf-pill" onClick={onShowStats}>閱讀分析 看看我都讀什麼</button>
            </div>
          </div>

          <div className="today-strip">
            {timer && timerBook ? (
              <>
                <span className="today-strip-main">
                  《{timerBook.title}》計時中 {fmtClock(timerSecs)}
                  {timerLong && '（超過 12 小時，可能忘記結束）'}
                </span>
                <button className="today-strip-btn primary" onClick={() => stopTimer()}>結束並記錄</button>
                <button className="today-strip-btn" onClick={discardTimer}>放棄</button>
              </>
            ) : (
              <span className="today-strip-main">
                今天已讀 {todaySecs > 0 ? formatDuration(todaySecs) : '0 分'}
                {todayBookIds.length > 0
                  ? ` · ${todayBookIds.map((id) => books.find((b) => b.id === id)?.title).filter(Boolean).join('、')}`
                  : ' · 讀實體書時點書背開始計時，今天就會有紀錄'}
              </span>
            )}
          </div>

          <div className="shelf-filters">
            <div className="shelf-chips" role="tablist" aria-label="書籍狀態">
              {[{ key: 'all', label: '全部' }, ...STATUS].map((s) => (
                <button
                  key={s.key}
                  role="tab"
                  aria-selected={filter === s.key}
                  className={filter === s.key && !selecting ? 'active' : ''}
                  onClick={() => setFilter(s.key)}
                >
                  {s.label} {counts[s.key]}
                </button>
              ))}
            </div>
            <div className="shelf-layout-toggle" aria-label="檢視方式">
              <button className={layout === 'spine' ? 'active' : ''} onClick={() => changeLayout('spine')}>書背</button>
              <button className={layout === 'cover' ? 'active' : ''} onClick={() => changeLayout('cover')}>封面</button>
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="shelf-empty">
              {filter === 'finished'
                ? '還沒有讀過的書。讀完後在書籍詳情標記「讀過」，會自動記下日期。'
                : filter === 'want'
                  ? '想讀清單是空的。匯入電子書或登錄實體書後，在詳情把狀態改成「想讀」。'
                  : '目前沒有在讀的書。'}
            </p>
          ) : layout === 'spine' ? (
            <div className="wood-case">
              <div className="wood-shelf">{shown.map(renderSpine)}</div>
            </div>
          ) : (
            <div className="cover-shelf">{shown.map(renderCoverCard)}</div>
          )}
        </div>
      )}

      {detailBook && (
        <BookDetail
          key={detailBook.id}
          book={detailBook}
          coverUrl={covers[detailBook.id]}
          totalSecs={totals[detailBook.id] || 0}
          bookSessions={sessionsOfBook(sessions, detailBook.id)}
          isTiming={timer?.bookId === detailBook.id}
          timerSecs={timerSecs}
          onClose={() => setDetailId(null)}
          onSave={(patch) => updateBook(detailBook.id, patch)}
          onStatus={(status) => updateBook(detailBook.id, statusPatch(detailBook, status))}
          onRead={() => { setDetailId(null); onOpen(detailBook.id); }}
          onPages={() => { setDetailId(null); onPages?.(detailBook); }}
          onWriteNote={() => { setDetailId(null); onWriteNote(detailBook); }}
          onAnalyze={() => setAnalyzing(detailBook)}
          onDelete={() => removeBook(detailBook)}
          onStartTimer={() => startTimer(detailBook)}
          onStopTimer={() => stopTimer()}
          onAddSession={() => setSessionForm({ book: detailBook })}
          onEditSession={(s) => setSessionForm({ book: detailBook, existing: s })}
          onDeleteSession={deleteSession}
        />
      )}

      {sessionForm && (
        <SessionForm
          book={sessionForm.book}
          existing={sessionForm.existing}
          longTimer={sessionForm.longTimer}
          onCancel={() => setSessionForm(null)}
          onSave={saveSessionForm}
        />
      )}

      {analyzing && <BookAnalysis book={analyzing} toast={toast} onClose={() => setAnalyzing(null)} />}
    </section>
  );
}

// 書籍詳情：狀態/讀完日期/類型/題材/頁數編輯＋實體書計時、補登與紀錄清單
function BookDetail({
  book, coverUrl, totalSecs, bookSessions, isTiming, timerSecs,
  onClose, onSave, onStatus, onRead, onPages, onWriteNote, onAnalyze, onDelete,
  onStartTimer, onStopTimer, onAddSession, onEditSession, onDeleteSession,
}) {
  const status = statusOfBook(book);
  const [finishedAt, setFinishedAt] = useState(finishedDateOf(book) || '');
  const [category, setCategory] = useState(book.category || '');
  const [tags, setTags] = useState((book.tags || []).join('、'));
  const [pageCount, setPageCount] = useState(book.pageCount || '');
  const dirty =
    finishedAt !== (finishedDateOf(book) || '') ||
    category !== (book.category || '') ||
    tags !== (book.tags || []).join('、') ||
    String(pageCount) !== String(book.pageCount || '');

  return (
    <div className="ob-backdrop" onClick={onClose}>
      <div className="detail-sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={book.title}>
        <div className="detail-head">
          <div className="detail-cover" style={coverUrl ? undefined : { background: coverBg(book.title) }}>
            {coverUrl ? <img src={coverUrl} alt="" /> : <span>{book.title}</span>}
          </div>
          <div className="detail-title">
            <h2>{book.title}</h2>
            {book.author && <p className="meta">{book.author}</p>}
            <p className="meta">
              {book.physical ? '實體書' : `電子書 · ${book.percent || 0}%`}
              {' · '}累計閱讀 {formatDuration(totalSecs)}
            </p>
            <div className="detail-status">
              {STATUS.map((s) => (
                <button key={s.key} className={status === s.key ? 'active' : ''} onClick={() => onStatus(s.key)}>
                  {s.label}
                </button>
              ))}
            </div>
          </div>
          <button className="ghost detail-close" onClick={onClose} aria-label="關閉">✕</button>
        </div>

        <div className="detail-actions">
          {book.physical ? (
            <>
              {isTiming ? (
                <button className="primary" onClick={onStopTimer}>結束計時 {fmtClock(timerSecs)}</button>
              ) : (
                <button className="primary" onClick={onStartTimer}>開始閱讀計時</button>
              )}
              <button onClick={onAddSession}>補登閱讀時間</button>
              <button onClick={onPages}>拍內頁</button>
            </>
          ) : (
            <>
              <button className="primary" onClick={onRead}>{(book.percent || 0) > 0 ? '繼續閱讀' : '開始閱讀'}</button>
              <button onClick={onAddSession}>補登閱讀時間</button>
            </>
          )}
          <button onClick={onWriteNote}>寫心得</button>
          <button onClick={onAnalyze}>書籍解析</button>
        </div>

        <div className="detail-form">
          <label className="field">讀完日期{status === 'finished' && !finishedAt ? '（尚未紀錄，補填後會計入月/年統計）' : ''}
            <input type="date" value={finishedAt} max={todayKey()}
              onChange={(e) => setFinishedAt(e.target.value)} />
          </label>
          <label className="field">類型（閱讀分析用）
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">尚未分類</option>
              {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              {category && !CATEGORIES.includes(category) && <option value={category}>{category}</option>}
            </select>
          </label>
          <label className="field">題材標籤（用、分隔，選填）
            <input value={tags} placeholder="例如：都市、溫情、成長" onChange={(e) => setTags(e.target.value)} />
          </label>
          <label className="field">總頁數（選填，書背寬度依頁數）
            <input type="number" inputMode="numeric" min="1" value={pageCount}
              onChange={(e) => setPageCount(e.target.value)} />
          </label>
          <div className="note-actions">
            <button className="ghost danger-text" onClick={onDelete}>刪除這本書</button>
            <button
              className="primary"
              disabled={!dirty}
              onClick={() => onSave({
                finishedAt: finishedAt || null,
                category,
                tags: parseTags(tags),
                pageCount: Number(pageCount) || null,
              })}
            >
              儲存
            </button>
          </div>
        </div>

        <h3 className="detail-sub">閱讀紀錄</h3>
        {bookSessions.length === 0 ? (
          <p className="meta">
            {book.physical
              ? '還沒有紀錄。開始閱讀前按「開始閱讀計時」，或讀完後用「補登閱讀時間」記分鐘數。'
              : '還沒有手動紀錄（電子書閱讀時間會自動統計）。'}
          </p>
        ) : (
          <ul className="session-list">
            {bookSessions.map((s) => (
              <li key={s.id}>
                <span>
                  {s.date} · {formatDuration(s.seconds)}
                  {s.startPage || s.endPage ? ` · 第 ${s.startPage || '?'}–${s.endPage || '?'} 頁` : ''}
                  {s.note ? ` · ${s.note}` : ''}
                  {s.source === 'timer' ? '（計時）' : '（補登）'}
                </span>
                <span className="session-actions">
                  <button onClick={() => onEditSession(s)}>修改</button>
                  <button className="danger-text" onClick={() => onDeleteSession(s)}>刪除</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// 補登/修改閱讀紀錄；longTimer 時是忘記按結束的確認（填實際分鐘數）
function SessionForm({ book, existing, longTimer, onCancel, onSave }) {
  const [date, setDate] = useState(existing?.date || todayKey());
  const [minutes, setMinutes] = useState(existing ? String(Math.round(existing.seconds / 60)) : '');
  const [startPage, setStartPage] = useState(existing?.startPage || '');
  const [endPage, setEndPage] = useState(existing?.endPage || '');
  const [note, setNote] = useState(existing?.note || '');
  const mins = Number(minutes);
  const valid = date && mins > 0 && mins <= 1440;

  return (
    <div className="ob-backdrop" onClick={onCancel}>
      <div className="detail-sheet session-sheet" onClick={(e) => e.stopPropagation()} role="dialog"
        aria-label={existing ? '修改閱讀紀錄' : '補登閱讀時間'}>
        <h2>{existing ? '修改閱讀紀錄' : longTimer ? '計時超過 12 小時' : '補登閱讀時間'}</h2>
        <p className="meta">
          《{book.title}》
          {longTimer && '：可能忘記按結束，請填實際閱讀分鐘數，不會把整段時間都算進去。'}
        </p>
        <div className="detail-form">
          <label className="field">日期
            <input type="date" value={date} max={todayKey()} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">閱讀分鐘數
            <input type="number" inputMode="numeric" min="1" max="1440" value={minutes}
              placeholder="例如 30" onChange={(e) => setMinutes(e.target.value)} />
          </label>
          <div className="field-row">
            <label className="field">起始頁（選填）
              <input type="number" inputMode="numeric" min="1" value={startPage}
                onChange={(e) => setStartPage(e.target.value)} />
            </label>
            <label className="field">結束頁（選填）
              <input type="number" inputMode="numeric" min="1" value={endPage}
                onChange={(e) => setEndPage(e.target.value)} />
            </label>
          </div>
          <label className="field">備註（選填）
            <input value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="note-actions">
            <button className="ghost" onClick={onCancel}>取消</button>
            <button
              className="primary"
              disabled={!valid}
              onClick={() => onSave({
                date,
                seconds: Math.round(mins * 60),
                startPage: Number(startPage) || null,
                endPage: Number(endPage) || null,
                note: note.trim(),
              })}
            >
              儲存紀錄
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
