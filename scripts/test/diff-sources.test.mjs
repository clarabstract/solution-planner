import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadSolution } from '../load.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixture');
const FIXTURE_PRES = path.join(HERE, 'fixture-draft-presentation');
const TMP = path.join(HERE, '..', '.diff-tmp');
mkdirSync(TMP, { recursive: true });

// .diff-tmp sits inside the skill's own repository: stop git discovery there,
// for the module under test and for the helpers below.
process.env.GIT_CEILING_DIRECTORIES = TMP;
const { SourceError, listSources, loadStates } = await import('../diff-sources.mjs');

const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
  try {
    if (!readdirSync(TMP).length) rmdirSync(TMP);
  } catch {}
});

let n = 0;
function tempDir(name) {
  const d = path.join(TMP, `${name}-${process.pid}-${n++}`);
  mkdirSync(d, { recursive: true });
  made.push(d);
  return d;
}

const GIT_ENV = { ...process.env, GIT_CEILING_DIRECTORIES: TMP, GIT_TERMINAL_PROMPT: '0' };
const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];

// Mutating git, only ever in a repository this file made under .diff-tmp.
function g(repo, ...args) {
  assert.ok(path.resolve(repo).startsWith(path.resolve(TMP) + path.sep), 'test git runs only under .diff-tmp');
  if (args[0] !== 'init') assert.ok(existsSync(path.join(repo, '.git')), 'test git runs only in its own repository');
  return execFileSync('git', [...ID, ...args], { cwd: repo, env: GIT_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const commit = (repo, msg) => {
  g(repo, 'add', '-A');
  g(repo, 'commit', '-q', '--allow-empty', '-m', msg);
  return g(repo, 'rev-parse', 'HEAD');
};

// A repository with the solution folder at plans/sol (so the prefix matters).
function makeRepo(name, fixture = FIXTURE) {
  const repo = tempDir(name);
  g(repo, 'init', '-q');
  writeFileSync(path.join(repo, 'README.md'), 'root\n');
  const sol = path.join(repo, 'plans', 'sol');
  cpSync(fixture, sol, { recursive: true });
  const first = commit(repo, 'first');
  return { repo, sol, first };
}

const REQ = (title, statement = 'A statement.') =>
  `Feature: ${title}\n  ${statement}\n\n  Scenario: one\n    Given a thing\n    Then it works\n`;
const write = (file, text) => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const ids = (l) => l.sources.map((s) => s.id);
const indexState = (repo) => ({ mtime: statSync(path.join(repo, '.git', 'index')).mtimeMs, lock: existsSync(path.join(repo, '.git', 'index.lock')) });

// ---- listing -------------------------------------------------------------

test('no repository and no drafts: nothing to offer', async () => {
  const dir = tempDir('plain');
  cpSync(FIXTURE_PRES, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'presentation.draft.yaml'));
  const l = await listSources(dir);
  assert.equal(l.repo, false);
  assert.equal(l.custom, false);
  assert.deepEqual(l.sources, []);
  assert.match(l.note, /Not a git repository/);
  await assert.rejects(loadStates(dir, 'uncommitted'), SourceError);
  await assert.rejects(loadStates(dir, 'git:HEAD'), SourceError);
});

test('drafts only: the draft source, naming the drafts that have approved files', async () => {
  const dir = tempDir('drafts');
  cpSync(FIXTURE, dir, { recursive: true });
  const l = await listSources(dir);
  assert.equal(l.repo, false);
  assert.deepEqual(ids(l), ['draft']);
  assert.match(l.sources[0].detail, /remind\.gentler-for-long-standing/);
  assert.doesNotMatch(l.sources[0].detail, /the spec/); // a draft spec with no approved one isn't a pair
  assert.equal(l.note, undefined);
});

test('draft source: old is the approved files, new is loadSolution', async () => {
  const dir = tempDir('drafts');
  cpSync(FIXTURE, dir, { recursive: true });
  write(path.join(dir, 'spec', 'requirements', 'remind', 'brand-new.draft.feature'), REQ('remind.brand-new'));
  const s = await loadStates(dir, 'draft');
  assert.equal(s.id, 'draft');
  assert.equal(s.label, 'Drafts against approved files');
  assert.deepEqual(s.newLoaded, loadSolution(dir));
  const oldG = s.oldLoaded.requirements.get('remind.gentler-for-long-standing');
  const newG = s.newLoaded.requirements.get('remind.gentler-for-long-standing');
  assert.equal(oldG.draft, false);
  assert.equal(newG.draft, true);
  assert.notDeepEqual(oldG.items, newG.items);
  assert.equal(s.oldLoaded.requirements.has('remind.brand-new'), false);
  assert.equal(s.newLoaded.requirements.has('remind.brand-new'), true);
  // No approved spec: the draft stands in on both sides.
  assert.equal(s.oldLoaded.isDraft, true);
  assert.deepEqual(s.oldLoaded.spec, s.newLoaded.spec);
  assert.deepEqual(s.skip, {});
  assert.deepEqual(s.problems, []);
});

test('draft source: presentation and spec drafts against their approved files', async () => {
  const dir = tempDir('drafts-pres');
  cpSync(FIXTURE_PRES, dir, { recursive: true });
  cpSync(path.join(FIXTURE, 'spec', 'solution-spec.draft.yaml'), path.join(dir, 'spec', 'solution-spec.draft.yaml'));
  const l = await listSources(dir);
  assert.match(l.sources[0].detail, /the spec.*the presentation/);
  const s = await loadStates(dir, 'draft');
  assert.equal(s.oldLoaded.presentationDraft, false);
  assert.equal(s.newLoaded.presentationDraft, true);
  assert.notDeepEqual(s.oldLoaded.presentation, s.newLoaded.presentation);
  assert.equal(s.oldLoaded.isDraft, false);
  assert.equal(s.newLoaded.isDraft, true);
  assert.match(s.oldLoaded.specFile, /solution-spec\.yaml$/);
});

test('draft source: an approved spec that does not parse is skipped', async () => {
  const dir = tempDir('drafts-bad');
  cpSync(FIXTURE, dir, { recursive: true });
  write(path.join(dir, 'spec', 'solution-spec.yaml'), 'solution: [unclosed\n');
  const s = await loadStates(dir, 'draft');
  assert.match(s.skip.spec, /Cannot parse the solution spec/);
  assert.deepEqual(s.oldLoaded.spec, s.newLoaded.spec);
  assert.notEqual(s.oldLoaded.spec, s.newLoaded.spec);
  assert.equal(s.problems.length, 1);
});

test('repo, clean tree, one commit: draft first, no git sources but custom', async () => {
  const { sol, repo } = makeRepo('clean');
  const before = indexState(repo);
  const l = await listSources(sol);
  assert.equal(l.repo, true);
  assert.equal(l.custom, true);
  assert.deepEqual(ids(l), ['draft']);
  assert.deepEqual(indexState(repo), before);
});

test('repo without drafts and one commit: a note, custom still offered', async () => {
  const repo = tempDir('nodrafts');
  g(repo, 'init', '-q');
  const sol = path.join(repo, 'plans', 'sol');
  cpSync(FIXTURE_PRES, sol, { recursive: true });
  rmSync(path.join(sol, 'review', 'presentation.draft.yaml'));
  commit(repo, 'first');
  const l = await listSources(sol);
  assert.deepEqual(l.sources, []);
  assert.equal(l.repo, true);
  assert.equal(l.custom, true);
  assert.match(l.note, /git:A\.\.B/);
});

test('uncommitted: offered for changes and untracked files under the folder only', async () => {
  const { repo, sol } = makeRepo('dirty');
  write(path.join(repo, 'README.md'), 'changed\n');
  write(path.join(repo, 'plans', 'sol', 'notes.txt'), 'outside spec/\n');
  write(path.join(sol, 'review', 'index.html'), 'regenerated');
  assert.equal(ids(await listSources(sol)).includes('uncommitted'), false);
  write(path.join(sol, 'spec', 'requirements', 'remind', 'new-one.feature'), REQ('remind.new-one'));
  const l = await listSources(sol);
  assert.deepEqual(ids(l), ['draft', 'uncommitted']);
  assert.match(l.sources[1].detail, /new-one\.feature/);
  assert.equal(l.sources[1].label, 'Uncommitted changes (HEAD → working tree)');
});

test('uncommitted: old is HEAD, new is the working tree', async () => {
  const { sol, repo, first } = makeRepo('dirty2');
  rmSync(path.join(sol, 'spec', 'requirements', 'report', 'what-went-out.feature'));
  write(path.join(sol, 'spec', 'requirements', 'remind', 'new-one.feature'), REQ('remind.new-one'));
  const before = indexState(repo);
  const s = await loadStates(sol, 'uncommitted');
  assert.deepEqual(indexState(repo), before);
  assert.equal(s.oldLabel, first.slice(0, 7));
  assert.equal(s.newLabel, 'Working tree');
  assert.deepEqual(s.newLoaded, loadSolution(sol));
  assert.equal(s.oldLoaded.requirements.has('report.what-went-out'), true);
  assert.equal(s.newLoaded.requirements.has('report.what-went-out'), false);
  assert.equal(s.oldLoaded.requirements.has('remind.new-one'), false);
  // At a commit the loader's rule holds: the draft file stands in.
  assert.equal(s.oldLoaded.requirements.get('remind.gentler-for-long-standing').draft, true);
  assert.deepEqual(s.oldLoaded.spec, s.newLoaded.spec);
  assert.equal(s.oldLoaded.isDraft, true);
  assert.equal(s.oldLoaded.specFile, `${first.slice(0, 7)}:plans/sol/spec/solution-spec.draft.yaml`);
  assert.equal(s.notice, undefined);
  assert.deepEqual(s.skip, {});
});

test('last commit: requirement added and removed between commits; notice when the tree differs', async () => {
  const { repo, sol, first } = makeRepo('last');
  rmSync(path.join(sol, 'spec', 'requirements', 'report', 'what-went-out.feature'));
  write(path.join(sol, 'spec', 'requirements', 'remind', 'added.feature'), REQ('remind.added'));
  const second = commit(repo, 'second');
  const l = await listSources(sol);
  assert.deepEqual(ids(l), ['draft', 'last-commit']);
  assert.equal(l.sources[1].label, `Last commit (${first.slice(0, 7)} → ${second.slice(0, 7)})`);
  assert.equal(l.sources[1].detail, 'second');

  const s = await loadStates(sol, 'last-commit');
  assert.deepEqual([...s.oldLoaded.requirements.keys()].filter((k) => !s.newLoaded.requirements.has(k)), ['report.what-went-out']);
  assert.deepEqual([...s.newLoaded.requirements.keys()].filter((k) => !s.oldLoaded.requirements.has(k)), ['remind.added']);
  assert.equal(s.newLoaded.requirements.get('remind.added').statement, 'A statement.');
  assert.equal(s.notice, undefined);

  write(path.join(sol, 'spec', 'requirements', 'remind', 'added.feature'), REQ('remind.added', 'Changed.'));
  const s2 = await loadStates(sol, 'last-commit');
  assert.match(s2.notice, /working tree/);
  assert.equal(s2.newLoaded.requirements.get('remind.added').statement, 'A statement.');
});

test('since pull: ORIG_HEAD after a reset, and after a merge', async () => {
  const { repo, sol, first } = makeRepo('orig');
  write(path.join(sol, 'spec', 'requirements', 'remind', 'later.feature'), REQ('remind.later'));
  const second = commit(repo, 'second');
  assert.equal(ids(await listSources(sol)).includes('since-pull'), false);
  g(repo, 'reset', '-q', '--hard', first);
  const l = await listSources(sol);
  assert.ok(ids(l).includes('since-pull'));
  assert.equal(l.sources.find((s) => s.id === 'since-pull').label, `Since last pull or merge (${second.slice(0, 7)} → ${first.slice(0, 7)})`);
  const s = await loadStates(sol, 'since-pull');
  assert.equal(s.oldLoaded.requirements.has('remind.later'), true);
  assert.equal(s.newLoaded.requirements.has('remind.later'), false);

  g(repo, 'checkout', '-q', '-b', 'side');
  write(path.join(sol, 'spec', 'requirements', 'remind', 'side.feature'), REQ('remind.side'));
  commit(repo, 'side');
  g(repo, 'checkout', '-q', 'main');
  const beforeMerge = g(repo, 'rev-parse', 'HEAD');
  g(repo, 'merge', '-q', '--no-ff', '--no-edit', 'side');
  const m = await loadStates(sol, 'since-pull');
  assert.equal(m.oldLabel, beforeMerge.slice(0, 7));
  assert.equal(m.oldLoaded.requirements.has('remind.side'), false);
  assert.equal(m.newLoaded.requirements.has('remind.side'), true);
});

test('custom: a single ref against the working tree, and a range', async () => {
  const { repo, sol, first } = makeRepo('custom');
  write(path.join(sol, 'spec', 'requirements', 'remind', 'two.feature'), REQ('remind.two'));
  const second = commit(repo, 'second');
  g(repo, 'tag', 'v1', first);
  write(path.join(sol, 'spec', 'requirements', 'remind', 'three.feature'), REQ('remind.three'));
  commit(repo, 'third');

  const one = await loadStates(sol, 'git:v1');
  assert.equal(one.label, `${first.slice(0, 7)} → working tree`);
  assert.equal(one.oldLoaded.requirements.has('remind.two'), false);
  assert.deepEqual(one.newLoaded, loadSolution(sol));

  const range = await loadStates(sol, `git:v1..${second}`);
  assert.equal(range.label, `${first.slice(0, 7)} → ${second.slice(0, 7)}`);
  assert.equal(range.newLabel, second.slice(0, 7));
  assert.equal(range.newLoaded.requirements.has('remind.two'), true);
  assert.equal(range.newLoaded.requirements.has('remind.three'), false);
  assert.match(range.notice, /working tree/); // the tree has three.feature, B doesn't

  const tilde = await loadStates(sol, 'git:HEAD~2..HEAD^');
  assert.equal(tilde.oldLabel, first.slice(0, 7));
  assert.equal(tilde.newLabel, second.slice(0, 7));
});

test('an old spec or requirement that does not parse at a commit', async () => {
  const { repo, sol } = makeRepo('broken');
  write(path.join(sol, 'spec', 'solution-spec.draft.yaml'), 'solution: [unclosed\n');
  write(path.join(sol, 'review', 'presentation.yaml'), '- a list, not a mapping\n');
  write(path.join(sol, 'spec', 'requirements', 'remind', 'after-a-week.feature'), 'not gherkin at all\n');
  commit(repo, 'broken');
  const ok = path.join(sol, 'spec', 'solution-spec.draft.yaml');
  cpSync(path.join(FIXTURE, 'spec', 'solution-spec.draft.yaml'), ok);
  cpSync(path.join(FIXTURE, 'review', 'presentation.yaml'), path.join(sol, 'review', 'presentation.yaml'));
  cpSync(path.join(FIXTURE, 'spec', 'requirements', 'remind', 'after-a-week.feature'), path.join(sol, 'spec', 'requirements', 'remind', 'after-a-week.feature'));
  commit(repo, 'fixed');

  const s = await loadStates(sol, 'last-commit');
  assert.match(s.skip.spec, /Cannot parse the solution spec/);
  assert.match(s.skip.presentation, /not a YAML mapping/);
  assert.deepEqual(s.oldLoaded.spec, s.newLoaded.spec);
  assert.deepEqual(s.oldLoaded.presentation, s.newLoaded.presentation);
  assert.ok(s.oldLoaded.requirements.get('remind.after-a-week').error);
  assert.equal(s.newLoaded.requirements.get('remind.after-a-week').error, null);
  assert.equal(s.problems.length, 3);

  // A broken new side is refused.
  await assert.rejects(loadStates(sol, 'git:HEAD..HEAD~1'), (e) => e instanceof SourceError && /can't be compared/.test(e.message));
});

test('an old commit without the folder: skip with a reason', async () => {
  const repo = tempDir('nofolder');
  g(repo, 'init', '-q');
  write(path.join(repo, 'README.md'), 'root\n');
  const root = commit(repo, 'root');
  const sol = path.join(repo, 'plans', 'sol');
  cpSync(FIXTURE, sol, { recursive: true });
  commit(repo, 'add plan');
  const s = await loadStates(sol, 'last-commit');
  assert.equal(s.oldLabel, root.slice(0, 7));
  assert.match(s.skip.spec, /has no solution spec/);
  assert.match(s.skip.presentation, /has no presentation/);
  assert.equal(s.oldLoaded.requirements.size, 0);
  assert.equal(s.problems.length, 2);
});

test('nothing outside the solution folder is read from a commit', async () => {
  const { repo, sol } = makeRepo('planted');
  write(path.join(repo, 'spec', 'requirements', 'remind', 'planted-root.feature'), REQ('remind.planted-root'));
  write(path.join(repo, 'plans', 'sol-evil', 'spec', 'requirements', 'remind', 'planted-sibling.feature'), REQ('remind.planted-sibling'));
  write(path.join(repo, 'plans', 'spec', 'requirements', 'remind', 'planted-parent.feature'), REQ('remind.planted-parent'));
  write(path.join(sol, 'spec', 'requirements', 'remind', 'deeper', 'planted-deep.feature'), REQ('remind.planted-deep'));
  write(path.join(sol, 'spec', 'requirements', 'Bad Name', 'planted-space.feature'), REQ('x.planted-space'));
  write(path.join(sol, 'spec', 'requirements', 'remind', 'not-a-feature.txt'), 'x');
  write(path.join(sol, 'review', 'other.yaml'), 'a: 1\n');
  commit(repo, 'planted');
  const s = await loadStates(sol, 'git:HEAD');
  const keys = [...s.oldLoaded.requirements.keys()];
  assert.deepEqual(keys, [...loadSolution(path.join(HERE, 'fixture')).requirements.keys()]);
  assert.ok(keys.every((k) => !k.includes('planted')));
});

test('hostile and bad refs are refused before git sees them, or fail the commit check', async () => {
  const { repo, sol } = makeRepo('hostile');
  const tree = g(repo, 'rev-parse', 'HEAD^{tree}');
  const blob = g(repo, 'rev-parse', 'HEAD:README.md');
  const before = indexState(repo);
  const bad = [
    'git:--output=x', 'git:-p', 'git:HEAD:../../etc', 'git:HEAD;rm -rf', 'git:$(whoami)', 'git:a b', 'git:HEAD...main',
    'git:..HEAD', 'git:HEAD..', 'git:@{-1}', 'git:HEAD@{1}', 'git:no-such-branch', `git:${'a'.repeat(300)}`, 'git:HEAD\\..\\x',
    'git:plans\\sol', 'git:HEAD^{tree}', `git:${tree}`, `git:${blob}`, 'git:HEAD\n', 'git:HEAD\u0000', 'git:a..b..c', 'git:',
    'git:HEAD..--output=y', 'nonsense', '', 'git:HEAD~1', // HEAD~1 doesn't exist with one commit
  ];
  for (const id of bad) {
    await assert.rejects(loadStates(sol, id), SourceError, `should refuse ${JSON.stringify(id)}`);
  }
  await assert.rejects(loadStates(sol, `git:${tree}`), /isn't a commit/);
  await assert.rejects(loadStates(sol, 'git:no-such-branch'), /no commit named "no-such-branch"/);
  await assert.rejects(loadStates(sol, 'last-commit'), /no commit before HEAD/);
  await assert.rejects(loadStates(sol, 'since-pull'), /ORIG_HEAD/);
  for (const f of ['x', 'y']) {
    assert.equal(existsSync(path.join(repo, f)), false);
    assert.equal(existsSync(path.join(sol, f)), false);
  }
  assert.deepEqual(indexState(repo), before);
});

test('listing and loading every source leaves the index alone', async () => {
  const { repo, sol } = makeRepo('index');
  write(path.join(sol, 'spec', 'requirements', 'remind', 'two.feature'), REQ('remind.two'));
  commit(repo, 'second');
  write(path.join(sol, 'spec', 'requirements', 'remind', 'two.feature'), REQ('remind.two', 'Edited.'));
  // Make the index's stat data stale, so a refreshing command would want to rewrite it.
  const touched = path.join(sol, 'review', 'presentation.yaml');
  const t = new Date(Date.now() + 5000);
  execFileSync(process.execPath, ['-e', `require('fs').utimesSync(${JSON.stringify(touched)}, new Date(${t.getTime()}), new Date(${t.getTime()}))`]);
  const before = indexState(repo);
  const l = await listSources(sol);
  for (const s of l.sources) await loadStates(sol, s.id);
  await loadStates(sol, 'git:HEAD~1..HEAD');
  assert.deepEqual(indexState(repo), before);
  assert.equal(existsSync(path.join(repo, '.git', 'index.lock')), false);
});
