// What a solution folder's records say reaches git only when no open finding
// is about it and somebody has read it. Each test runs the script as an agent
// would, on a made-up plan in a git repository of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';

const SCRIPT = fileURLToPath(new URL('../commit-records.mjs', import.meta.url));
const IGNORE = fs.readFileSync(new URL('../../assets/solution-folder/.gitignore', import.meta.url), 'utf8');
const PROVENANCE = 'review/provenance.yaml';
const ANSWERS = 'review/answers.yaml';
const RATINGS = 'review/attention.json';
const TICKS = 'review/ticks.yaml';
const SHOWN = 'review/shown-words.yaml';
const NO_FINDINGS = 'findings: []\n';

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();
const run = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, dir, ...args], { encoding: 'utf8' });
const inGit = (dir, file) => git(dir, 'show', `HEAD:./${file}`);
const history = (dir) => git(dir, 'log', '-p', '--all');

function write(dir, file, content) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), typeof content === 'string' ? content : file.endsWith('.json') ? JSON.stringify(content, null, 2) : stringify(content));
}

function plan(t, files = {}, { ignore = IGNORE } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-records-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, 'init', '-q');
  for (const [k, v] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git(dir, 'config', k, v);
  write(dir, '.gitignore', ignore);
  write(dir, 'spec/solution-spec.yaml', 'solution: x\n');
  git(dir, 'add', '-f', '.gitignore', 'spec');
  git(dir, 'commit', '-q', '-m', 'Plan');
  for (const [file, content] of Object.entries(files)) write(dir, file, content);
  return dir;
}

// shows the words and commits them, as when no finding is open
function commitAll(dir) {
  assert.equal(run(dir, '--show-verdicts').status, 0);
  const r = run(dir, '--with-text');
  assert.equal(r.status, 0, r.stderr);
  return r;
}

test('entries with no written words are committed at once', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { 'requirements.book.confirm': { origin: 'own' } },
    [ANSWERS]: { answers: [{ note: 'one', verdict: 'accept' }] },
    [TICKS]: { ticks: [{ on: 'requirements.book.confirm', cases: 'reviewed', 'reviewed-at': '2026-12-01T10:00:00.000Z', 'reviewed-hash': 'abc' }] },
    'review/questions.yaml': 'questions: []\n',
    'findings/.keep': '',
  });
  const r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^COMMITTED \w+ review\/provenance\.yaml review\/answers\.yaml review\/ticks\.yaml\n$/);
  assert.match(git(dir, 'log', '-1', '--format=%s'), /plan came from/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(run(dir).stdout, 'UNCHANGED\n');
});

test('written words wait until they are shown, then are committed as shown', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { 'requirements.book.confirm': { origin: 'told', quote: 'QUOTED words', date: '2026-12-01' }, 'requirements.book.list': { origin: 'own' } },
    [RATINGS]: { version: 1, reviewer: 'someone', items: { 'requirements.book.confirm': { factors: { impact: { value: 'high', why: 'REASON given' } }, level: 'review' } } },
    [ANSWERS]: { answers: [{ note: 'one', verdict: 'overrule', comment: 'COMMENTED here' }, { note: 'two', verdict: 'accept' }] },
  });
  let r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml 1 entry \(nobody has read .*--show-verdicts.*--with-text\)$/m);
  assert.doesNotMatch(r.stdout + r.stderr, /QUOTED|REASON|COMMENTED/);
  assert.deepEqual(parse(inGit(dir, PROVENANCE)), { 'requirements.book.list': { origin: 'own' } });
  assert.deepEqual(parse(inGit(dir, ANSWERS)).answers, [{ note: 'two', verdict: 'accept' }]);

  // not shown yet, so --with-text alone lets nothing through
  assert.match(run(dir, '--with-text').stdout, /^HELD .*nobody has read/m);
  const before = git(dir, 'rev-parse', 'HEAD');
  r = run(dir, '--show-verdicts');
  for (const word of [/QUOTED/, /REASON/, /COMMENTED/]) assert.match(r.stdout, word);
  assert.match(r.stdout, /^SHOWN review\/shown-words\.yaml \(nothing was committed\)$/m);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  assert.doesNotMatch(git(dir, 'status', '--porcelain'), /shown-words/);
  // showing them isn't a go-ahead by itself
  assert.match(run(dir).stdout, /^HELD .*nobody has read/m);

  // changed since they were shown: that one waits again
  write(dir, ANSWERS, { answers: [{ note: 'one', verdict: 'overrule', comment: 'EDITED since' }, { note: 'two', verdict: 'accept' }] });
  r = run(dir, '--with-text');
  assert.match(r.stdout, /^HELD review\/answers\.yaml 1 entry/m);
  assert.match(inGit(dir, PROVENANCE), /QUOTED/);
  assert.match(inGit(dir, RATINGS), /REASON/);
  assert.doesNotMatch(history(dir), /EDITED|COMMENTED/);
  commitAll(dir);
  assert.match(inGit(dir, ANSWERS), /EDITED/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
  assert.equal(fs.existsSync(path.join(dir, SHOWN)), false);
});

