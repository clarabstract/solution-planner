// The review page's connection state machine: events in, state out, and the
// banner text; plus a save that fails keeping its text.
import { scriptUrl } from './helpers.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { startServer } from '../review-server.mjs';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FIXTURE } from './helpers.mjs';

const ctx = { window: {} };
vm.runInNewContext(readFileSync(scriptUrl('connection-state.js'), 'utf8'), ctx);
const cs = ctx.window.connectionState;
const run = (events, from = cs.initial) => events.reduce((s, [ev, now]) => cs.reduce(s, ev, now), from);

test('connection: a dropped stream is reconnecting, and keeps the time contact was lost', () => {
  const s = run([[{ type: 'drop' }, 1000], [{ type: 'fail', network: true }, 5000], [{ type: 'drop' }, 9000]]);
  assert.deepEqual({ status: s.status, since: s.since }, { status: 'reconnecting', since: 1000 });
  assert.equal(cs.canSave(s), false);
  assert.match(cs.whyNot(s), /Not connected/);
  const b = cs.banner(s, 13000);
  assert.equal(b.role, 'status');
  assert.match(b.text, /^Lost contact with the review server\. Nothing you enter is being saved\. Reconnecting… \(lost 12 s ago\)$/);
});

test('connection: it recovers, shows "Reconnected" once, then nothing', () => {
  const lost = run([[{ type: 'fail', network: true }, 1000]]);
  const back = cs.reduce(lost, { type: 'ok' }, 2000);
  assert.deepEqual({ ...back }, { status: 'connected', since: null, recovered: true });
  assert.equal(cs.canSave(back), true);
  assert.equal(cs.banner(back, 2000).text, 'Reconnected');
  const quiet = cs.reduce(back, { type: 'ok' }, 5000);
  assert.equal(cs.banner(quiet, 5000), null);
  assert.equal(cs.reduce(quiet, { type: 'ok' }, 6000), quiet, 'nothing changes while connected');
});

test('connection: 403 and 421 are final: expired, an alert, no recovery', () => {
  for (const status of [403, 421]) {
    const s = run([[{ type: 'fail', status }, 1000]]);
    assert.equal(s.status, 'expired');
    assert.equal(cs.banner(s, 2000).role, 'alert');
    assert.match(cs.banner(s, 2000).text, /^This link no longer works: the review server now uses a new one\. Ask the planner for it\.$/);
    assert.equal(cs.canSave(s), false);
    assert.equal(cs.reduce(s, { type: 'ok' }, 3000), s, 'an ok does not undo it');
    assert.equal(cs.reduce(s, { type: 'drop' }, 3000), s);
  }
  // after a drop too
  assert.equal(run([[{ type: 'drop' }, 1], [{ type: 'fail', status: 403 }, 2]]).status, 'expired');
});

test('connection: 5xx is an error state; a 4xx about the request itself is not a connection problem', () => {
  const e = run([[{ type: 'fail', status: 503 }, 1000]]);
  assert.equal(e.status, 'error');
  assert.equal(cs.canSave(e), false);
  assert.match(cs.banner(e, 1000).text, /reports an error/);
  assert.equal(cs.reduce(e, { type: 'ok' }, 2000).status, 'connected');
  for (const status of [400, 404, 409, 413]) assert.equal(cs.reduce(cs.initial, { type: 'fail', status }, 1), cs.initial);
});

test('a failed save keeps its text and says why; only a success clears it', () => {
  let s = cs.saveReduce(undefined, { type: 'edit', text: 'my long comment' });
  s = cs.saveReduce(s, { type: 'submit' });
  assert.equal(s.phase, 'saving');
  s = cs.saveReduce(s, { type: 'fail', message: "Can't reach the review server" });
  assert.deepEqual({ ...s }, { text: 'my long comment', phase: 'failed', error: "Can't reach the review server" });
  s = cs.saveReduce(s, { type: 'submit' });
  assert.equal(s.text, 'my long comment');
  assert.equal(cs.saveReduce(s, { type: 'ok', clear: false }).text, 'my long comment');
  assert.deepEqual({ ...cs.saveReduce(s, { type: 'ok', clear: true }) }, { text: '', phase: 'saved', error: '' });
});

