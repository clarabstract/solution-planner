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
import { wordsSum } from 'review-viewer/review-files.mjs';
import { parse, stringify } from 'yaml';

const SPEC = { solution: 'x', stakes: 'low', components: { booking: { requirements: ['requirements.book.confirm', 'requirements.book.list'] }, billing: { requirements: ['requirements.pay.once'] }, 'booking-store': { owns: ['bookings'] } }, connections: { 'booking-bills': { from: 'components.booking', to: 'components.billing' } } };
const NOTES = { notes: ['a', 'b', 'c', 'd', 'one', 'two', 'free'].map((key) => ({ key, kind: 'choice' })) };

const SCRIPT = fileURLToPath(new URL('../commit-records.mjs', import.meta.url));
const IGNORE = fs.readFileSync(new URL('../../assets/solution-folder/.gitignore', import.meta.url), 'utf8');
const PROVENANCE = 'review/provenance.yaml';
const ANSWERS = 'review/answers.yaml';
const RATINGS = 'review/attention.json';
const TICKS = 'review/ticks.yaml';
const SHOWN = 'review/shown-words.yaml';
const LOGGED = 'review/logged-findings.yaml';
const WEAKNESSES = 'review/open-weaknesses.yaml';
const reviewed = (findings) => ({ format: 'https://github.com/clarabstract/spec-reviewer/blob/main/docs/findings-format.md', package: 'x', mode: 'spec', reviewed: { commit: 'abc1234', dirty: true, date: '2026-12-01' }, findings });
const NO_FINDINGS = stringify(reviewed([]));
const OLD = 'OLDsum_OLDsum-12';
const weak = (over = {}) => ({ id: 'hole', kind: 'plan', severity: 'medium', solution: 'x', text: 'Something is off.', cite: ['spec/solution-spec.yaml:1'], breaks: 'x:requirements.book.confirm', ...over });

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
  write(dir, 'spec/solution-spec.yaml', SPEC);
  write(dir, 'review/presentation.yaml', NOTES);
  git(dir, 'add', '-f', '.gitignore', 'spec', 'review/presentation.yaml');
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
    [TICKS]: { ticks: [{ on: 'requirements.book.confirm', cases: 'reviewed', 'reviewed-at': '2026-12-01T10:00:00.000Z', 'reviewed-hash': OLD }] },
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
    [PROVENANCE]: { 'requirements.book.confirm': { origin: 'told', quote: 'QUOTED words', date: '2026-12-01' }, 'requirements.book.list': { origin: 'own' } },
    [RATINGS]: { version: 1, reviewer: 'someone', items: { 'requirements.book.confirm': { factors: { impact: { value: 'high', why: 'REASON given' } }, level: 'review' } } },
    [ANSWERS]: { answers: [{ note: 'one', verdict: 'overrule', comment: 'COMMENTED here', outcome: 'Done.' }, { note: 'two', verdict: 'accept' }] },
  });
  let r = run(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml 1 entry \(there is no review\/findings\.yaml.*--show-verdicts.*--with-text\)$/m);
  assert.doesNotMatch(r.stdout + r.stderr, /QUOTED|REASON|COMMENTED/);
  assert.deepEqual(parse(inGit(dir, PROVENANCE)), { 'requirements.book.list': { origin: 'own' } });
  assert.deepEqual(parse(inGit(dir, ANSWERS)).answers, [{ note: 'two', verdict: 'accept' }]);

  // not shown yet, so --with-text alone lets nothing through
  assert.match(run(dir, '--with-text').stdout, /^HELD .*--show-verdicts/m);
  const before = git(dir, 'rev-parse', 'HEAD');
  r = run(dir, '--show-verdicts');
  for (const word of [/QUOTED/, /REASON/, /COMMENTED/]) assert.match(r.stdout, word);
  assert.match(r.stdout, /^SHOWN review\/shown-words\.yaml \(nothing was committed\)$/m);
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before);
  assert.doesNotMatch(git(dir, 'status', '--porcelain'), /shown-words/);
  // showing them isn't a go-ahead by itself
  assert.match(run(dir).stdout, /^HELD .*--show-verdicts/m);

  // changed since they were shown: that one waits again
  write(dir, ANSWERS, { answers: [{ note: 'one', verdict: 'overrule', comment: 'EDITED since', outcome: 'Done.' }, { note: 'two', verdict: 'accept' }] });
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
    [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'PRIVATE' }, 'notes.b': { origin: 'own', background: 'fine' } },
  });
  run(dir, '--show-verdicts');
  const shown = parse(fs.readFileSync(path.join(dir, SHOWN), 'utf8'));
  delete shown[PROVENANCE]['notes.a'];
  write(dir, SHOWN, shown);
  assert.match(run(dir, '--with-text').stdout, /^NOTE review\/provenance\.yaml notes\.a was taken out .*\n(?:.*\n)*HELD review\/provenance\.yaml notes\.a \(an open finding/m);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.b']);
  // nor later, with everything else settled, until its weakness is taken away
  write(dir, 'review/findings.yaml', NO_FINDINGS);
  assert.match(run(dir).stdout, /^HELD review\/provenance\.yaml notes\.a/m);
  const kept = parse(fs.readFileSync(path.join(dir, WEAKNESSES), 'utf8'));
  assert.deepEqual(kept.map((w) => w.entry), [`${PROVENANCE} notes.a`]);
  assert.doesNotMatch(history(dir), /PRIVATE/);
  write(dir, WEAKNESSES, []);
  assert.match(run(dir).stdout, /^COMMITTED/);
});