test('an entry taken out of the shown words is not committed with the rest', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'PRIVATE' }, 'notes.b': { origin: 'own', background: 'fine' } },
  });
  run(dir, '--show-verdicts');
  const shown = parse(fs.readFileSync(path.join(dir, SHOWN), 'utf8'));
  delete shown[PROVENANCE]['notes.a'];
  write(dir, SHOWN, shown);
  assert.match(run(dir, '--with-text').stdout, /^HELD review\/provenance\.yaml 1 entry/m);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.b']);
});

test('what an open finding names is held in every record, and git keeps the last committed version', (t) => {
  const item = 'requirements.book.confirm';
  const rating = (why) => ({ version: 1, items: { [item]: { factors: { impact: { value: 'high', why } } } } });
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { [item]: { origin: 'told', quote: 'BEFORE it' } },
    [RATINGS]: rating('BEFORE it'),
    [ANSWERS]: { answers: [{ on: item, comment: 'BEFORE it' }] },
    [TICKS]: { ticks: [{ on: item, cases: 'reviewed', 'reviewed-hash': 'old' }] },
  });
  commitAll(dir);
  write(dir, 'findings/hole.md', `It names \`${item}\`.\n`);
  write(dir, PROVENANCE, { [item]: { origin: 'told', quote: 'WEAKNESS now' }, 'solution-spec.components.other': { origin: 'own' } });
  write(dir, RATINGS, rating('WEAKNESS now'));
  write(dir, ANSWERS, { answers: [{ on: item, comment: 'WEAKNESS now' }, { note: 'free', verdict: 'accept' }] });
  write(dir, TICKS, { ticks: [{ on: item, cases: 'reviewed', 'reviewed-hash': 'new' }] });
  const shown = run(dir, '--show-verdicts');
  assert.doesNotMatch(shown.stdout, /WEAKNESS/);
  const r = run(dir, '--with-text');
  assert.equal(r.status, 0, r.stderr);
  for (const [file, name] of [[PROVENANCE, item], [RATINGS, item], [ANSWERS, `on: ${item}`], [TICKS, `on: ${item}`]]) {
    assert.ok(r.stdout.includes(`HELD ${file} ${name} (an open finding is about this)`), r.stdout);
  }
  assert.doesNotMatch(r.stdout + r.stderr, /WEAKNESS/);
  assert.match(r.stdout, /^NOTE .*don't add/m);
  assert.doesNotMatch(history(dir), /WEAKNESS/);
  assert.equal(parse(inGit(dir, PROVENANCE))[item].quote, 'BEFORE it');
  assert.deepEqual(parse(inGit(dir, PROVENANCE))['solution-spec.components.other'], { origin: 'own' });
  assert.equal(JSON.parse(inGit(dir, RATINGS)).items[item].factors.impact.why, 'BEFORE it');
  assert.deepEqual(parse(inGit(dir, ANSWERS)).answers, [{ on: item, comment: 'BEFORE it' }, { note: 'free', verdict: 'accept' }]);
  assert.equal(parse(inGit(dir, TICKS)).ticks[0]['reviewed-hash'], 'old');
  // the files themselves are left as they are
  assert.match(fs.readFileSync(path.join(dir, PROVENANCE), 'utf8'), /WEAKNESS/);

  // the finding is gone: shown and committed like the rest
  fs.rmSync(path.join(dir, 'findings/hole.md'));
  commitAll(dir);
  assert.equal(parse(inGit(dir, PROVENANCE))[item].quote, 'WEAKNESS now');
});

