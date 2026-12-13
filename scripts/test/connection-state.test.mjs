// The build the served page and the state report together: the planner's own
// client file and the viewer's bundle both count towards it.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { startServer } from '../review-server.mjs';
import { FIXTURE } from './helpers.mjs';

test('build: editing a client file or a server module changes it; the plan alone does not', async () => {
  const { buildOf, modulesHash, readClient } = await import('review-viewer/build-id.mjs');
  const { mkdtempSync, rmSync, readdirSync, copyFileSync, appendFileSync } = await import('node:fs');
  const src = (await import('node:url')).fileURLToPath(new URL('..', import.meta.url));
  const dir = mkdtempSync(path.join(os.tmpdir(), 'build-'));
  try {
    // the planner's scripts and the viewer's, side by side
    const viewer = path.dirname((await import('node:url')).fileURLToPath(import.meta.resolve('review-viewer/review-server.mjs')));
    for (const from of [src, viewer]) for (const f of readdirSync(from).filter((n) => /.(mjs|js)$/.test(n))) copyFileSync(path.join(from, f), path.join(dir, f));
    mkdirSync(path.join(dir, 'build'));
    copyFileSync(path.join(viewer, 'build', 'client.js'), path.join(dir, 'build', 'client.js'));
    const start = modulesHash(dir);
    const first = buildOf(start, readClient(dir, { 'changes-client.js': path.join(dir, 'changes-client.js') }));
    assert.match(first, /^[A-Za-z0-9_-]{16}$/);
    assert.equal(buildOf(start, readClient(dir, { 'changes-client.js': path.join(dir, 'changes-client.js') })), first, 'stable');
    for (const f of ['build/client.js', 'changes-client.js']) {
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
    for (const f of readdirSync(here).filter((n) => /.(mjs|js)$/.test(n))) copyFileSync(path.join(here, f), path.join(copy, f));
    cpSync(viewer, path.join(copy, 'viewer'), { recursive: true });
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
      appendFileSync(path.join(copy, 'viewer', 'build', 'client.js'), '//and again');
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
