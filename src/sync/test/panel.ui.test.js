// Component-level test for SyncStatusPanel (phase 7 race). Real React rendering in jsdom; no mocks of React.
// The race is scheduled deterministically with a manually released promise, not timers.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { createStartupCheck } from '../storage/startupCheck.js';

let dom;
let server;
let React;
let createRoot;
let Panel;

before(async () => {
  // Globals first: react-dom reads window/document when it is imported.
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/', pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true });
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.Node = dom.window.Node;
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  const { createServer } = await import('vite');
  server = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false, watch: null },
    appType: 'custom',
    logLevel: 'silent',
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  // The real component file, transformed by the project's own Vite config (plugin-react, automatic JSX runtime).
  Panel = (await server.ssrLoadModule('/src/sync/ui/SyncStatusPanel.jsx')).default;
  React = await import('react');
  createRoot = (await import('react-dom/client')).createRoot;
});

after(async () => {
  await server?.close();
  dom?.window.close();
});

const flush = () => new Promise((r) => setTimeout(r, 0));

// Reads the value shown next to a row label, e.g. rowValue('啟動檢查').
function rowValue(container, label) {
  const dts = [...container.querySelectorAll('dt')];
  const dt = dts.find((d) => d.textContent === label);
  return dt ? dt.nextElementSibling.textContent : null;
}

const observation = () => ({
  activeSource: 'localStorage',
  switchEnabled: false,
  integrity: { status: 'consistent', reason: null, sourceCount: 1, mirrorCount: 1 },
  mirror: { state: 'ok', lastError: null, migration: 'complete' },
  observedAt: '2026-12-03T00:00:00.000Z',
});

test('race: panel mounts and observes while startup is pending; the final startup result appears after release', async () => {
  // 1. The startup check starts, but its observation is held open by a promise the test controls.
  let release;
  const gate = new Promise((r) => { release = r; });
  let startupObserved = 0;
  const startup = createStartupCheck({
    observe: async () => { startupObserved++; await gate; return { integrity: { status: 'consistent', reason: null } }; },
    log: { info() {} },
    now: () => '2026-12-03T00:00:01.000Z',
  });
  const startupDone = startup.run();

  // 2. The panel mounts. Its own observation resolves immediately, so it finishes before the startup check.
  let panelObserved = 0;
  const observe = async () => { panelObserved++; return observation(); };
  const container = document.getElementById('root');
  const root = createRoot(container);
  await React.act(async () => {
    root.render(React.createElement(Panel, { observe, startup }));
    await flush();
  });

  // 3. While startup is pending, the panel shows the startup row as not yet completed.
  assert.equal(panelObserved, 1, 'panel observed once');
  assert.equal(rowValue(container, '啟動檢查'), '本次開啟尚未完成', 'panel reflects that startup is still pending');
  assert.match(container.textContent, /本次開啟尚未完成/);

  // 4. Release the startup check and let it finish.
  await React.act(async () => {
    release();
    await startupDone;
    await flush();
  });

  // 5. The subscription updated the panel to the final startup result.
  const startupRow = rowValue(container, '啟動檢查');
  assert.ok(startupRow && startupRow.startsWith('本機與鏡像一致'), `final startup result shown, got: ${startupRow}`);
  assert.doesNotMatch(container.textContent, /本次開啟尚未完成/, 'pending text is gone');

  // 6. The startup observation was not repeated, and the panel did not re-observe on its own.
  assert.equal(startupObserved, 1, 'startup observation still ran once');
  assert.equal(panelObserved, 1, 'panel did not re-observe');

  root.unmount();
});

test('startup already complete before mount: the panel shows its result immediately', async () => {
  const startup = createStartupCheck({ observe: async () => ({ integrity: { status: 'diverged' } }), log: { info() {} } });
  await startup.run();
  const container = document.getElementById('root');
  container.innerHTML = '';
  const root = createRoot(container);
  await React.act(async () => {
    root.render(React.createElement(Panel, { observe: async () => observation(), startup }));
    await flush();
  });
  assert.ok(rowValue(container, '啟動檢查').startsWith('本機與鏡像資料尚未一致'));
  root.unmount();
});
