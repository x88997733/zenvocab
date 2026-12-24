import { fmtLocalDate } from './vocab.js';

const KEY = 'zen_study_days';
const MAX_DAYS = 400;

function loadDays() {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((d) => typeof d === 'string') : [];
  } catch {
    return [];
  }
}

// 連續天數：從今天（或昨天，若今天還沒學）往回數連續有學習紀錄的天數。
export function currentStreak(days = loadDays()) {
  const set = new Set(days);
  const cursor = new Date();
  if (!set.has(fmtLocalDate(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (set.has(fmtLocalDate(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

// 查字加入新單字、掃描加入、完成複習評分時呼叫；回傳最新連續天數。
export function recordStudyDay() {
  const days = loadDays();
  const today = fmtLocalDate(new Date());
  if (!days.includes(today)) {
    days.push(today);
    try {
      localStorage.setItem(KEY, JSON.stringify(days.slice(-MAX_DAYS)));
    } catch {
      /* 儲存空間不足時略過 */
    }
  }
  return currentStreak(days);
}
