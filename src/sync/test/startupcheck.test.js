// Phase 7: startup check is read-only, runs once, logs, and never rejects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStartupCheck } from '../storage/startupCheck.js';

const quietLog = () => ({ info() {}, calls: [] });

test('runs once per page load and records a consistent result', async () => {
  let observed = 0;
  const check = createStartupCheck({
    observe: async () => { observed++; return { integrity: { status: 'consistent', reason: null } }; },
    log: quietLog(),
    now: () => 'T1',
  });
  const a = await check.run();
  const b = await check.run();
  assert.equal(observed, 1, 'observation runs once');
  assert.deepEqual(a, b);
  assert.deepEqual(check.last(), { ok: true, status: 'consistent', reason: null, at: 'T1' });
});

test('a non-consistent state is recorded as not ok, with its reason', async () => {
  const check = createStartupCheck({
    observe: async () => ({ integrity: { status: 'diverged', reason: 'source-and-mirror-differ' } }),
    log: quietLog(),
  });
  const r = await check.run();
  assert.equal(r.ok, false);
  assert.equal(r.status, 'diverged');
  assert.equal(r.reason, 'source-and-mirror-differ');
});

test('observe rejecting or throwing is recorded as check-failed and never rejects', async () => {
  const rejecting = createStartupCheck({ observe: () => Promise.reject(new Error('boom')), log: quietLog() });
  await assert.doesNotReject(rejecting.run());
  assert.equal(rejecting.last().status, 'check-failed');
  assert.match(rejecting.last().reason, /boom/);

  const throwing = createStartupCheck({ observe: () => { throw new Error('sync boom'); }, log: quietLog() });
  await assert.doesNotReject(throwing.run());
  assert.equal(throwing.last().status, 'check-failed');
});

test('a throwing logger does not break the check or the result', async () => {
  const check = createStartupCheck({
    observe: async () => ({ integrity: { status: 'consistent' } }),
    log: { info() { throw new Error('console broke'); } },
  });
  await assert.doesNotReject(check.run());
  assert.equal(check.last().status, 'consistent');
});

test('logs the result to the console logger', async () => {
  const seen = [];
  const check = createStartupCheck({
    observe: async () => ({ integrity: { status: 'corrupt', reason: 'snapshot-digest-mismatch' } }),
    log: { info: (...args) => seen.push(args) },
  });
  await check.run();
  assert.equal(seen.length, 1);
  assert.equal(seen[0][0], '[sync] startup check');
  assert.equal(seen[0][1].status, 'corrupt');
});

test('before run, last() is null', () => {
  const check = createStartupCheck({ observe: async () => ({}), log: quietLog() });
  assert.equal(check.last(), null);
});

test('two instances do not share their run result', async () => {
  const a = createStartupCheck({ observe: async () => ({ integrity: { status: 'consistent' } }), log: quietLog() });
  const b = createStartupCheck({ observe: async () => ({ integrity: { status: 'diverged' } }), log: quietLog() });
  const ra = await a.run();
  const rb = await b.run();
  assert.equal(ra.status, 'consistent');
  assert.equal(rb.status, 'diverged');
  assert.equal((await a.run()).status, 'consistent', 'a second call on a returns a');
  assert.equal((await b.run()).status, 'diverged', 'a second call on b returns b');
});

// ---- race: the panel observes before the startup check completes ----

test('race: startup completes after the panel observed; a subscriber still gets the final result', async () => {
  // The startup observation is held open until the test releases it.
  let release;
  const gate = new Promise((r) => { release = r; });
  const check = createStartupCheck({
    observe: async () => { await gate; return { integrity: { status: 'consistent' } }; },
    log: quietLog(),
  });
  check.run(); // startup check starts and is still pending

  // The panel mounts now: it reads last() (not ready yet) and subscribes.
  const panelSeen = [];
  panelSeen.push(check.last());
  const off = check.subscribe((r) => panelSeen.push(r));
  assert.equal(panelSeen[0], null, 'panel sees no startup result yet');

  // The panel's own observation finishes first; then the startup check completes.
  release();
  await check.run();

  const final = panelSeen[panelSeen.length - 1];
  assert.equal(final.status, 'consistent', 'panel receives the final startup result');
  assert.equal(check.last().status, 'consistent');
  off();
});

test('race: startup completed before the panel mounted; the panel reads it from last()', async () => {
  const check = createStartupCheck({ observe: async () => ({ integrity: { status: 'diverged' } }), log: quietLog() });
  await check.run();
  assert.equal(check.last().status, 'diverged');
});

test('unsubscribed listeners receive nothing, and a throwing listener does not block others', async () => {
  const check = createStartupCheck({ observe: async () => ({ integrity: { status: 'consistent' } }), log: quietLog() });
  const got = [];
  const off = check.subscribe(() => got.push('removed'));
  off();
  check.subscribe(() => { throw new Error('listener boom'); });
  check.subscribe((r) => got.push(r.status));
  await check.run();
  assert.deepEqual(got, ['consistent']);
});

test('the startup observation still runs only once with subscribers attached', async () => {
  let observed = 0;
  const check = createStartupCheck({ observe: async () => { observed++; return { integrity: { status: 'consistent' } }; }, log: quietLog() });
  check.subscribe(() => {});
  await check.run();
  await check.run();
  assert.equal(observed, 1);
});
