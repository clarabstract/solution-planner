import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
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
const { casesState, readAnswers } = await import('review-viewer/review-files.mjs');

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

// Two ticks saved before hashes were recorded. One requirement's wording
// changes in a later commit, the other's doesn't; a third is added after.
function setUp() {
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
  writeFileSync(path.join(dir, 'review', 'answers.yaml'), stringify({ answers: [
    { on: 'requirements.remind.after-a-week', cases: 'reviewed' },
    { on: 'requirements.remind.at-most-weekly', cases: 'reviewed' },
    { on: 'requirements.remind.brand-new', cases: 'reviewed' },
  ] }));
  return { dir, ticked, revised };
}

const states = (dir) => Object.fromEntries(readAnswers(path.join(dir, 'review'))
  .map((e) => [e.on, casesState(model(dir), e)]));

test('without a hash every tick counts as unrecorded', () => {
  const { dir } = setUp();
  assert.deepEqual(Object.values(states(dir)), ['unrecorded', 'unrecorded', 'unrecorded']);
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
  const before = readAnswers(path.join(dir, 'review'));
  const { stamped } = await stampLegacyTicks(dir, [revised], { write: false });
  assert.deepEqual(stamped.map((x) => x.on), ['requirements.remind.brand-new']);
  assert.deepEqual(readAnswers(path.join(dir, 'review')), before);
});