test('the served page carries the state machine before the client; the pinned offsets and banner styles are there', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'conn-'));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
    try {
      const html = await (await fetch(s.url)).text();
      assert.ok(html.indexOf('connectionState') > 0 && html.indexOf('window.connectionState') < html.indexOf("The review server's client script"));
      assert.match(html, /\.rv-conn \{ position: fixed; z-index: 60; top: 0/);
      assert.match(html, /html\.rv-conn-on main h2/);
    } finally {
      await s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('update notice: a plan or code change shows a notice and never decides to reload; the plan wording wins', () => {
  const r = (evs, from = cs.noticeInitial) => evs.reduce((n, ev) => cs.noticeReduce(n, ev), from);
  assert.equal(cs.noticeText(cs.noticeInitial), null);
  assert.equal(cs.updateAction, undefined, 'no automatic-reload decision is left');
  assert.equal(cs.noticeText(r([{ type: 'plan', target: 'v2' }])), 'The plan has changed.');
  assert.equal(cs.noticeText(r([{ type: 'build', target: 'b2' }])), 'The page has been updated. What you have typed is kept when you reload.');
  assert.equal(cs.noticeText(r([{ type: 'build', target: 'b2' }, { type: 'plan', target: 'v2' }])), 'The plan has changed.');
  // dismissed: hidden, and a dismiss with nothing to say changes nothing
  const d = r([{ type: 'plan', target: 'v2' }, { type: 'dismiss' }]);
  assert.equal(cs.noticeText(d), null);
  assert.equal(cs.noticeReduce(cs.noticeInitial, { type: 'dismiss' }), cs.noticeInitial);
  // the same change told again (every state push repeats it) leaves it dismissed
  assert.equal(cs.noticeReduce(d, { type: 'plan', target: 'v2' }), d);
  // a second change brings it back, of either kind
  assert.equal(cs.noticeText(cs.noticeReduce(d, { type: 'plan', target: 'v3' })), 'The plan has changed.');
  assert.equal(cs.noticeText(cs.noticeReduce(d, { type: 'build', target: 'b2' })), 'The plan has changed.');
  // a save sent while out of date brings it back; with nothing out of date a save changes nothing
  assert.equal(cs.noticeText(cs.noticeReduce(d, { type: 'write' })), 'The plan has changed.');
  assert.equal(cs.noticeReduce(cs.noticeInitial, { type: 'write' }), cs.noticeInitial);
});

test('the served client has no automatic-reload path left', () => {
  const client = readFileSync(scriptUrl('review-client.js'), 'utf8');
  for (const gone of ['review-auto-reload', 'autoReload', 'maybeReload', 'updateAction', 'setInterval(function () {\n        if (pendingUpdate']) assert.ok(!client.includes(gone), gone);
  // location.reload is called only from reload(), which only the notice's buttons and the error page call
  assert.equal((client.match(/location\.reload\(/g) || []).length, 1);
  assert.match(client, /'Reload and show changes'/);
});

test('build: editing a client file or a server module changes it; the plan alone does not', async () => {
  const { buildOf, modulesHash, readClient } = await import('review-viewer/build-id.mjs');
  const { mkdtempSync, rmSync, readdirSync, copyFileSync, appendFileSync } = await import('node:fs');
  const src = (await import('node:url')).fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'build-'));
  try {
    // the planner's scripts and the viewer's, side by side
    const viewer = path.dirname((await import('node:url')).fileURLToPath(import.meta.resolve('review-viewer/review-server.mjs')));
    for (const from of [src, viewer]) for (const f of readdirSync(from).filter((n) => /.(mjs|js)$/.test(n))) copyFileSync(path.join(from, f), path.join(dir, f));
    const start = modulesHash(dir);
    const first = buildOf(start, readClient(dir, { 'changes-client.js': path.join(dir, 'changes-client.js') }));
    assert.match(first, /^[A-Za-z0-9_-]{16}$/);
    assert.equal(buildOf(start, readClient(dir, { 'changes-client.js': path.join(dir, 'changes-client.js') })), first, 'stable');
    for (const f of ['item-actions.js', 'thread-view.js', 'changes-client.js', 'connection-state.js']) {
      const before = buildOf(start, readClient(dir, { 'changes-client.js': path.join(dir, 'changes-client.js') }));
      appendFileSync(path.join(dir, f), '//changed');
      assert.notEqual(buildOf(start, readClient(dir, { 'changes-client.js': path.join(dir, 'changes-client.js') })), before, f);
    }
    appendFileSync(path.join(dir, 'page.mjs'), '//changed');
    assert.notEqual(modulesHash(dir), start, 'a server module changed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('state reports the build next to the plan version, and the page carries the same build', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'conn-b-'));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
    try {
      const st = await (await fetch(new URL('/api/state', s.url), { headers: { 'X-Review-Token': s.token } })).json();
      assert.match(st.build, /^[A-Za-z0-9_-]{16}$/);
      assert.ok(st.version);
      const html = await (await fetch(s.url)).text();
      assert.ok(html.includes(`"build":"${st.build}"`));
    } finally {
      await s.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a client file edited while the server runs: the next page and the next state carry the same build', async () => {
  // a copy of the scripts beside the originals (so node_modules still resolves), so no real file is touched
  const here = (await import('node:url')).fileURLToPath(new URL('..', import.meta.url));
  const { copyFileSync, readdirSync, appendFileSync } = await import('node:fs');
  const copy = mkdtempSync(path.join(here, '.build-tmp-'));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'conn-c-'));
  try {
    // and of the viewer's, in viewer/ under it, started with the copied adapter
    const viewer = path.dirname((await import('node:url')).fileURLToPath(import.meta.resolve('review-viewer/review-server.mjs')));
    mkdirSync(path.join(copy, 'viewer'));
    for (const f of readdirSync(here).filter((n) => /.(mjs|js)$/.test(n))) copyFileSync(path.join(here, f), path.join(copy, f));
    for (const f of readdirSync(viewer).filter((n) => /.(mjs|js)$/.test(n))) copyFileSync(path.join(viewer, f), path.join(copy, 'viewer', f));
    const load = async (f) => import((await import('node:url')).pathToFileURL(path.join(copy, f)).href);
    const adapter = (await load('review-adapter.mjs')).default;
    const { startServer: viewerStart } = await load('viewer/review-server.mjs');
    const start = (d, o) => viewerStart(d, { adapter, ...o });
    cpSync(FIXTURE, dir, { recursive: true });
    const s = await start(dir, { out: () => {}, log: () => {}, watchFiles: false });
    try {
      const pair = async () => {
        const html = await (await fetch(s.url)).text();
        const st = await (await fetch(new URL('/api/state', s.url), { headers: { 'X-Review-Token': s.token } })).json();
        return { page: html.match(/"build":"([^"]+)"/)[1], state: st.build, html };
      };
      const one = await pair();
      assert.equal(one.page, one.state);
      appendFileSync(path.join(copy, 'changes-client.js'), '//edited while the server runs');
      const two = await pair();
      assert.notEqual(two.state, one.state, 'the edit changes the build');
      assert.equal(two.page, two.state, 'and the page served next carries that build');
      assert.ok(two.html.includes('edited while the server runs'), 'the page inlines the edited file');
      appendFileSync(path.join(copy, 'viewer', 'item-actions.js'), '//and again');
      const three = await pair();
      assert.equal(three.page, three.state);
      assert.notEqual(three.state, two.state);
    } finally {
      await s.close();
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('revision: the banner while held or unfinished, beside the connection; the notice says what is new or unreadable', () => {
  assert.equal(cs.revisionBanner(null), null);
  assert.equal(cs.revisionBanner({ status: 'holding' }).text, 'The planner is revising the plan. You are seeing the version from before the revision.');
  assert.match(cs.revisionBanner({ status: 'unfinished', reason: 'nothing renewed it for 30 minutes' }).text, /^The planner's revision didn't finish cleanly \(nothing renewed it for 30 minutes\)\. You are seeing the files as they are now/);
  assert.equal(cs.revisionBanner({ status: 'finished', newChecks: [] }), null);
  assert.equal(cs.bannerWith(cs.initial, 0, { status: 'holding' }).tone, 'info');
  const lost = cs.bannerWith(cs.reduce(cs.initial, { type: 'drop' }, 0), 1000, { status: 'holding' });
  assert.match(lost.text, /^Lost contact .* The planner is revising the plan\./);
  assert.equal(lost.tone, 'bad');
  assert.equal(cs.revisionDetail({ status: 'finished', newChecks: [] }), null);
  assert.equal(cs.revisionDetail({ status: 'finished', newChecks: ['a'] }), 'The revised plan has 1 new check result: a');
  const n = cs.noticeReduce(cs.noticeInitial, { type: 'plan', target: 'v2', detail: 'The new version can\'t be shown. x' });
  assert.equal(cs.noticeText(n), 'The plan has changed. The new version can\'t be shown. x');
  assert.equal(cs.noticeReduce(n, { type: 'plan', target: 'v2', detail: 'The new version can\'t be shown. x' }), n);
  assert.equal(cs.noticeText(cs.noticeReduce(n, { type: 'dismiss' })), null);
  assert.equal(cs.noticeText(cs.noticeReduce(n, { type: 'plan', target: 'v2' })), 'The plan has changed.');
});