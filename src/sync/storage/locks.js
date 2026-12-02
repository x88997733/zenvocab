// Cross-tab mutual exclusion for IndexedDB writes (R3.5 §10.4) via the Web Locks API.
// No lock manager means no safe serialization, so callers fail closed instead of writing unlocked.
export const ENTRIES_LOCK = 'zenvocab-entries';

export function getLockManager(g = globalThis) {
  const m = g.navigator?.locks;
  if (!m || typeof m.request !== 'function') {
    throw new Error('web-locks-unavailable: fail-closed, cannot serialize writes across tabs');
  }
  return m;
}

// Runs fn while holding an exclusive lock named `name`. Resolves with fn's result.
export function withLock(manager, name, fn) {
  return manager.request(name, { mode: 'exclusive' }, () => fn());
}
