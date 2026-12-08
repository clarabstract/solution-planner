// The server's token lasts across restarts (review/server-token), can be given
// or renewed, and a stale running-marker never fools `watch`.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { startServer } from '../review-server.mjs';
import { WatchError, readServerFile } from 'review-viewer/review-watch.mjs';
import { FIXTURE } from './helpers.mjs';

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
function copy() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'token-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  return dir;
}
const start = async (dir, opts = {}) => {
  const logs = [];
  const s = await startServer(dir, { out: () => {}, log: (l) => logs.push(l), watchFiles: false, serverFile: true, ...opts });
  return { s, logs };
};
const status = async (s, token) => (await fetch(new URL('/api/state', s.url), { headers: { 'X-Review-Token': token } })).status;
const tokenFile = (dir) => path.join(dir, 'review', 'server-token');
const hasNote = (logs, word) => logs.some((l) => l.startsWith('Token: ') && l.includes(word));

test('a restart reuses the token, and says so', async () => {
  const dir = copy();
  const a = await start(dir);
  const first = a.s.token;
  try {
    assert.ok(hasNote(a.logs, 'new'), 'the fixture must not hold a token already (see fixture-clean.test.mjs)');
    assert.equal(readFileSync(tokenFile(dir), 'utf8').trim(), first);
  } finally {
    await a.s.close();
  }
  assert.ok(existsSync(tokenFile(dir)), 'the token survives a stop');
  assert.ok(!existsSync(path.join(dir, 'review', 'server.json')), 'the running-marker does not');
  const b = await start(dir);
  try {
    assert.equal(b.s.token, first);
    assert.ok(hasNote(b.logs, 'reused'));
    assert.match(b.s.url, new RegExp(`token=${first}$`));
    assert.equal(await status(b.s, first), 200);
  } finally {
    await b.s.close();
  }
});

test('--new-token makes a fresh one, and the old one gets 403', async () => {
  const dir = copy();
  const a = await start(dir);
  const old = a.s.token;
  await a.s.close();
  const b = await start(dir, { newToken: true });
  try {
    assert.notEqual(b.s.token, old);
    assert.ok(hasNote(b.logs, 'new'));
    assert.equal(await status(b.s, old), 403);
    assert.equal(await status(b.s, b.s.token), 200);
    assert.equal(readFileSync(tokenFile(dir), 'utf8').trim(), b.s.token);
  } finally {
    await b.s.close();
  }
});

test('--token is honoured and kept for the next run; a bad one is refused', async () => {
  const dir = copy();
  const given = 'a-given-token_0123456789ABCDEF';
  const a = await start(dir, { token: given });
  try {
    assert.equal(a.s.token, given);
    assert.ok(hasNote(a.logs, 'given'));
    assert.equal(await status(a.s, given), 200);
  } finally {
    await a.s.close();
  }
  const b = await start(dir);
  assert.equal(b.s.token, given);
  await b.s.close();
  for (const bad of ['short', 'has spaces in it but is long enough', 'sneaky/../path/is-long-enough-xyz', 'ünicode-is-not-url-safe-0123456789']) {
    await assert.rejects(() => start(dir, { token: bad }), /--token must be/, bad);
  }
  await assert.rejects(() => start(dir, { token: given, newToken: true }), /can not be used together/);
  assert.equal(readFileSync(tokenFile(dir), 'utf8').trim(), given, 'a refused start leaves the stored token alone');
});

test('a damaged token file is replaced, not trusted', async () => {
  const dir = copy();
  await (await start(dir)).s.close();
  writeFileSync(tokenFile(dir), 'x\n');
  const b = await start(dir);
  try {
    assert.ok(b.s.token.length >= 24);
    assert.ok(hasNote(b.logs, 'new'));
  } finally {
    await b.s.close();
  }
});

test('a stale running-marker does not fool watch; a live one does not get removed by another stop', async () => {
  const dir = copy();
  await (await start(dir)).s.close();
  // a server that crashed: its marker is left behind, with a pid that is gone
  writeFileSync(path.join(dir, 'review', 'server.json'), JSON.stringify({ port: 1, token: readFileSync(tokenFile(dir), 'utf8').trim(), pid: 2 ** 22 - 3 }));
  assert.throws(() => readServerFile(dir), (e) => e instanceof WatchError && /no longer running/.test(e.message));
  // a new server replaces it with its own
  const b = await start(dir);
  try {
    assert.equal(readServerFile(dir).port, b.s.port);
  } finally {
    await b.s.close();
  }
  assert.throws(() => readServerFile(dir), WatchError);
});