test('words elsewhere that name what an open finding is about are held too', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/hole.md': 'The component `booking-store` and requirements.book.confirm.\n',
    [PROVENANCE]: {
      'notes.a': { origin: 'own', background: 'SECRET, see book.confirm' },
      'notes.b': { origin: 'own', background: 'SECRET of booking-store' },
      'notes.c': { origin: 'own', because: { finding: 'hole' } },
      'notes.d': { origin: 'own', background: 'about something else' },
      'solution-spec.components.booking-store.owns': { origin: 'own', added: 'SECRET' },
    },
  });
  commitAll(dir);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.d']);
  assert.doesNotMatch(history(dir), /SECRET|hole/);
});

test('an open finding that says nothing about where it belongs holds every written word', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/vague.md': 'Something is wrong with signing in.\n',
    [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'some words' }, 'notes.b': { origin: 'own' } },
  });
  const r = commitAll(dir);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml notes\.a \(an open finding doesn't say what it is about.*\)$/m);
  assert.deepEqual(parse(inGit(dir, PROVENANCE)), { 'notes.b': { origin: 'own' } });
});

test('a finding can name a part of the spec, or cite a requirement file, and ordinary words hold nothing', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/one.md': 'solution-spec.stakes is out of date after a follow-up. See spec/requirements/book/confirm.feature:3.\n',
    [PROVENANCE]: {
      'solution-spec.stakes': { origin: 'own', added: 'SECRET' },
      'requirements.book.confirm': { origin: 'own', added: 'SECRET' },
      'notes.a': { origin: 'own', background: 'came from a follow-up' },
    },
  });
  commitAll(dir);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.a']);
});

test('approving the findings as a list says nothing about where a vague one belongs', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/vague.md': 'Something is wrong with signing in.\n',
    [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'SECRET' } },
    [ANSWERS]: { answers: [{ at: 'findings', verdict: 'accept' }] },
  });
  assert.match(commitAll(dir).stdout, /^HELD review\/answers\.yaml at: findings \(/m);
  assert.doesNotMatch(history(dir), /SECRET/);
});

test('a weakness left open holds what it is on', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'review/open-weaknesses.yaml': [{ on: 'requirements.book.confirm', what: 'x', why: 'y', date: '2026-12-01' }],
    [PROVENANCE]: { 'requirements.book.confirm': { origin: 'own', added: 'SECRET' } },
  });
  assert.match(commitAll(dir).stdout, /^HELD review\/provenance\.yaml requirements\.book\.confirm \(an open finding is about this\)$/m);
  assert.doesNotMatch(history(dir), /SECRET/);
});

