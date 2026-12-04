// A "cases reviewed" tick is for the requirement as it read then: once its
// wording or cases change, the tick no longer counts and the page asks again.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { parse } from 'yaml';
import { casesState, stampReviewed } from 'review-viewer/review-files.mjs';
import { casesHash, targetsOf } from '../review-targets.mjs';
import { buildModel } from '../resolve.mjs';
import { startServer } from '../review-server.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

const ON = 'requirements.remind.after-a-week';
const FEATURE = ['spec', 'requirements', 'remind', 'after-a-week.feature'];
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'reviewed-cases-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}

async function serve(dir) {
  const log = [];
  const s = await startServer(dir, { out: () => {}, log: (l) => log.push(l) });
  const api = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${s.port}${p}`, {
      method,
      headers: { 'X-Review-Token': s.token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { ...s, log, api };
}

const entryOf = (state) => state.answers.find((a) => a.on === ON);
const fileEntry = (dir) => parse(readFileSync(path.join(dir, 'review', 'answers.yaml'), 'utf8')).answers.find((a) => a.on === ON);

// Waits for the server to see a change on disk.
async function until(s, check) {
  for (let i = 0; i < 100; i++) {
    const st = (await s.api('GET', '/api/state')).body;
    if (check(st)) return st;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('the server never saw the change');
}

// ---- The hash ---------------------------------------------------------------

test('the hash follows the wording and the cases, not the level', () => {
  const base = casesHash(buildModel(fixtureLoaded()), ON);
  assert.match(base, /^[\w-]{16}$/);
  const edit = (fn) => {
    const loaded = fixtureLoaded();
    fn(loaded.requirements.get('remind.after-a-week'));
    return casesHash(buildModel(loaded), ON);
  };
  assert.notEqual(edit((r) => { r.statement += ' Even on a holiday.'; }), base, 'statement');
  assert.notEqual(edit((r) => { r.title += '!'; }), base, 'title');
  assert.notEqual(edit((r) => { r.background = []; }), base, 'background');
  assert.notEqual(edit((r) => { r.items[0].steps[0].text += ' again'; }), base, 'a step');
  assert.notEqual(edit((r) => { r.items.pop(); }), base, 'a case removed');
  assert.equal(edit((r) => { r.tags = ['@whatever']; }), base, 'tags');
  const rated = fixtureLoaded();
  rated.presentation.attention = [...(rated.presentation.attention ?? []), { on: ON, level: 'low', why: 'x' }];
  assert.equal(casesHash(buildModel(rated), ON), base, 'attention level');
  assert.equal(casesHash(buildModel(fixtureLoaded()), 'requirements.remind.nothing-here'), null);
});

test('a fresh tick records the hash; other saves keep the one on file; no tick, no hash', () => {
  const m = buildModel(fixtureLoaded());
  const T = targetsOf(m);
  const now = casesHash(m, ON);
  const fresh = stampReviewed(T, [], { on: ON, cases: 'reviewed' }, { fresh: true });
  assert.equal(fresh['reviewed-hash'], now);
  const onFile = [{ on: ON, cases: 'reviewed', 'reviewed-hash': 'old-hash-0000000' }];
  assert.equal(stampReviewed(T, onFile, { on: ON, cases: 'reviewed', comment: 'c' })['reviewed-hash'], 'old-hash-0000000');
  assert.equal(stampReviewed(T, onFile, { on: ON, comment: 'c' })['reviewed-hash'], undefined);
  assert.equal(stampReviewed(T, [], { on: ON, cases: 'reviewed', 'reviewed-hash': now })['reviewed-hash'], undefined, 'never taken from the page');
  assert.equal(casesState(T, fresh), null);
  assert.equal(casesState(T, onFile[0]), 'changed');
  assert.equal(casesState(T, { on: ON, cases: 'reviewed' }), 'unrecorded');
  assert.equal(casesState(T, { on: ON, comment: 'c' }), null);
});

// ---- Through the server -------------------------------------------------------

test('a tick made on the page, then the requirement reworded: the page shows it as changed, and a new tick counts again', async () => {
  const dir = copyFixture();
  const s = await serve(dir);
  try {
    const { version } = (await s.api('GET', '/api/state')).body;
    let r = await s.api('POST', '/api/answer', { on: ON, cases: 'reviewed', seen: version });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.match(fileEntry(dir)['reviewed-hash'], /^[\w-]{16}$/);
    assert.equal(fileEntry(dir).seen, undefined, 'the version is not stored');
    assert.equal(entryOf((await s.api('GET', '/api/state')).body).casesChanged, undefined);

    // the planner rewords it
    const file = path.join(dir, ...FEATURE);
    writeFileSync(file, readFileSync(file, 'utf8').replace('more than a week', 'more than eight days'));
    const st = await until(s, (x) => x.version !== version);
    assert.equal(entryOf(st).casesChanged, 'changed');
    assert.equal(entryOf(st).cases, 'reviewed', 'the tick stays on file');
    assert.ok(s.log.some((l) => l.includes(`the cases of ${ON} are marked reviewed, but they changed since`)), s.log.join('\n'));

    // a comment saved meanwhile doesn't make the old tick current
    r = await s.api('POST', '/api/answer', { ...entryOf(st), comment: 'Why eight?' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(entryOf((await s.api('GET', '/api/state')).body).casesChanged, 'changed');
    assert.equal(fileEntry(dir).casesChanged, undefined, 'never stored');

    // a tick from a page drawn before the change is refused
    r = await s.api('POST', '/api/answer', { on: ON, cases: 'reviewed', comment: 'Why eight?', seen: version });
    assert.equal(r.status, 409);
    assert.match(r.body.error, /changed since this page was drawn/);

    // a tick on the page as it is now counts
    r = await s.api('POST', '/api/answer', { on: ON, cases: 'reviewed', comment: 'Why eight?', seen: st.version });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(entryOf((await s.api('GET', '/api/state')).body).casesChanged, undefined);
  } finally {
    await s.close();
  }
});

test('a tick saved before hashes were recorded shows as unrecorded, and unticking clears the hash', async () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'answers.yaml'), `answers:\n  - on: ${ON}\n    cases: reviewed\n`);
  const s = await serve(dir);
  try {
    const st = (await s.api('GET', '/api/state')).body;
    assert.equal(entryOf(st).casesChanged, 'unrecorded');
    let r = await s.api('POST', '/api/answer', { on: ON, cases: 'reviewed', seen: st.version });
    assert.equal(r.status, 200);
    assert.ok(fileEntry(dir)['reviewed-hash']);
    r = await s.api('POST', '/api/answer', { on: ON, comment: 'Not yet.' });
    assert.equal(r.status, 200);
    assert.deepEqual(fileEntry(dir), { on: ON, comment: 'Not yet.' });
  } finally {
    await s.close();
  }
});