test('what was taken out stays out though the finding is settled first, and its own weakness is not written twice', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': reviewed([weak()]),
    [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'PRIVATE' }, 'notes.b': { origin: 'own', background: 'KNOWN' }, 'notes.c': { origin: 'own', background: 'fine' } },
  });
  run(dir, '--show-verdicts');
  const shown = parse(fs.readFileSync(path.join(dir, SHOWN), 'utf8'));
  delete shown[PROVENANCE]['notes.a'];
  delete shown[PROVENANCE]['notes.b'];
  write(dir, SHOWN, shown);
  write(dir, WEAKNESSES, '# mine\n- on: notes.b\n  what: x\n');
  write(dir, 'review/findings.yaml', NO_FINDINGS);
  assert.match(run(dir, '--with-text').stdout, /^COMMITTED/m);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.c']);
  const text = fs.readFileSync(path.join(dir, WEAKNESSES), 'utf8');
  assert.match(text, /^# mine/);
  assert.deepEqual(parse(text).map((w) => w.on ?? w.entry), ['notes.b', `${PROVENANCE} notes.a`]);
});

test('a weakness recorded after the words were read holds its own, and the rest goes in', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': reviewed([weak()]),
    [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'PRIVATE' }, 'notes.b': { origin: 'own', background: 'fine' } },
  });
  run(dir, '--show-verdicts');
  write(dir, WEAKNESSES, [{ on: 'notes.a', what: 'x' }]);
  assert.match(run(dir, '--with-text').stdout, /^COMMITTED/m);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.b']);
});

test('a logged problem waits until its finding is settled', (t) => {
  const small = weak({ id: 'small', severity: 'low', status: 'logged', outcome: 'It can wait.', breaks: 'x' });
  const dir = plan(t, {
    'review/findings.yaml': reviewed([small]),
    [LOGGED]: [{ finding: 'small', on: 'notes.a', what: 'LOGGED words', why: 'rare', date: '2026-12-01' }, { on: 'notes.b', what: 'OTHER words', why: 'rare', date: '2026-12-01' }],
  });
  assert.match(run(dir).stdout, /^HELD review\/logged-findings\.yaml .*nobody has confirmed/m);
  const of = run(dir, '--show-verdicts').stdout.match(/^OPEN finding:small \[of (\S+)\]/m)[1];
  // the agent doesn't agree, so the mark comes off
  write(dir, 'review/findings.yaml', reviewed([{ ...small, status: undefined, outcome: undefined }]));
  assert.doesNotMatch(run(dir, '--with-text').stdout + history(dir), /COMMITTED .*logged[^]*LOGGED words/);
  assert.doesNotMatch(history(dir), /LOGGED/);
  write(dir, 'review/findings.yaml', reviewed([small]));
  write(dir, 'review/findings-provenance.yaml', { 'finding:small': { 'outcome-confirmed': { by: 'reading-agent', status: 'logged', of } } });
  assert.match(run(dir).stdout, /^COMMITTED/m);
  assert.deepEqual(parse(inGit(dir, LOGGED)).map((e) => e.what), ['LOGGED words', 'OTHER words']);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('what an open finding names is held in every record, and git keeps the last committed version', (t) => {
  const item = 'requirements.book.confirm';
  const rating = (why) => ({ version: 1, items: { [item]: { factors: { impact: { value: 'high', why } } } } });
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { [item]: { origin: 'told', quote: 'BEFORE it' } },
    [RATINGS]: rating('BEFORE it'),
    [ANSWERS]: { answers: [{ on: item, comment: 'BEFORE it', outcome: 'Done.' }] },
    [TICKS]: { ticks: [{ on: item, cases: 'reviewed', 'reviewed-hash': OLD }] },
  });
  commitAll(dir);
  write(dir, 'findings/hole.md', `It names \`${item}\`.\n`);
  write(dir, PROVENANCE, { [item]: { origin: 'told', quote: 'WEAKNESS now' }, 'solution-spec.components.billing': { origin: 'own' } });
  write(dir, RATINGS, rating('WEAKNESS now'));
  write(dir, ANSWERS, { answers: [{ on: item, comment: 'WEAKNESS now', outcome: 'Done again.' }, { note: 'free', verdict: 'accept' }] });
  write(dir, TICKS, { ticks: [{ on: item, cases: 'reviewed', 'reviewed-hash': 'NEWsum_NEWsum-34' }] });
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
  assert.deepEqual(parse(inGit(dir, PROVENANCE))['solution-spec.components.billing'], { origin: 'own' });
  assert.equal(JSON.parse(inGit(dir, RATINGS)).items[item].factors.impact.why, 'BEFORE it');
  assert.deepEqual(parse(inGit(dir, ANSWERS)).answers, [{ on: item, comment: 'BEFORE it', outcome: 'Done.' }, { note: 'free', verdict: 'accept' }]);
  assert.equal(parse(inGit(dir, TICKS)).ticks[0]['reviewed-hash'], OLD);
  // the files themselves are left as they are
  assert.match(fs.readFileSync(path.join(dir, PROVENANCE), 'utf8'), /WEAKNESS/);

  // the finding is gone: shown and committed like the rest
  fs.rmSync(path.join(dir, 'findings/hole.md'));
  commitAll(dir);
  assert.equal(parse(inGit(dir, PROVENANCE))[item].quote, 'WEAKNESS now');
});

