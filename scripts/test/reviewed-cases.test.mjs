// A "cases reviewed" tick is for the requirement as it read then: once its
// wording or cases change, the tick no longer counts and the page asks again.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { parse } from 'yaml';
import { casesState, readAnswers, readReview, readTicks, stampReviewed } from 'review-viewer/review-files.mjs';
import { casesHash, targetsOf } from '../review-targets.mjs';
import { buildModel } from '../resolve.mjs';
import { startServer } from '../review-server.mjs';
import { query } from './gql.mjs';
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
  return { ...s, log };
}

const REVIEW = '{ review { version answers { target on cases comment casesChanged } } }';
const state = async (s) => {
  const r = await query(s, REVIEW);
  assert.equal(r.errors, null, JSON.stringify(r.errors));
  return r.data.review;
};
// an answer's input, and the mutation's result as { errors, entry }
const answer = (s, input, seenVersion) => query(s, 'mutation($input: AnswerInput!, $seen: String) { answer(input: $input, seenVersion: $seen) { target on cases comment casesChanged } }', { input, ...(seenVersion ? { seen: seenVersion } : {}) });

const entryOf = (st) => st.answers.find((a) => a.on === ON);
// the entry as an answer input: the target, and the fields it holds
const inputOf = ({ on, cases, comment }) => ({ target: `on:${on}`, ...(cases ? { cases } : {}), ...(comment ? { comment } : {}) });
// the entry as the files have it: answers.yaml's, with ticks.yaml's tick joined in (review-viewer v0.21.0)
const fileEntry = (dir) => readReview(path.join(dir, 'review')).find((a) => a.on === ON);
const tickInAnswers = (dir) => readAnswers(path.join(dir, 'review')).some((a) => a.on === ON && (a.cases || a['reviewed-hash']));

// Waits for the server to see a change on disk.
async function until(s, check) {
  for (let i = 0; i < 100; i++) {
    const st = await state(s);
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
    const { version } = await state(s);
    let r = await answer(s, { target: `on:${ON}`, cases: 'reviewed' }, version);
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    assert.match(fileEntry(dir)['reviewed-hash'], /^[\w-]{16}$/);
    assert.equal(readTicks(path.join(dir, 'review')).find((t) => t.on === ON)['reviewed-hash'], fileEntry(dir)['reviewed-hash'], 'in ticks.yaml');
    assert.ok(!tickInAnswers(dir), 'not in answers.yaml');
    assert.equal(fileEntry(dir).seen, undefined, 'the version is not stored');
    assert.equal(entryOf(await state(s)).casesChanged, null);

    // the planner rewords it
    const file = path.join(dir, ...FEATURE);
    writeFileSync(file, readFileSync(file, 'utf8').replace('more than a week', 'more than eight days'));
    const st = await until(s, (x) => x.version !== version);
    assert.equal(entryOf(st).casesChanged, 'changed');
    assert.equal(entryOf(st).cases, 'reviewed', 'the tick stays on file');
    assert.ok(s.log.some((l) => l.includes(`the cases of ${ON} are marked reviewed, but they changed since`)), s.log.join('\n'));

    // a comment saved meanwhile doesn't make the old tick current
    r = await answer(s, inputOf({ ...entryOf(st), comment: 'Why eight?' }));
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    assert.equal(entryOf(await state(s)).casesChanged, 'changed');
    assert.equal(fileEntry(dir).casesChanged, undefined, 'never stored');

    // a tick from a page drawn before the change is refused
    r = await answer(s, { target: `on:${ON}`, cases: 'reviewed', comment: 'Why eight?' }, version);
    assert.equal(r.errors[0].extensions.code, 'CONFLICT');
    assert.match(r.errors[0].message, /changed since this page was drawn/);

    // a tick on the page as it is now counts
    r = await answer(s, { target: `on:${ON}`, cases: 'reviewed', comment: 'Why eight?' }, st.version);
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    assert.equal(entryOf(await state(s)).casesChanged, null);
  } finally {
    await s.close();
  }
});

test('a tick saved before hashes were recorded shows as unrecorded, and unticking clears the hash', async () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'answers.yaml'), `answers:\n  - on: ${ON}\n    cases: reviewed\n`);
  const s = await serve(dir);
  try {
    const st = await state(s);
    assert.equal(entryOf(st).casesChanged, 'unrecorded');
    assert.ok(!tickInAnswers(dir), 'the server moved the old tick out of answers.yaml');
    assert.deepEqual(readTicks(path.join(dir, 'review')), [{ on: ON, cases: 'reviewed' }]);
    let r = await answer(s, { target: `on:${ON}`, cases: 'reviewed' }, st.version);
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    assert.ok(fileEntry(dir)['reviewed-hash']);
    r = await answer(s, { target: `on:${ON}`, comment: 'Not yet.' });
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    assert.deepEqual(fileEntry(dir), { on: ON, comment: 'Not yet.' });
    assert.deepEqual(readTicks(path.join(dir, 'review')), [], 'unticking takes the tick out of ticks.yaml');
  } finally {
    await s.close();
  }
});
