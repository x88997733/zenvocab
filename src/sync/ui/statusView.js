// Pure mapping from an observeAppSync() result to display text. No React here, so it is testable in Node.
const INTEGRITY = {
  consistent: { text: '本機與鏡像一致', tone: 'ok' },
  diverged: { text: '本機與鏡像資料尚未一致', tone: 'warn' },
  incomplete: { text: '資料尚未完整（遷移或鏡像尚未完成）', tone: 'warn' },
  corrupt: { text: '鏡像或遷移資料損毀，請勿切換，需人工檢查', tone: 'error' },
  'source-unreadable': { text: '無法讀取本機單字資料', tone: 'error' },
  'check-failed': { text: '完整性檢查失敗', tone: 'error' },
};
// Startup row wording. The startup check is a snapshot taken at page load, so an 'incomplete' result
// is labelled as a historical result, not as the current state (which the integrity row shows).
const STARTUP_TEXT = { incomplete: '啟動時尚未完成初始化（歷史結果）' };
const MIRROR_WRITE = { idle: '本次開啟尚未寫入', ok: '最近一次寫入成功', error: '最近一次寫入失敗' };
const MIGRATION = {
  complete: '已完成',
  'already-complete': '已完成',
  pending: '進行中',
  'source-unreadable': '來源無法讀取',
};

const count = (n) => (n === null || n === undefined ? '—' : String(n));

// startup: the last startup check result ({ status, at }) or null. Shown as the last row.
export function viewModel(obs = {}, startup = null) {
  const integ = INTEGRITY[obs.integrity?.status] ?? { text: '未知狀態', tone: 'error' };
  const m = obs.mirror ?? {};
  const writeText = MIRROR_WRITE[m.state] ?? '未知';
  const rows = [
    ['讀取來源', obs.activeSource === 'localStorage' ? '本機儲存（切換功能尚未開放）' : String(obs.activeSource ?? '—')],
    ['資料完整性', integ.text],
    ['單字數（本機 / 鏡像）', `${count(obs.integrity?.sourceCount)} / ${count(obs.integrity?.mirrorCount)}`],
    ['鏡像寫入', m.state === 'error' && m.lastError ? `${writeText}：${m.lastError}` : writeText],
    ['遷移狀態', MIGRATION[m.migration] ?? '未執行'],
    ['最後檢查', obs.observedAt ? new Date(obs.observedAt).toLocaleString('zh-TW') : '—'],
    ['啟動檢查', startup
      ? `${STARTUP_TEXT[startup.status] ?? INTEGRITY[startup.status]?.text ?? startup.status} · ${startup.at ? new Date(startup.at).toLocaleString('zh-TW') : '—'}`
      : '本次開啟尚未完成'],
  ];
  return { headline: integ.text, tone: integ.tone, rows };
}