test('an entry is about every item it gives the reference of, and about a finding it says made it', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/hole.md': 'solution-spec.components.booking-store and requirements.book.confirm.\n',
    [PROVENANCE]: {
      'notes.a': { origin: 'own', background: 'SECRET, see requirements.book.confirm.' },
      'notes.b': { origin: 'built-on', on: 'x:requirements.book.confirm' },
      'notes.c': { origin: 'own', because: { finding: 'hole' } },
      'notes.d': { origin: 'own', background: 'about something else' },
      'solution-spec.components.booking-store.owns': { origin: 'own', added: 'SECRET' },
    },
  });
  commitAll(dir);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.d']);
  assert.doesNotMatch(history(dir), /SECRET|hole/);
});

test('a note is held with the item it is on, by the presentation or its draft', (t) => {
  const on = 'solution-spec.components.booking-store';
  for (const file of ['review/presentation.yaml', 'review/presentation.draft.yaml']) {
    const dir = plan(t, {
      'review/findings.yaml': reviewed([weak({ breaks: `x:${on}.owns` })]),
      [file]: { notes: [{ key: 'a', kind: 'choice', on }, { key: 'b', kind: 'choice', on: 'solution-spec.components.billing' }] },
      [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'SECRET' }, 'notes.b': { origin: 'own', background: 'fine' } },
      [RATINGS]: { version: 1, items: { 'notes.a': { level: 'review' }, 'notes.b': { level: 'skip' } } },
      [ANSWERS]: { answers: [{ note: 'a', verdict: 'accept' }, { note: 'b', verdict: 'accept' }] },
    });
    const r = commitAll(dir);
    for (const [record, name] of [[PROVENANCE, 'notes.a'], [RATINGS, 'notes.a'], [ANSWERS, 'note: a']]) assert.ok(r.stdout.includes(`HELD ${record} ${name} (an open finding is about this)`), r.stdout);
    assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['notes.b']);
    assert.deepEqual(Object.keys(JSON.parse(inGit(dir, RATINGS)).items), ['notes.b']);
    assert.deepEqual(parse(inGit(dir, ANSWERS)).answers, [{ note: 'b', verdict: 'accept' }]);
    assert.doesNotMatch(history(dir), /SECRET/);
  }
});

