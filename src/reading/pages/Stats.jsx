import React, { useEffect, useState } from 'react';
import { loadStats, loadSessions, todayKey } from '../lib/store.js';
import { formatDuration } from '../lib/progress.js';
import { GOAL_OPTIONS, loadGoal, saveGoal, streakDays } from '../lib/goal.js';
import {
  combineStats, finishedYears, finishedInYear, finishedByMonth, finishedUndated,
  finishedDateOf, categoryCounts, tagCounts, isFinishedBook, DONUT_COLORS,
} from '../lib/bookshelf.js';

export default function Stats({ books }) {
  const [rawStats, setRawStats] = useState({});
  const [sessions, setSessions] = useState([]);
  const [goal, setGoal] = useState(loadGoal);
  const thisYear = new Date().getFullYear();
  const [year, setYear] = useState(thisYear);
  const [month, setMonth] = useState(new Date().getMonth() + 1);

  useEffect(() => {
    loadStats().then(setRawStats);
    loadSessions().then(setSessions);
  }, [books]);

  // 電子書自動統計 + 實體書計時/補登紀錄，合併後才是完整閱讀時間
  const stats = combineStats(rawStats, sessions);
  const titleOf = (id) => books.find((b) => b.id === id)?.title || '（已刪除的書）';

  const perBook = {};
  let total = 0;
  let readingDays = 0;
  for (const day of Object.values(stats)) {
    const daySecs = Object.values(day).reduce((a, b) => a + b, 0);
    if (daySecs > 0) readingDays += 1;
    for (const [id, sec] of Object.entries(day)) {
      perBook[id] = (perBook[id] || 0) + sec;
      total += sec;
    }
  }

  const days = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = todayKey(d);
    const secs = Object.values(stats[key] || {}).reduce((a, b) => a + b, 0);
    days.push({ key, label: `${d.getMonth() + 1}/${d.getDate()}`, secs });
  }
  const maxSecs = Math.max(1, ...days.map((d) => d.secs));
  const todaySecs = days[days.length - 1].secs;
  const todayBooks = Object.entries(stats[todayKey()] || {}).filter(([, sec]) => sec > 0);

  const ranking = Object.entries(perBook).sort((a, b) => b[1] - a[1]);
  const goalSecs = goal * 60;
  const goalPct = Math.min(100, Math.round((todaySecs / goalSecs) * 100));
  const streak = streakDays(stats, todayKey);

  const nowKey = todayKey();
  let monthSecs = 0;
  let yearSecs = 0;
  for (const [k, day] of Object.entries(stats)) {
    const sec = Object.values(day).reduce((a, b) => a + b, 0);
    if (k.startsWith(nowKey.slice(0, 7))) monthSecs += sec;
    if (k.startsWith(nowKey.slice(0, 4))) yearSecs += sec;
  }

  const cells = [];
  for (let i = 83; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const key = todayKey(d);
    cells.push({ key, secs: Object.values(stats[key] || {}).reduce((a, b) => a + b, 0) });
  }
  const maxCell = Math.max(1, ...cells.map((c) => c.secs));

  // 每月/每年讀完哪些書、共幾本（依讀完日期）
  const years = finishedYears(books, thisYear);
  const yearBooks = finishedInYear(books, year);
  const months = finishedByMonth(books, year);
  const monthBooks = months[month - 1]?.books || [];
  const undated = finishedUndated(books);

  // 閱讀分析：以已讀完的書為準，依真實填寫的類型/題材計算
  const finishedBooks = books.filter(isFinishedBook);
  const cats = categoryCounts(finishedBooks);
  const catTotal = cats.reduce((a, c) => a + c.count, 0);
  const tags = tagCounts(finishedBooks);
  const tagMax = Math.max(1, ...tags.map((t) => t.count));
  let acc = 0;
  const donut = cats.map((c, i) => {
    const start = (acc / Math.max(1, catTotal)) * 360;
    acc += c.count;
    const end = (acc / Math.max(1, catTotal)) * 360;
    return `${DONUT_COLORS[i % DONUT_COLORS.length]} ${start}deg ${end}deg`;
  }).join(', ');

  return (
    <section className="page">
      <header className="page-header">
        <h1>閱讀統計</h1>
      </header>

      <div className="goal-card">
        <div className="goal-head">
          <strong>今日目標</strong>
          <select
            value={goal}
            onChange={(e) => {
              const v = Number(e.target.value);
              setGoal(v);
              saveGoal(v);
            }}
          >
            {GOAL_OPTIONS.map((m) => (
              <option key={m} value={m}>{m} 分鐘</option>
            ))}
          </select>
        </div>
        <div className="goal-bar">
          <div style={{ width: `${goalPct}%` }} />
        </div>
        <p className="meta">
          {todaySecs >= goalSecs ? '今天的目標達成了！' : `已讀 ${formatDuration(todaySecs)}，還差 ${formatDuration(goalSecs - todaySecs)}`}
          {streak > 0 && ` · 連續閱讀 ${streak} 天`}
        </p>
        {todayBooks.length > 0 && (
          <p className="meta">今天讀了：{todayBooks.map(([id, sec]) => `${titleOf(id)}（${formatDuration(sec)}）`).join('、')}</p>
        )}
      </div>

      <div className="stat-tiles">
        <div className="tile">
          <span className="meta">今天</span>
          <strong>{formatDuration(todaySecs)}</strong>
        </div>
        <div className="tile">
          <span className="meta">累計 · {readingDays} 天有紀錄</span>
          <strong>{formatDuration(total)}</strong>
        </div>
      </div>

      <h2>每月／每年讀完的書</h2>
      <div className="year-row">
        <select value={year} onChange={(e) => setYear(Number(e.target.value))} aria-label="選擇年份">
          {years.map((y) => (
            <option key={y} value={y}>{y} 年</option>
          ))}
        </select>
        <strong>{year} 年共讀完 {yearBooks.length} 本</strong>
      </div>
      <div className="month-grid">
        {months.map((m) => (
          <button
            key={m.month}
            className={month === m.month ? 'active' : ''}
            onClick={() => setMonth(m.month)}
          >
            {m.month} 月
            <span>{m.books.length} 本</span>
          </button>
        ))}
      </div>
      <h3 className="stats-sub">{year} 年 {month} 月讀完 {monthBooks.length} 本</h3>
      {monthBooks.length === 0 ? (
        <p className="empty">這個月尚未紀錄讀完的書。</p>
      ) : (
        <ul className="ranking">
          {monthBooks.map((b) => (
            <li key={b.id}>
              <span>{b.title}{b.author ? ` · ${b.author}` : ''}</span>
              <strong>{finishedDateOf(b)}</strong>
            </li>
          ))}
        </ul>
      )}
      {yearBooks.length > 0 && (
        <>
          <h3 className="stats-sub">{year} 年全部書單（{yearBooks.length} 本）</h3>
          <ul className="ranking">
            {yearBooks.map((b) => (
              <li key={b.id}>
                <span>{b.title}{b.author ? ` · ${b.author}` : ''}</span>
                <strong>{finishedDateOf(b)?.slice(5)}</strong>
              </li>
            ))}
          </ul>
        </>
      )}
      {undated.length > 0 && (
        <p className="meta undated-note">
          另有 {undated.length} 本已讀完但尚未紀錄讀完日期（{undated.map((b) => b.title).join('、')}），
          到書櫃點書背補填日期後，就會算進上面的月／年統計。
        </p>
      )}

      <h2>閱讀分析（已讀完的書）</h2>
      {catTotal === 0 ? (
        <p className="empty">尚未紀錄類型。在書櫃點書背，選好類型後這裡會出現分布圖。</p>
      ) : (
        <div className="analysis-card">
          <div className="donut" style={{ background: `conic-gradient(${donut})` }}>
            <div className="donut-center">{catTotal} 本</div>
          </div>
          <ul className="donut-legend">
            {cats.map((c, i) => (
              <li key={c.name}>
                <span className="legend-dot" style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }} />
                <span className="legend-name">{c.name}</span>
                <strong>{c.count} 本 · {Math.round((c.count / catTotal) * 100)}%</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
      {tags.length > 0 && (
        <>
          <h3 className="stats-sub">題材分布</h3>
          <div className="tag-bars">
            {tags.map((t, i) => (
              <div key={t.name} className="tag-row">
                <span className="tag-name">{t.name}</span>
                <div className="tag-track">
                  <div
                    className="tag-fill"
                    style={{ width: `${(t.count / tagMax) * 100}%`, background: DONUT_COLORS[i % DONUT_COLORS.length] }}
                  />
                </div>
                <span className="tag-count">{t.count} 本</span>
              </div>
            ))}
          </div>
        </>
      )}

      <h2>最近 7 天</h2>
      <div className="week-chart">
        {days.map((d) => (
          <div key={d.key} className="week-col">
            <div className="week-bar-wrap">
              <div className="week-bar" style={{ height: `${(d.secs / maxSecs) * 100}%` }} title={formatDuration(d.secs)} />
            </div>
            <span className="meta">{d.label}</span>
          </div>
        ))}
      </div>

      <div className="stat-tiles" style={{ marginTop: 12 }}>
        <div className="tile">
          <span className="meta">本月閱讀時間</span>
          <strong>{formatDuration(monthSecs)}</strong>
        </div>
        <div className="tile">
          <span className="meta">今年閱讀時間</span>
          <strong>{formatDuration(yearSecs)}</strong>
        </div>
      </div>

      <h2>閱讀熱力圖（最近 12 週）</h2>
      <div className="heatmap">
        {cells.map((c) => (
          <div
            key={c.key}
            className="hm-cell"
            title={`${c.key}：${formatDuration(c.secs)}`}
            style={{ opacity: c.secs ? 0.25 + 0.75 * (c.secs / maxCell) : 0.08 }}
          />
        ))}
      </div>

      <h2>每本書</h2>
      {ranking.length === 0 && <p className="empty">還沒有閱讀紀錄。讀實體書時在書櫃點書背開始計時，今天就會有紀錄。</p>}
      <ul className="ranking">
        {ranking.map(([id, sec]) => (
          <li key={id}>
            <span>{titleOf(id)}</span>
            <strong>{formatDuration(sec)}</strong>
          </li>
        ))}
      </ul>
    </section>
  );
}
