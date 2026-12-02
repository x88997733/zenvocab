// Phase 5: read-source adapter and pre-switch safety gate.
//
// localStorage stays the only formal read source. The adapter cannot select anything else:
// SWITCH_ENABLED is false, so selectSource('indexeddb') throws. preSwitchCheck() reports whether the
// criteria for a future switch are met, but never switches.
//
// reconcile() repairs only the IDB mirror, and only when localStorage is the one that is readable and
// the mirror is missing or diverged. A corrupt mirror is never overwritten automatically: it is reported,
// because overwriting it could hide evidence. localStorage is never written or removed here.
//
// observe() is read-only and never rejects.
import { checkIntegrity, APP_LIST_KEY } from './integrity.js';

export const SWITCH_ENABLED = false;
export const SOURCE_LOCAL = 'localStorage';

export function createReadSource({ db, storage, mirror, hasLocks = () => false }) {
  let active = SOURCE_LOCAL;

  // Parses the formal source. Never throws: any failure is returned as data.
  function readFormal() {
    let raw;
    try {
      raw = storage.getItem(APP_LIST_KEY);
    } catch {
      return { ok: false, reason: 'storage-read-failed' };
    }
    if (raw === null) return { ok: true, list: [] };
    let parsed;
    try { parsed = JSON.parse(raw); } catch { return { ok: false, reason: 'app-list-not-json' }; }
    if (!Array.isArray(parsed)) return { ok: false, reason: 'app-list-not-an-array' };
    return { ok: true, list: parsed };
  }

  return {
    activeSource: () => active,

    // Only the formal source is accepted. Any other name is refused, and the active source is unchanged.
    selectSource(name) {
      if (name !== SOURCE_LOCAL) {
        throw new Error(`read-source-switch-disabled: "${name}" is not enabled in phase 5`);
      }
      active = SOURCE_LOCAL;
    },

    readFormal,

    // Criteria for a future switch. Read-only except for flushing queued mirror saves first.
    async preSwitchCheck() {
      await mirror.flush();
      const integrity = await checkIntegrity(db, storage);
      const blockers = [];
      if (!hasLocks()) blockers.push('web-locks-unavailable');
      if (mirror.status().state === 'error') blockers.push('mirror-error');
      if (integrity.status !== 'consistent') blockers.push(`integrity-${integrity.status}`);
      const criteriaMet = blockers.length === 0;
      return {
        criteriaMet,
        switchEnabled: SWITCH_ENABLED,
        allowed: criteriaMet && SWITCH_ENABLED,
        blockers,
        integrity: { status: integrity.status, reason: integrity.reason ?? null },
      };
    },

    // Converge the mirror toward localStorage. Never writes localStorage, never deletes rows.
    async reconcile() {
      await mirror.flush();
      const before = await checkIntegrity(db, storage);
      let attempted = false;
      const mirrorMissing = before.status === 'incomplete' && before.reason === 'mirror-missing';
      // Without Web Locks the mirror cannot write safely, so no attempt is made.
      if ((before.status === 'diverged' || mirrorMissing) && hasLocks()) {
        const formal = readFormal();
        if (formal.ok) {
          // mirror.save() records failures in its status instead of rejecting, so the outcome is verified below.
          await mirror.save(formal.list);
          await mirror.flush();
          attempted = true;
        }
      }
      // `after` is always the real integrity result. `repaired` is true only when the write was attempted,
      // the mirror reports success, and the verified state is consistent.
      const after = await checkIntegrity(db, storage);
      const mirrorState = mirror.status().state;
      const repaired = attempted && mirrorState === 'ok' && after.status === 'consistent';
      return {
        repaired,
        attempted,
        before: before.status,
        after: after.status,
        reason: after.reason ?? null,
        mirrorState,
        mirrorError: attempted && mirrorState === 'error' ? mirror.status().lastError : null,
      };
    },

    // Read-only status for logs and UI. Never rejects.
    async observe() {
      const m = mirror.status();
      let integrity;
      try {
        const r = await checkIntegrity(db, storage);
        integrity = {
          status: r.status,
          reason: r.reason ?? null,
          sourceCount: r.sourceCount ?? null,
          mirrorCount: r.mirrorCount ?? null,
        };
      } catch (e) {
        integrity = { status: 'check-failed', reason: String(e?.message || e), sourceCount: null, mirrorCount: null };
      }
      return {
        activeSource: active,
        switchEnabled: SWITCH_ENABLED,
        mirror: {
          state: m.state,
          lastError: m.lastError,
          savedDigest: m.savedDigest,
          count: m.count,
          migration: m.migration?.status ?? null,
        },
        integrity,
        observedAt: new Date().toISOString(),
      };
    },
  };
}