test('while anything is open, every new written word waits, whatever the finding says of where it belongs', (t) => {
  const vague = [
    ['a loose word', 'Something is wrong with `booking-store` and signing in.'],
    ['its id', 'Something.', 'booking-store'],
    ['a stale reference', 'solution-spec.components.renamed-since leaks.'],
    ['a file', 'See spec/requirements/book/confirm.feature:3 and spec/solution-spec.yaml:1.'],
    ['an item far away', 'requirements.pay.once can be skipped.'],
  ];
  for (const [what, text, id = 'hole'] of vague) {
    const dir = plan(t, {
      'review/findings.yaml': NO_FINDINGS,
      [`findings/${id}.md`]: text,
      [PROVENANCE]: { 'requirements.book.confirm': { origin: 'own', added: 'WORDS' }, 'notes.b': { origin: 'own' } },
      [ANSWERS]: { answers: [{ note: 'a', comment: 'WORDS too', outcome: 'Done.' }] },
    });
    const r = run(dir);
    assert.match(r.stdout, /^HELD review\/provenance\.yaml 1 entry \(a finding is open: run --show-verdicts, have an agent that didn't write them/m, what);
    assert.match(r.stdout, /^HELD review\/answers\.yaml 1 entry/m, what);
    assert.doesNotMatch(history(dir), /WORDS/, what);
    assert.deepEqual(parse(inGit(dir, PROVENANCE)), { 'notes.b': { origin: 'own' } });
    commitAll(dir);
    assert.match(inGit(dir, PROVENANCE), /WORDS/, what);
  }
});

test('words read before another finding came in are read again', (t) => {
  const dir = plan(t, { 'review/findings.yaml': NO_FINDINGS, 'findings/one.md': 'Vague.\n', [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'WORDS' } } });
  run(dir, '--show-verdicts');
  write(dir, 'findings/two.md', 'Signing in can be skipped.\n');
  assert.match(run(dir, '--with-text').stdout, /^HELD review\/provenance\.yaml 1 entry/m);
  assert.doesNotMatch(history(dir), /WORDS/);
  commitAll(dir);
  assert.match(history(dir), /WORDS/);
});

test('a field that is meant to hold a value or a reference, and any name, can hide words', (t) => {
  const item = 'requirements.book.list';
  const hidden = [
    [PROVENANCE, { [item]: { origin: 'LEAK-export-is-open' } }], [PROVENANCE, { [item]: { origin: 'own', 'LEAK anyone': true } }],
    [PROVENANCE, { [item]: { origin: 'own', checked: ['LEAK_no_auth'] } }], [PROVENANCE, { 'LEAK the export': { origin: 'own' } }],
    [PROVENANCE, { 'requirements.book.LEAK-no-check': { origin: 'own' } }], [PROVENANCE, { [item]: { origin: 'own', date: 'LEAK' } }],
    [PROVENANCE, { [item]: { origin: 'built-on', on: 'LEAK-open:requirements.book.list' } }], [PROVENANCE, { [item]: { origin: 'own', of: 'LEAK' } }],
    [PROVENANCE, { [item]: { origin: 'own', of: 'no-tenant-checks' } }],
    [ANSWERS, { answers: [{ on: item, verdict: 'LEAK-open' }] }], [ANSWERS, { answers: [{ on: item, verdict: 'accept', 'verdict-of': { 'LEAK hole': OLD } }] }],
    [ANSWERS, { answers: [{ note: 'LEAK-open' }] }], [ANSWERS, { answers: [{ at: 'LEAK-open' }] }], [ANSWERS, { answers: [], LEAK: 1 }],
    [TICKS, { ticks: [{ on: item, cases: 'LEAK-miss' }] }],
    [RATINGS, { items: { [item]: { level: 'LEAK-open' } } }], [RATINGS, { items: { [item]: { factors: { impact: { value: 'LEAK-open' } } } } }], [RATINGS, { items: {}, reviewer: 'LEAK-open' }],
  ];
  for (const [file, content] of hidden) {
    const dir = plan(t, { 'review/findings.yaml': NO_FINDINGS, 'findings/vague.md': 'Something is open.\n', [file]: content });
    const r = run(dir);
    assert.match(r.stdout, /^HELD \S+ 1 entry/m, JSON.stringify(content));
    assert.doesNotMatch(r.stdout + history(dir), /LEAK|no-tenant/, JSON.stringify(content));
  }
});

test('a held entry whose name is no reference is not named', (t) => {
  const dir = plan(t, { 'review/findings.yaml': reviewed([weak()]), [ANSWERS]: { answers: [{ on: 'requirements.book.confirm LEAK it is open', comment: 'x', outcome: 'Done.' }] } });
  const r = run(dir);
  assert.match(r.stdout, /^HELD review\/answers\.yaml an entry whose name isn't the reference of an item \(an open finding is about this\)$/m);
  assert.doesNotMatch(r.stdout, /LEAK/);
});

test('an anchor, an alias, a tag, a directive or a key given twice is refused', (t) => {
  const bad = [
    [PROVENANCE, 'notes.a: &LEAK\n  origin: own\n', 'anchor'], [PROVENANCE, 'notes.a: &LEAK {origin: own}\nnotes.b: *LEAK\n', 'anchor'],
    [PROVENANCE, 'notes.a:\n  origin: !LEAK own\n', 'tag'], [PROVENANCE, '%LEAK it is open\n---\nnotes.a: {origin: own}\n', 'directive'],
    [PROVENANCE, 'notes.a: {origin: own}\nnotes.a: {origin: told}\n', "can't be read"],
    [RATINGS, '{\n\t"items": {"notes.a": {"level": "LEAK", "level": "skip"}}\n}\n', 'same key twice'],
  ];
  for (const [file, text, why] of bad) {
    const dir = plan(t, { 'review/findings.yaml': NO_FINDINGS, [file]: text });
    const r = run(dir);
    assert.equal(r.status, 1, text);
    assert.ok(r.stderr.includes(why) && r.stderr.endsWith('Nothing was committed.\n'), r.stderr);
    assert.doesNotMatch(r.stdout + r.stderr + history(dir), /LEAK/);
  }
  // the same marks inside words are only words
  const fine = plan(t, { 'review/findings.yaml': NO_FINDINGS, [PROVENANCE]: 'notes.a:\n  origin: own\n  background: |\n    &c. and *more*\n    !important\n  added: a & b, "100%"\n' });
  assert.match(run(fine).stdout, /^COMMITTED/);
});

test('with a review on file and nothing open, everything is committed without a show step', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: '# a remark\nnotes.a:\n  origin: own\n  background: some words\nold.name: {origin: whatever}\n',
    [ANSWERS]: { answers: [{ note: 'one', verdict: 'overrule', comment: 'a comment', outcome: 'Done.' }] },
  });
  assert.match(run(dir).stdout, /^COMMITTED \w+ review\/provenance\.yaml review\/answers\.yaml\n$/);
  assert.match(inGit(dir, PROVENANCE), /a remark[^]*some words/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});