test("an agent's own fixed or moot doesn't settle a finding the person should have seen", (t) => {
  const item = 'requirements.book.confirm';
  const finding = { id: 'hole', kind: 'plan', text: 'x', breaks: `x:${item}` };
  const files = (answers, ratings) => ({
    'review/findings.yaml': { findings: [finding] },
    ...(ratings ? { 'review/findings-attention.json': ratings } : {}),
    [PROVENANCE]: { [item]: { origin: 'own', added: 'SECRET' } },
    [ANSWERS]: { answers },
  });
  const done = (status) => ({ finding: 'hole', status, outcome: 'done' });
  const list = (of) => ({ at: 'findings', verdict: 'accept', 'verdict-of': of });
  const skip = { items: { 'finding:hole': { level: 'skip' } } };
  const held = [
    [[done('fixed')]], [[done('moot')]], [[done('moot')], { items: { 'finding:hole': { level: 'maybe' } } }],
    [[{ ...done('logged'), verdict: 'accept' }]], [[{ ...done('not-fixed'), verdict: 'accept' }]], [[done('fixed'), list({ other: 'a' })]],
    [[{ finding: 'hole', verdict: 'accept' }]],
  ];
  for (const [answers, ratings] of held) {
    const dir = plan(t, files(answers, ratings));
    commitAll(dir);
    assert.doesNotMatch(history(dir), /SECRET/, JSON.stringify(answers));
  }
  for (const [answers, ratings] of [[[{ ...done('fixed'), verdict: 'accept' }]], [[done('moot'), list({ hole: 'a' })]], [[done('fixed')], skip]]) {
    const dir = plan(t, files(answers, ratings));
    commitAll(dir);
    assert.match(inGit(dir, PROVENANCE), /SECRET/, JSON.stringify(answers));
  }
});

test('an older plan with no findings.yaml can be committed once the person has seen the words', (t) => {
  const dir = plan(t, { [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'some words' } } });
  let r = run(dir);
  assert.match(r.stdout, /^HELD .*can't be told whether a finding is open.*the person/m);
  r = run(dir, '--show-verdicts');
  assert.match(r.stdout, /^NOTE there is no review\/findings\.yaml.*show the person/m);
  r = run(dir, '--with-text');
  assert.match(r.stdout, /^COMMITTED/m);
  assert.match(inGit(dir, PROVENANCE), /some words/);
});

test('a comment typed into a record waits like any other words', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: '# REMARK one\nnotes.a:\n  origin: own # REMARK two\nnotes.b:\n  origin: "own"\n',
  });
  const r = run(dir);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml 1 entry/m);
  assert.doesNotMatch(r.stdout, /REMARK/);
  assert.doesNotMatch(history(dir), /REMARK/);
  assert.deepEqual(parse(inGit(dir, PROVENANCE)), { 'notes.a': { origin: 'own' }, 'notes.b': { origin: 'own' } });
  commitAll(dir);
  assert.match(inGit(dir, PROVENANCE), /REMARK one[^]*REMARK two/);
});

test('nothing else goes in, staged or not, and staged words that are held are unstaged', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/hole.md': 'requirements.book.confirm\n',
    [PROVENANCE]: { 'requirements.book.confirm': { origin: 'own', added: 'SECRET' }, 'notes.a': { origin: 'own' } },
    'spec/solution-spec.yaml': 'solution: changed\n',
  });
  git(dir, 'add', 'spec', PROVENANCE);
  assert.match(run(dir).stdout, /^COMMITTED \w+ review\/provenance\.yaml$/m);
  assert.equal(git(dir, 'show', '--name-only', '--format=', 'HEAD'), PROVENANCE);
  assert.equal(git(dir, 'diff', '--cached', '--name-only'), 'spec/solution-spec.yaml');
  assert.doesNotMatch(git(dir, 'show', `:${PROVENANCE}`), /SECRET/);
});

test('a record or an entry that is gone leaves git too', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { 'notes.a': { origin: 'own' }, 'notes.b': { origin: 'own' } },
    [ANSWERS]: { answers: [{ note: 'a', verdict: 'accept' }] },
  });
  run(dir);
  write(dir, PROVENANCE, { 'notes.b': { origin: 'own' } });
  fs.rmSync(path.join(dir, ANSWERS));
  assert.match(run(dir).stdout, /^COMMITTED/);
  assert.deepEqual(parse(inGit(dir, PROVENANCE)), { 'notes.b': { origin: 'own' } });
  assert.throws(() => execFileSync('git', ['-C', dir, 'show', `HEAD:${ANSWERS}`], { stdio: 'pipe' }));
});

