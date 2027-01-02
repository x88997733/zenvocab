// 純邏輯測試：node --test src/reading/lib/bookshelf.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  statusOfBook, finishedInYear, finishedByMonth, finishedUndated,
  categoryCounts, tagCounts, combineStats, mergeSessions, spineStyle, parseTags,
} from './bookshelf.js';

const books = [
  { id: 'a', title: '甲', physical: true, status: 'finished', finishedAt: '2027-01-05', category: '小說', tags: ['都市', '溫情'], pageCount: 320 },
  { id: 'b', title: '乙', physical: true, status: 'finished', finishedAt: '2027-01-20', category: '小說', tags: ['都市'] },
  { id: 'c', title: '丙', percent: 100, status: 'finished', finishedAt: '2026-12-31', category: '懸疑推理', tags: ['懸疑'] },
  { id: 'd', title: '丁', physical: true, finished: true }, // 舊書：讀完但無日期/類型
  { id: 'e', title: '戊', percent: 40 },
  { id: 'f', title: '己', percent: 0 },
  { id: 'g', title: '庚', physical: true },
];

test('舊書狀態推定', () => {
  assert.equal(statusOfBook(books[3]), 'finished');
  assert.equal(statusOfBook(books[4]), 'reading');
  assert.equal(statusOfBook(books[5]), 'want');
  assert.equal(statusOfBook(books[6]), 'reading'); // 實體書維持舊版歸類
  assert.equal(statusOfBook({ percent: 99.2 }), 'finished');
});

test('每月/每年讀完書單與本數', () => {
  assert.equal(finishedInYear(books, 2027).length, 2);
  assert.equal(finishedInYear(books, 2026).length, 1);
  const months = finishedByMonth(books, 2027);
  assert.equal(months[0].books.length, 2);
  assert.equal(months[1].books.length, 0);
  assert.deepEqual(finishedUndated(books).map((b) => b.id), ['d']);
});

test('類型與題材分布只算有填的', () => {
  const finished = books.filter((b) => statusOfBook(b) === 'finished');
  assert.deepEqual(categoryCounts(finished), [
    { name: '小說', count: 2 },
    { name: '懸疑推理', count: 1 },
  ]);
  assert.equal(tagCounts(finished)[0].count, 2); // 都市
  assert.deepEqual(parseTags('都市、溫情, 成長 都市'), ['都市', '溫情', '成長']);
});

test('實體書紀錄併入每日統計且不重複', () => {
  const stats = { '2027-01-02': { e: 600 } };
  const sessions = [
    { id: 's1', bookId: 'a', date: '2027-01-02', seconds: 1800 },
    { id: 's2', bookId: 'a', date: '2027-01-02', seconds: 900, deleted: true },
  ];
  const combined = combineStats(stats, sessions);
  assert.equal(combined['2027-01-02'].a, 1800);
  assert.equal(combined['2027-01-02'].e, 600);
  assert.equal(stats['2027-01-02'].a, undefined); // 原物件不被改
});

test('同步合併取較新，刪除墓碑不復活', () => {
  const local = [{ id: 's1', seconds: 60, updatedAt: 200, deleted: true }];
  const remote = [{ id: 's1', seconds: 60, updatedAt: 100 }, { id: 's2', seconds: 30, updatedAt: 100 }];
  const merged = mergeSessions(local, remote);
  assert.equal(merged.length, 2);
  assert.equal(merged.find((s) => s.id === 's1').deleted, true);
});

test('書背寬度依頁數且穩定', () => {
  assert.ok(spineStyle({ title: '厚書', pageCount: 800 }).width > spineStyle({ title: '薄書', pageCount: 120 }).width);
  assert.deepEqual(spineStyle(books[0]), spineStyle({ ...books[0] }));
});