test('what the reviewer wrote waits until it is applied, whoever has read it and with nothing open', (t) => {
  const item = 'requirements.book.confirm';
  for (const said of [{ note: 'a', comment: 'WORDS' }, { note: 'a', verdict: 'overrule', comment: 'WORDS' }, { note: 'a', answer: 'WORDS' }, { on: item, missing: ['WORDS'] }, { on: item, comment: 'WORDS', outcome: ' ' }]) {
    const what = JSON.stringify(said);
    const dir = plan(t, { 'review/findings.yaml': NO_FINDINGS, [ANSWERS]: { answers: [said, { note: 'b', verdict: 'accept' }] }, [TICKS]: { ticks: [{ on: item, cases: 'reviewed', 'reviewed-hash': OLD }] } });
    for (const args of said.verdict ? [[], ['--show-verdicts'], ['--with-text']] : [[]]) {
      const r = run(dir, ...args);
      assert.match(r.stdout, /^HELD review\/answers\.yaml (?:note: a|on: requirements\.book\.confirm) \(.*no outcome yet: apply it first\)$/m, what);
      assert.doesNotMatch(r.stdout, /WORDS/, what);
    }
    assert.doesNotMatch(history(dir), /WORDS/, what);
    assert.deepEqual(parse(inGit(dir, ANSWERS)).answers, [{ note: 'b', verdict: 'accept' }], what);
    if (!said.verdict) continue;
    assert.match(inGit(dir, TICKS), /reviewed/);
    const applied = { ...said, outcome: 'Done.', resolved: '2026-12-01T10:00:00.000Z' };
    write(dir, ANSWERS, { answers: [applied] });
    assert.match(run(dir).stdout, /^COMMITTED/m, what);
    // edited since: the page keeps the outcome of what it said before
    const edited = { ...applied, comment: 'EDITED' };
    write(dir, ANSWERS, { answers: [edited] });
    assert.match(run(dir).stdout, /^HELD .*apply it first/m, what);
    assert.doesNotMatch(history(dir), /EDITED/, what);
    write(dir, ANSWERS, { answers: [{ ...edited, resolved: '2026-12-02T10:00:00.000Z' }] });
    assert.match(run(dir).stdout, /^COMMITTED/m, what);
  }
});

