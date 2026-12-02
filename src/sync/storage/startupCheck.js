// Startup check (phase 7). Runs the read-only observation once per page load and records the result.
// It logs to the console and keeps the last result for the status panel. It never writes, never repairs,
// never switches the read source, and never rejects.
import { observeAppSync } from './appStatus.js';

export function createStartupCheck({
  observe = () => observeAppSync(),
  log = console,
  now = () => new Date().toISOString(),
} = {}) {
  let started = false;
  let last = null;
  let lastRun = null; // per instance, never shared between checkers

  return {
    // At most one run per instance. Later calls return the same promise result.
    run() {
      if (started) return lastRun;
      started = true;
      lastRun = (async () => {
        try {
          const obs = await observe();
          const status = obs?.integrity?.status ?? 'unknown';
          last = { ok: status === 'consistent', status, reason: obs?.integrity?.reason ?? null, at: now() };
        } catch (e) {
          last = { ok: false, status: 'check-failed', reason: String(e?.message || e), at: now() };
        }
        try { log?.info?.('[sync] startup check', last); } catch { /* logging must never break startup */ }
        return last;
      })();
      return lastRun;
    },
    last: () => (last ? { ...last } : null),
  };
}

// Production instance, used by main.jsx.
export const startupCheck = createStartupCheck();
