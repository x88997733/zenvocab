import React, { useEffect, useMemo, useState } from 'react';
import { loadNotes, deleteNote } from '../lib/notes.js';
import EmptyState from '../components/EmptyState.jsx';
import { NotebookPen, BookOpen, ChevronLeft, Plus } from 'lucide-react';

const fmt = (t) => new Date(t).toLocaleDateString('zh-TW', { year: 'numeric', month: '2-digit', day: '2-digit' });

// 以書名分組：忽略書名號、空白與大小寫，避免同一本書因重複匯入或拍照而分散成好幾張卡。
export const bookKey = (t) => String(t || '').replace(/[《》\s]/g, '').toLowerCase();

// 讀書心得：先列出每本書，點進去再看該書的所有心得（包含喜歡的段落摘錄）。
export default function Notes({ onEdit, onWrite }) {
  const [notes, setNotes] = useState([]);
  const [bookId, setBookId] = useState(null); // 目前打開的書（分組 key）
  const [open, setOpen] = useState(null);

  const refresh = () => loadNotes().then(setNotes);
  useEffect(() => {
    refresh();
  }, []);

  const groups = useMemo(() => {
    const map = new Map();
    for (const n of notes) {
      const k = bookKey(n.bookTitle) || n.id;
      if (!map.has(k)) map.set(k, { key: k, title: n.bookTitle, author: '', bookId: n.bookId, items: [], updatedAt: 0 });
      const g = map.get(k);
      g.items.push(n);
      if (!g.author && n.bookAuthor) g.author = n.bookAuthor;
      if ((n.updatedAt || 0) > g.updatedAt) g.updatedAt = n.updatedAt || 0;
    }
    return [...map.values()]
      .map((g) => ({ ...g, items: g.items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)) }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [notes]);

  async function remove(n) {
    if (!confirm('確定要刪除這則心得嗎？')) return;
    await deleteNote(n.id);
    refresh();
  }

  if (notes.length === 0)
    return (
      <EmptyState
        icon={NotebookPen}
        title="還沒有心得"
        desc="讀完書後，在書櫃的卡片或打開的書上按「寫心得」，AI 會陪你整理想法。"
      />
    );

  const current = groups.find((g) => g.key === bookId);

  if (!current)
    return (
      <section className="note-books">
        {groups.map((g) => (
          <button
            key={g.key}
            className="note-book"
            onClick={() => {
              setBookId(g.key);
              setOpen(null);
            }}
          >
            <BookOpen />
            <div>
              <strong>《{g.title}》</strong>
              <span className="meta">
                {g.author ? `${g.author} · ` : ''}{g.items.length} 則心得 · 更新 {fmt(g.updatedAt)}
              </span>
            </div>
          </button>
        ))}
      </section>
    );

  return (
    <section>
      <div className="note-book-head">
        <button className="ghost" onClick={() => setBookId(null)} aria-label="返回書籍列表">
          <ChevronLeft />
        </button>
        <strong>《{current.title}》</strong>
        {onWrite && (
          <button
            onClick={() =>
              onWrite({ id: current.bookId, title: current.title, author: current.author })
            }
          >
            <Plus />寫心得
          </button>
        )}
      </div>
      {current.items.map((n) => (
        <article key={n.id} className="note-item">
          <button className="note-head" onClick={() => setOpen(open === n.id ? null : n.id)}>
            <span className="note-preview">{n.text.slice(0, 60)}</span>
            <span className="meta">更新 {fmt(n.updatedAt)}</span>
          </button>
          {open === n.id && (
            <div className="note-open">
              <pre className="note-pre">{n.text}</pre>
              <div className="note-actions">
                <button className="ghost" onClick={() => remove(n)}>刪除</button>
                <button onClick={() => onEdit(n)}>編輯</button>
              </div>
            </div>
          )}
        </article>
      ))}
    </section>
  );
}
