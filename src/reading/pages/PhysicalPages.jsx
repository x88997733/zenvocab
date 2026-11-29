import React, { useEffect, useRef, useState } from 'react';
import { X, Camera, Pencil, Trash2, ChevronLeft, ChevronRight, Volume2, Quote, NotebookPen, Plus } from 'lucide-react';
import { loadPhysPages, savePhysPages } from '../lib/store.js';
import { addNote } from '../lib/notes.js';
import { makeQuoteCard } from '../lib/card.js';
import { compressImage } from '../../utils/image.js';
import { readPageText, lookupWord } from '../../services/api.js';
import { speak } from '../../utils/speech.js';
import SelectionMenu from '../../components/SelectionMenu.jsx';

// 實體書內頁：拍照 → AI 辨識成文字 → 圈選文字後可發音、查詢、加入單字庫、做成摘錄卡或加入心得。
export default function PhysicalPages({ book, addEntries, toast, onClose }) {
  const [pages, setPages] = useState(null); // null 表示還在讀取
  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [detail, setDetail] = useState(null);
  const textRef = useRef(null);
  const fileRef = useRef(null);

  useEffect(() => {
    loadPhysPages(book.id).then((p) => {
      setPages(p);
      setIdx(Math.max(0, p.length - 1));
    });
  }, [book.id]);

  const current = pages?.[idx];

  async function persist(next) {
    setPages(next);
    await savePhysPages(book.id, next);
  }

  async function onPhoto(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setBusy(true);
    try {
      const img = await compressImage(f);
      const r = await readPageText(img.data, img.mimeType);
      const text = String(r.text || '').trim();
      if (!text) throw new Error('沒有辨識到文字，請對準內頁再拍一次');
      const next = [...(pages || []), { id: crypto.randomUUID(), text, createdAt: Date.now() }];
      await persist(next);
      setIdx(next.length - 1);
      toast?.('已辨識內頁文字，可以圈選了');
    } catch (err) {
      toast?.(err.message || '辨識失敗', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveEdit() {
    const next = pages.map((p, i) => (i === idx ? { ...p, text: draft } : p));
    await persist(next);
    setEditing(false);
    toast?.('已儲存');
  }

  async function deletePage() {
    if (!confirm('刪除這一頁的文字？')) return;
    const next = pages.filter((_, i) => i !== idx);
    await persist(next);
    setIdx(Math.max(0, Math.min(idx, next.length - 1)));
  }

  // ---- 圈選後的操作 ----
  function checkEnglish(t) {
    if (!/[a-z]/i.test(t)) {
      toast?.('請選取英文單字或片語', 'error');
      return false;
    }
    if (t.length > 100) {
      toast?.('選取的內容太長，請只選單字或片語', 'error');
      return false;
    }
    return true;
  }

  async function lookup(t) {
    if (!checkEnglish(t)) return;
    try {
      setDetail(await lookupWord(t));
    } catch (e) {
      toast?.(e.message || '查詢失敗', 'error');
    }
  }

  function addOneWord(entry) {
    const n = addEntries?.([entry]);
    toast?.(n ? `已加入「${entry.word}」` : '單字已存在', n ? 'success' : 'info');
  }

  async function addWord(t) {
    if (!checkEnglish(t)) return;
    try {
      addOneWord(await lookupWord(t));
    } catch (e) {
      toast?.(e.message || '加入失敗', 'error');
    }
  }

  async function makeCard(t) {
    try {
      const blob = await makeQuoteCard(t, book.title);
      const file = new File([blob], 'quote.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: book.title });
      } else {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'quote.png';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
      }
      toast?.('已產生摘錄卡');
    } catch (e) {
      if (e?.name === 'AbortError') return;
      toast?.(e.message || '產生摘錄卡失敗', 'error');
    }
  }

  async function addToNotes(t) {
    try {
      await addNote({ bookId: book.id, bookTitle: book.title, bookAuthor: book.author || '', text: `「${t}」`, history: [] });
      toast?.('已加入讀書心得');
    } catch (e) {
      toast?.(e.message || '加入失敗', 'error');
    }
  }

  return (
    <div className="phys-wrap">
      <header className="phys-head">
        <button className="ghost" onClick={onClose} aria-label="關閉">
          <X size={20} />
        </button>
        <div className="phys-title">
          <strong>{book.title}</strong>
          <span>{pages ? (pages.length ? `內頁 ${idx + 1} / ${pages.length}` : '尚無內頁') : ''}</span>
        </div>
        <button className="ghost" onClick={() => fileRef.current?.click()} disabled={busy} aria-label="拍內頁">
          <Camera size={20} />
        </button>
        <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onPhoto} />
      </header>

      {busy && <div className="phys-busy">AI 辨識中，請稍候…</div>}

      {pages && pages.length === 0 && (
        <div className="phys-empty">
          <p>還沒有內頁。點右上角的相機拍下一頁，AI 會辨識成文字，之後就能圈選文字做成卡片或心得。</p>
        </div>
      )}

      {pages && pages.length > 0 && (
        <>
          <div className="phys-tools">
            <button className="ghost" disabled={idx === 0} onClick={() => setIdx(idx - 1)} aria-label="上一頁">
              <ChevronLeft size={20} />
            </button>
            <button
              className="ghost"
              onClick={() => {
                setDraft(current.text);
                setEditing(!editing);
              }}
              aria-label="修正文字"
            >
              <Pencil size={18} />
            </button>
            <button className="ghost" onClick={deletePage} aria-label="刪除這頁">
              <Trash2 size={18} />
            </button>
            <button className="ghost" disabled={idx >= pages.length - 1} onClick={() => setIdx(idx + 1)} aria-label="下一頁">
              <ChevronRight size={20} />
            </button>
          </div>

          {editing ? (
            <div className="phys-edit">
              <textarea value={draft} onChange={(e) => setDraft(e.target.value)} />
              <div>
                <button className="ghost" onClick={() => setEditing(false)}>取消</button>
                <button className="primary" onClick={saveEdit}>儲存</button>
              </div>
            </div>
          ) : (
            <article className="phys-text" ref={textRef}>
              {current.text.split(/\n+/).filter(Boolean).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
            </article>
          )}
          {!editing && <p className="phys-hint">長按文字圈選，再選擇發音、查詢、加入單字庫、製作摘錄卡或加入心得。辨識有錯字可以按鉛筆修正。</p>}

          <SelectionMenu
            targetRef={textRef}
            onSpeak={speak}
            onLookup={lookup}
            onAdd={addWord}
            extra={[
              { label: '摘錄卡', icon: Quote, run: makeCard },
              { label: '加入心得', icon: NotebookPen, run: addToNotes },
            ]}
          />
        </>
      )}

      {detail && (
        <div className="modal-backdrop" onClick={() => setDetail(null)}>
          <section className="sheet" onClick={(e) => e.stopPropagation()}>
            <header>
              <div>
                <h2>{detail.word}</h2>
                <p>{detail.phonetic} · {detail.partOfSpeech} · {detail.level}</p>
              </div>
              <button onClick={() => setDetail(null)}>
                <X />
              </button>
            </header>
            <div className="detail-actions">
              <button onClick={() => speak(detail.word)}>
                <Volume2 />聽發音
              </button>
              <button onClick={() => addOneWord(detail)}>
                <Plus />加入單字庫
              </button>
            </div>
            <h3>{detail.translation}</h3>
            <p>{detail.definition}</p>
          </section>
        </div>
      )}
    </div>
  );
}
