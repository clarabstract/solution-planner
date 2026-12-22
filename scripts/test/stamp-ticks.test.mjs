import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixture');
const TMP = path.join(HERE, '..', '.stamp-tmp');
mkdirSync(TMP, { recursive: true });
process.env.GIT_CEILING_DIRECTORIES = TMP;
const { stampLegacyTicks } = await import('../stamp-ticks.mjs');
const { loadSolution } = await import('../load.mjs');
const { casesState, readAnswers, readReview, readTicks } = await import('review-viewer/review-files.mjs');

const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
  try { if (!readdirSync(TMP).length) rmdirSync(TMP); } catch {}
});

const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];
const g = (repo, ...args) => execFileSync('git', [...ID, ...args], {
  cwd: repo, env: { ...process.env, GIT_CEILING_DIRECTORIES: TMP }, encoding: 'utf8',
}).trim();

const req = (dir, key) => path.join(dir, 'spec', 'requirements', ...key.split('.')) + '.feature';
const { buildModel } = await import('../resolve.mjs');
const { targetsOf } = await import('../review-targets.mjs');
const model = (dir) => targetsOf(buildModel(loadSolution(dir)));

// Three ticks saved before hashes were recorded. One requirement's wording
// changes in a later commit, the other's doesn't; a third is added after.
// `where` is the file they were saved in: answers.yaml (a page before
// review-viewer v0.21.0) or ticks.yaml.
function setUp(where = 'answers') {
  const dir = path.join(TMP, `ticks-${process.pid}-${made.length}`);
  made.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  g(dir, 'init', '-q');
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'approved');
  const ticked = g(dir, 'rev-parse', 'HEAD');
  appendFileSync(req(dir, 'remind.after-a-week'), '\nExample: added later\nGiven an invoice\nWhen the round runs\nThen nothing\n');
  writeFileSync(req(dir, 'remind.brand-new'), 'Feature: remind.brand-new\n\nA new rule.\n\nExample:\nGiven x\nWhen y\nThen z\n');
  g(dir, 'add', '-A');
  g(dir, 'commit', '-q', '-m', 'revised');
  const revised = g(dir, 'rev-parse', 'HEAD');
  mkdirSync(path.join(dir, 'review'), { recursive: true });
  writeFileSync(path.join(dir, 'review', `${where}.yaml`), stringify({ [where]: [
    { on: 'requirements.remind.after-a-week', cases: 'reviewed' },
    { on: 'requirements.remind.at-most-weekly', cases: 'reviewed' },
    { on: 'requirements.remind.brand-new', cases: 'reviewed' },
  ] }));
  return { dir, ticked, revised };
}

// the ticks as the server has them: answers.yaml's entries with ticks.yaml's joined in
const states = (dir) => Object.fromEntries(readReview(path.join(dir, 'review'))
  .map((e) => [e.on, casesState(model(dir), e)]));
const fileText = (dir, f) => { const p = path.join(dir, 'review', f); return existsSync(p) ? readFileSync(p, 'utf8') : null; };

test('without a hash every tick counts as unrecorded', () => {
  const { dir } = setUp('ticks');
  assert.deepEqual(Object.values(states(dir)), ['unrecorded', 'unrecorded', 'unrecorded']);
});

test('ticks in ticks.yaml are stamped there, and answers.yaml is not made', async () => {
  const { dir, ticked } = setUp('ticks');
  const { stamped } = await stampLegacyTicks(dir, [ticked]);
  assert.equal(stamped.length, 2);
  assert.equal(readTicks(path.join(dir, 'review')).filter((t) => t['reviewed-hash']).length, 2);
  assert.equal(fileText(dir, 'answers.yaml'), null);
  assert.equal(states(dir)['requirements.remind.at-most-weekly'], null);
});

test('ticks an older page left in answers.yaml are moved to ticks.yaml and stamped there', async () => {
  const { dir, ticked } = setUp('answers');
  await stampLegacyTicks(dir, [ticked]);
  assert.ok(!readAnswers(path.join(dir, 'review')).some((e) => e.cases), 'no tick left in answers.yaml');
  assert.deepEqual(readTicks(path.join(dir, 'review')).map((t) => [t.on, Boolean(t['reviewed-hash'])]), [
    ['requirements.remind.after-a-week', true],
    ['requirements.remind.at-most-weekly', true],
    ['requirements.remind.brand-new', false],
  ]);
});

test('stamping at the commit reviewed keeps unchanged ticks and flags the changed one', async () => {
  const { dir, ticked } = setUp();
  const { stamped, left } = await stampLegacyTicks(dir, [ticked]);
  assert.equal(stamped.length, 2);
  assert.deepEqual(left, ['requirements.remind.brand-new']);
  assert.deepEqual(states(dir), {
    'requirements.remind.after-a-week': 'changed',
    'requirements.remind.at-most-weekly': null,
    'requirements.remind.brand-new': 'unrecorded',
  });
});

test('a later commit is used only for a requirement the earlier one lacks', async () => {
  const { dir, ticked, revised } = setUp();
  await stampLegacyTicks(dir, [ticked, revised]);
  const s = states(dir);
  assert.equal(s['requirements.remind.after-a-week'], 'changed');
  assert.equal(s['requirements.remind.brand-new'], null);
});

test('a hash already on file is never replaced, and a dry run writes nothing', async () => {
  const { dir, ticked, revised } = setUp();
  await stampLegacyTicks(dir, [ticked]);
  const before = [fileText(dir, 'answers.yaml'), fileText(dir, 'ticks.yaml')];
  const { stamped } = await stampLegacyTicks(dir, [revised], { write: false });
  assert.deepEqual(stamped.map((x) => x.on), ['requirements.remind.brand-new']);
  assert.deepEqual([fileText(dir, 'answers.yaml'), fileText(dir, 'ticks.yaml')], before);
});

test('a dry run sees ticks still in answers.yaml without moving them', async () => {
  const { dir, ticked } = setUp('answers');
  const before = [fileText(dir, 'answers.yaml'), fileText(dir, 'ticks.yaml')];
  const { stamped, left } = await stampLegacyTicks(dir, [ticked], { write: false });
  assert.equal(stamped.length, 2);
  assert.deepEqual(left, ['requirements.remind.brand-new']);
  assert.deepEqual([fileText(dir, 'answers.yaml'), fileText(dir, 'ticks.yaml')], before);
});