test('a solution folder inside a larger repository, without the ignore line for the shown words', (t) => {
  const dir = plan(t, {}, { ignore: '' });
  const inner = path.join(dir, 'plans/one');
  write(inner, 'spec/solution-spec.yaml', 'solution: one\n');
  write(inner, 'review/findings.yaml', NO_FINDINGS);
  write(inner, PROVENANCE, { 'notes.a': { origin: 'own', background: 'some words' } });
  const shown = run(inner, '--show-verdicts');
  assert.match(shown.stdout, /^NOTE .*\.gitignore/m);
  assert.equal(git(dir, 'check-ignore', `plans/one/${SHOWN}`), `plans/one/${SHOWN}`);
  assert.match(run(inner, '--with-text', '-m', 'Mine').stdout, /^COMMITTED \w+ review\/provenance\.yaml$/m);
  assert.equal(git(dir, 'show', '--name-only', '--format=%s', 'HEAD'), 'Mine\n\nplans/one/review/provenance.yaml');
});

test('nothing is committed when a file can\'t be read, and its words are not printed', (t) => {
  for (const [file, text] of [[PROVENANCE, 'a: [SECRET\n'], [PROVENANCE, '- SECRET\n'], [ANSWERS, 'answers: SECRET\n'], [RATINGS, '{ "SECRET"'], ['review/findings.yaml', 'SECRET\n'], ['review/open-weaknesses.yaml', 'SECRET: [\n']]) {
    const dir = plan(t, { 'review/findings.yaml': NO_FINDINGS, [PROVENANCE]: { 'notes.a': { origin: 'own' } }, [file]: text });
    const before = git(dir, 'rev-parse', 'HEAD');
    const r = run(dir);
    assert.equal(r.status, 1, file);
    assert.match(r.stderr, /can't be read.*Nothing was committed/);
    assert.doesNotMatch(r.stdout + r.stderr, /SECRET/);
    assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  }
});

test('a wrong call, a folder outside git, an ignored spec and a stopped merge', (t) => {
  const dir = plan(t, { [PROVENANCE]: { 'notes.a': { origin: 'own' } } });
  for (const args of [['--show-verdicts', '--with-text'], ['--bogus'], ['-m'], ['another']]) {
    const r = run(dir, ...args);
    assert.equal(r.status, 2, args.join(' '));
    assert.match(r.stderr, /^Usage/);
  }
  assert.equal(run(path.join(dir, 'nowhere')).status, 1);
  write(dir, '.git/MERGE_HEAD', `${git(dir, 'rev-parse', 'HEAD')}\n`);
  const stopped = run(dir);
  assert.equal(stopped.status, 1);
  assert.match(stopped.stderr, /merge, rebase or cherry-pick is in progress/);

  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-records-'));
  t.after(() => fs.rmSync(outside, { recursive: true, force: true }));
  assert.match(run(outside).stdout, /^NO-HISTORY .*not in a git repository/);
  const hidden = plan(t, { [PROVENANCE]: { 'notes.a': { origin: 'own' } } }, { ignore: 'spec/\n' });
  assert.match(run(hidden).stdout, /^NO-HISTORY .*ignores spec\//);
  const partly = plan(t, { [PROVENANCE]: { 'notes.a': { origin: 'own' } }, [ANSWERS]: { answers: [] } }, { ignore: `${ANSWERS}\n${SHOWN}\n` });
  assert.match(run(partly).stdout, /^IGNORED review\/answers\.yaml .*\nCOMMITTED \w+ review\/provenance\.yaml\n$/);
});