test('words changed after their outcome wait for a new one, also when git never had the old ones', (t) => {
  const files = (comment, answered) => ({ 'review/findings.yaml': NO_FINDINGS, [ANSWERS]: { answers: [{ note: 'a', comment, outcome: 'Done.', 'words-of': wordsSum({ comment: answered }) }] } });
  const dir = plan(t, files('LATER words', 'first words'));
  assert.match(run(dir).stdout, /^HELD review\/answers\.yaml note: a \(.*no outcome yet/m);
  assert.doesNotMatch(history(dir), /LATER/);
  write(dir, ANSWERS, files('LATER words', 'LATER words')[ANSWERS]);
  assert.match(run(dir).stdout, /^COMMITTED/m);
  assert.match(inGit(dir, ANSWERS), /LATER words/);
});

const about = { [PROVENANCE]: { 'requirements.book.confirm': { origin: 'own', added: 'WORDS' }, 'requirements.pay.once': { origin: 'own' } } };
const DECISIONS = 'review/findings-provenance.yaml';
const sumOf = (dir) => /^OPEN finding:hole \[of ([\w-]{16})\]/m.exec(run(dir, '--show-verdicts').stdout)?.[1];

test('a decision the reviewer typed waits until it is applied, in both files it is in, and one found does not', (t) => {
  const item = 'requirements.book.confirm';
  const files = (how, outcome) => ({
    'review/findings.yaml': NO_FINDINGS,
    [PROVENANCE]: { [item]: { origin: 'told', quote: 'TYPED words', date: '2026-12-01' } },
    [ANSWERS]: { answers: [{ on: item, decision: { quote: 'TYPED words', date: '2026-12-01', how }, ...(outcome ? { outcome } : {}) }] },
  });
  const dir = plan(t, files('typed'));
  const r = run(dir);
  for (const file of ['answers', 'provenance']) assert.match(r.stdout, new RegExp(`^HELD review/${file}\\.yaml .*no outcome yet`, 'm'));
  assert.doesNotMatch(history(dir) + r.stdout, /TYPED/);
  write(dir, ANSWERS, files('typed', 'Done.')[ANSWERS]);
  assert.match(run(dir).stdout, /^COMMITTED \w+ review\/provenance\.yaml review\/answers\.yaml$/m);
  assert.match(run(plan(t, files('found'))).stdout, /^COMMITTED/);
});

test("the planner's own mark settles nothing, whatever the rating or an answer says", (t) => {
  const rated = (level) => ({ 'review/findings-attention.json': { items: { 'finding:hole': { level } } } });
  const answer = (e) => ({ [ANSWERS]: { answers: [e] } });
  const outright = [[{}], [{ status: 'not-fixed' }], [{ status: 'logged' }], [{}, answer({ finding: 'hole', verdict: 'accept', status: 'fixed', 'verdict-of': OLD })]];
  // what it marked is shown for another agent to confirm, and held till then
  const mark = [[{ status: 'fixed' }], [{ status: 'moot' }], [{ status: 'moot' }, rated('skip')], [{ status: 'logged', severity: 'low' }], [{ status: 'fixed' }, answer({ at: 'findings', verdict: 'accept', 'verdict-of': { hole: OLD } })]];
  for (const [cases, shown] of [[outright, false], [mark, true]]) {
    for (const [over, more = {}] of cases) {
      const what = JSON.stringify([over, more]);
      const dir = plan(t, { ...about, ...more, 'review/findings.yaml': reviewed([weak(over)]) });
      const r = run(dir, '--show-verdicts');
      assert.equal(/WORDS/.test(r.stdout), shown, what);
      assert.match(r.stdout, shown ? /^OPEN finding:hole \[of [\w-]{16}\] marked \w+, not confirmed$/m : /^OPEN finding:hole \[of [\w-]{16}\]$/m, what);
      assert.match(run(dir, '--with-text').stdout, shown ? /^HELD review\/provenance\.yaml requirements\.book\.confirm \(nobody has confirmed/m : /^HELD review\/provenance\.yaml requirements\.book\.confirm \(an open finding/m, what);
      assert.doesNotMatch(history(dir), /WORDS/, what);
    }
  }
});

test('the reading agent settles a marked finding by confirming its mark, till the finding is reworded or reviewed again', (t) => {
  const confirmed = (dir, over = {}) => write(dir, DECISIONS, { 'finding:hole': { 'outcome-confirmed': { by: 'reading-agent', status: 'fixed', of: sumOf(dir), ...over } } });
  const start = (status = 'fixed', more = {}) => plan(t, { ...about, 'review/findings.yaml': reviewed([weak({ status, ...more })]) });
  for (const [status, more] of [['fixed'], ['moot'], ['logged', { severity: 'low' }]]) {
    const dir = start(status, more);
    confirmed(dir, { status });
    assert.match(run(dir, '--with-text').stdout, /^COMMITTED/m, status);
    assert.match(inGit(dir, PROVENANCE), /WORDS/);
    // and what is written later doesn't wait for anybody
    write(dir, PROVENANCE, { 'notes.a': { origin: 'own', background: 'LATER' } });
    assert.match(run(dir).stdout, /^COMMITTED \w+ review\/provenance\.yaml\n$/, status);
  }
  // not by the planner, under another mark, or on another wording
  for (const over of [{ by: 'planner' }, { by: 'the session that wrote the plan' }, { by: undefined }, { status: 'moot' }, { of: OLD }, { of: undefined }]) {
    const dir = start();
    confirmed(dir, over);
    assert.match(run(dir).stdout, /^HELD/m, JSON.stringify(over));
  }
  const unmarked = start(undefined);
  confirmed(unmarked, { status: undefined });
  assert.match(run(unmarked).stdout, /^HELD/m);
  for (const later of [reviewed([weak({ status: 'fixed', text: 'Something else is off.' })]), { ...reviewed([weak({ status: 'fixed' })]), reviewed: { commit: 'def5678', date: '2026-12-02' } }]) {
    const dir = start();
    confirmed(dir);
    write(dir, 'review/findings.yaml', later);
    assert.match(run(dir).stdout, /^HELD/m);
    assert.doesNotMatch(history(dir), /WORDS/);
  }
});

test('confirming one of two findings lets in what was shown, but not what the other holds', (t) => {
  const own = (added) => ({ origin: 'own', added });
  const dir = plan(t, {
    'review/findings.yaml': reviewed([weak({ status: 'moot' }), weak({ id: 'other', breaks: 'x:requirements.pay.once' })]),
    [PROVENANCE]: { 'requirements.book.confirm': own('ONE'), 'requirements.pay.once': own('TWO'), 'notes.a': own('THREE') },
  });
  const r = run(dir, '--show-verdicts');
  assert.match(r.stdout, /ONE/);
  assert.doesNotMatch(r.stdout, /TWO/);
  write(dir, DECISIONS, { 'finding:hole': { 'outcome-confirmed': { by: 'reading-agent', status: 'moot', of: /finding:hole \[of (.{16})\]/.exec(r.stdout)[1] } } });
  assert.match(run(dir, '--with-text').stdout, /^HELD review\/provenance\.yaml requirements\.pay\.once/m);
  assert.deepEqual(Object.keys(parse(inGit(dir, PROVENANCE))), ['requirements.book.confirm', 'notes.a']);
});

test('a finding is settled once a later review no longer lists it', (t) => {
  const dir = plan(t, { ...about, 'review/findings.yaml': reviewed([weak({ status: 'moot' })]) });
  assert.match(run(dir).stdout, /^HELD/);
  write(dir, 'review/findings.yaml', NO_FINDINGS);
  assert.match(run(dir).stdout, /^COMMITTED \w+ review\/provenance\.yaml\n$/);
});

test('a decision settles a finding marked fixed or moot, on the wording and in the review it was made on', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-records-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  write(root, 'dana/profile.md', '| Specialist | Decides alone |\n| --- | --- |\n| security | yes |\n| naming | no |\n');
  const env = { ...process.env, REVIEWERS_ROOT: root, REVIEWER: 'dana' };
  const runAs = (dir) => spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', env });
  const told = { origin: 'told', quote: 'it is fine' };
  const cases = [
    ['fixed', told, true], ['moot', told, true], ['moot', { origin: 'specialist', specialist: 'security' }, true],
    ['moot', { origin: 'specialist', specialist: 'naming' }, false], ['moot', { origin: 'told' }, false], ['moot', { origin: 'own', quote: 'x' }, false],
    [undefined, told, false], ['moot', { ...told, of: OLD }, false], ['moot', { ...told, of: undefined }, false],
  ];
  for (const [status, decision, there] of cases) {
    const what = JSON.stringify([status, decision]);
    const dir = plan(t, { ...about, 'review/findings.yaml': reviewed([weak({ status })]) });
    write(dir, DECISIONS, { 'finding:hole': { of: sumOf(dir), ...decision } });
    runAs(dir);
    assert.equal(/WORDS/.test(history(dir)), there, what);
  }
  // reworded, or listed again by a later review
  for (const later of [reviewed([weak({ status: 'moot', text: 'Something else is off.' })]), { ...reviewed([weak({ status: 'moot' })]), reviewed: { commit: 'def5678', date: '2026-12-02' } }]) {
    const dir = plan(t, { ...about, 'review/findings.yaml': reviewed([weak({ status: 'moot' })]) });
    write(dir, DECISIONS, { 'finding:hole': { ...told, of: sumOf(dir) } });
    write(dir, 'review/findings.yaml', later);
    runAs(dir);
    assert.doesNotMatch(history(dir), /WORDS/);
  }
});

test('deleting findings.yaml settles nothing that was open in it, marked or not, and is said', (t) => {
  const dir = plan(t, { ...about, 'review/findings.yaml': reviewed([weak({ status: 'fixed', outcome: 'Done.' })]) });
  run(dir);
  fs.rmSync(path.join(dir, 'review/findings.yaml'));
  for (const args of [['--show-verdicts'], ['--with-text'], []]) {
    const r = run(dir, ...args);
    assert.match(r.stdout, /^NOTE review\/findings\.yaml was deleted since the last run/m);
    assert.match(r.stdout, /^HELD review\/provenance\.yaml requirements\.book\.confirm \(review\/findings\.yaml was deleted .*until a review writes a new one\)$/m);
  }
  assert.doesNotMatch(history(dir), /WORDS/);
  assert.equal(git(dir, 'status', '--porcelain').includes('solution-planner'), false);
  write(dir, 'review/findings.yaml', NO_FINDINGS);
  assert.match(run(dir).stdout, /^COMMITTED/);
});

test('what a review could not check holds words as an open finding does', (t) => {
  const withList = (list) => ({ ...reviewed([]), 'not-checked': list });
  const records = { [PROVENANCE]: { ...about[PROVENANCE], 'notes.a': { origin: 'own', background: 'OTHER' } } };
  const gap = { what: 'Whether it can be confirmed twice', on: ['requirements.book.confirm'], why: 'No contract to read.' };
  const dir = plan(t, { ...records, 'review/findings.yaml': withList([gap]) });
  const r = run(dir);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml requirements\.book\.confirm \(an open finding/m);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml 1 entry \(a finding is open/m);
  assert.doesNotMatch(r.stdout, /twice|contract/);
  assert.doesNotMatch(history(dir), /WORDS|OTHER/);
  // the file gone, it still holds; checked, it doesn't
  fs.rmSync(path.join(dir, 'review/findings.yaml'));
  assert.match(run(dir).stdout, /^HELD review\/provenance\.yaml requirements\.book\.confirm/m);
  write(dir, 'review/findings.yaml', withList([]));
  assert.match(run(dir).stdout, /^COMMITTED/);
  // about the whole plan: all words wait, none are held outright
  const whole = plan(t, { ...records, 'review/findings.yaml': withList([{ what: 'x', why: 'y' }]) });
  assert.match(run(whole).stdout, /^HELD review\/provenance\.yaml 2 entries/m);
  // one that isn't as the format has it is a broken file
  for (const bad of [null, 'SECRET', { what: 'x' }, ['SECRET'], [{ what: 'SECRET' }], [{ why: 'SECRET' }], [{ ...gap, on: 'requirements.book.confirm' }]]) {
    const broken = plan(t, { ...records, 'review/findings.yaml': withList(bad) });
    const out = run(broken);
    assert.equal(out.status, 1, JSON.stringify(bad));
    assert.match(out.stderr, /^review\/findings\.yaml can't be read\. Nothing was committed\.$/m);
    assert.doesNotMatch(out.stderr, /SECRET/);
  }
});

test('only the files that keep the findings folder in git are no finding', (t) => {
  for (const [name, there] of [['.keep', true], ['.gitkeep', true], ['.draft-hole.md', false]]) {
    const dir = plan(t, { ...about, 'review/findings.yaml': NO_FINDINGS, [`findings/${name}`]: 'requirements.book.confirm\n' });
    run(dir);
    assert.equal(/WORDS/.test(history(dir)), there, name);
  }
});

test('a review that never ran does not pass for one that found nothing', (t) => {
  const record = { [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'WORDS' } } };
  // an empty list that says no review was done
  for (const text of ['findings: []\n', { ...reviewed([]), reviewed: undefined }, { ...reviewed([]), reviewed: { commit: 'abc' } }]) {
    const dir = plan(t, { ...record, 'review/findings.yaml': text });
    assert.match(run(dir).stdout, /^HELD .*doesn't say when.*--show-verdicts/m);
    assert.doesNotMatch(history(dir), /WORDS/);
  }
  // cut short, or with a finding the format wouldn't take
  const bad = ['', '# nothing\n', reviewed(undefined), reviewed(null), reviewed([weak(), weak()]), ...['id', 'kind', 'text'].map((k) => reviewed([weak({ [k]: undefined })]))];
  for (const text of bad) {
    const dir = plan(t, { ...record, 'review/findings.yaml': text });
    const r = run(dir);
    assert.equal(r.status, 1, JSON.stringify(text));
    assert.match(r.stderr, /findings\.yaml can't be read.*Nothing was committed/);
  }
});

test('a finding can name a part of the spec', (t) => {
  const dir = plan(t, {
    'review/findings.yaml': NO_FINDINGS,
    'findings/one.md': 'solution-spec.stakes is out of date.\n',
    [PROVENANCE]: { 'solution-spec.stakes': { origin: 'own', added: 'SECRET' }, 'notes.a': { origin: 'own', background: 'came from a follow-up' } },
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
  const r = run(dir);
  assert.match(r.stdout, /^HELD review\/answers\.yaml at: findings \(/m);
  assert.match(r.stdout, /^HELD review\/provenance\.yaml 1 entry \(a finding is open/m);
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

test('an older plan with no findings.yaml can be committed once another agent has read the words', (t) => {
  const dir = plan(t, { [PROVENANCE]: { 'notes.a': { origin: 'own', background: 'some words' } } });
  let r = run(dir);
  assert.match(r.stdout, /^HELD .*there is no review\/findings\.yaml.*an agent that didn't write them/m);
  r = run(dir, '--show-verdicts');
  assert.match(r.stdout, /^NOTE there is no review\/findings\.yaml.*an agent that didn't write them/m);
  r = run(dir, '--with-text');
  assert.match(r.stdout, /^COMMITTED/m);
  assert.match(inGit(dir, PROVENANCE), /some words/);
});

test('a comment typed into a record waits like any other words', (t) => {
  const dir = plan(t, {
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
