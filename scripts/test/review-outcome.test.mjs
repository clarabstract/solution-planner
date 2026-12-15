// The planner's outcome on an answer: the outcome command, and a running
// server that shows it and never lets a save from the page drop it.
import assert from 'node:assert/strict';
import { treeHtml } from './tree-html.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';
import { parse } from 'yaml';
import { outcome, startServer } from '../review-server.mjs';
import { query, subscribe } from './gql.mjs';
import { FIXTURE } from './helpers.mjs';

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'review-server.mjs');
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'review-outcome-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}
const answersOf = (dir) => {
  const f = path.join(dir, 'review', 'answers.yaml');
  return existsSync(f) ? parse(readFileSync(f, 'utf8')).answers : [];
};
const writeAnswersFile = (dir, list) => writeFileSync(path.join(dir, 'review', 'answers.yaml'), `answers:\n${list}`);
const cli = (...args) => spawnSync(process.execPath, [SERVER, 'outcome', ...args], { encoding: 'utf8' });

test('outcome: each address form, on an entry that exists and on one that does not yet', () => {
  const dir = copyFixture();
  writeAnswersFile(dir, '  - note: no-sms\n    verdict: overrule\n    comment: SMS is cheap.\n');
  const a = outcome(dir, { note: 'no-sms' }, 'Added SMS as a channel; see {solution-spec.components.send-reminders}.');
  assert.equal(a.verdict, 'overrule');
  assert.equal(a.comment, 'SMS is cheap.');
  assert.match(a.outcome, /Added SMS/);
  assert.ok(!Number.isNaN(Date.parse(a.resolved)));
  // a short reference is stored in full; no entry yet means one holding only the outcome
  const b = outcome(dir, { on: 'solution-spec.components.send-reminders.owns' }, 'Kept as is.');
  assert.deepEqual(Object.keys(b), ['on', 'outcome', 'resolved']);
  assert.equal(b.on, 'solution-spec.components.send-reminders');
  outcome(dir, { at: 'summary' }, 'Rewrote the summary.');
  const list = answersOf(dir);
  assert.equal(list.length, 3);
  assert.deepEqual(list.map((e) => e.note ?? e.on ?? e.at), ['no-sms', 'solution-spec.components.send-reminders', 'summary']);
  // a later outcome replaces the earlier one
  outcome(dir, { at: 'summary' }, 'Rewrote it again.');
  assert.equal(answersOf(dir).find((e) => e.at === 'summary').outcome, 'Rewrote it again.');
});

test('outcome: an entry whose item is gone from the plan still takes one, by its stored address', () => {
  const dir = copyFixture();
  writeAnswersFile(dir, '  - note: a-note-since-removed\n    verdict: overrule\n');
  outcome(dir, { note: 'a-note-since-removed' }, 'Removed the choice.');
  assert.equal(answersOf(dir)[0].outcome, 'Removed the choice.');
});

test('outcome command: refuses a bad target, a missing address and empty text; reads --file', () => {
  const dir = copyFixture();
  let r = cli(dir, '--note', 'no-such-note', '--text', 'x');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no entry for note:no-such-note.*there is no note/);
  r = cli(dir, '--on', 'solution-spec.components.nope', '--text', 'x');
  assert.equal(r.status, 1);
  r = cli(dir, '--text', 'x');
  assert.equal(r.status, 2, 'no address');
  r = cli(dir, '--note', 'no-sms', '--at', 'summary', '--text', 'x');
  assert.equal(r.status, 2, 'two addresses');
  r = cli(dir, '--note', 'no-sms', '--text', '   ');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /empty/);
  assert.equal(answersOf(dir).length, 0, 'nothing written by a refused command');
  const file = path.join(dir, 'outcome.txt');
  writeFileSync(file, 'From a file,\nwith `code`.\n');
  r = cli(dir, '--at', 'story.whole-shape', '--file', file);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(answersOf(dir)[0].outcome, 'From a file,\nwith `code`.');
});

test('round trip: the command writes, a running server pushes it, and a save from the page keeps it', async () => {
  const dir = copyFixture();
  const s = await startServer(dir, { out: () => {}, log: () => {} });
  const ANSWER = 'mutation($i: AnswerInput!) { answer(input: $i) { target verdict comment outcome outcomeTree resolved } }';
  const save = (i) => query(s, ANSWER, { i });
  const sub = subscribe(s, 'subscription { events { __typename ... on StateChanged { review { answers { target verdict comment outcome outcomeTree resolved } } } } }');
  try {
    const first = await save({ target: 'note:no-sms', verdict: 'overrule', comment: 'SMS is cheap.' });
    assert.equal(first.errors, null, JSON.stringify(first.errors));
    // the page listens for state on the event stream
    const pushed = sub.next((v) => v.data?.events?.review?.answers?.some((x) => x.target === 'note:no-sms' && x.outcome));
    execFileSync(process.execPath, [SERVER, 'outcome', dir, '--note', 'no-sms', '--text', 'Added SMS; see {solution-spec.components.send-reminders}.'], { stdio: 'pipe' });
    const st = (await pushed).data.events.review;
    const e = st.answers.find((x) => x.target === 'note:no-sms');
    assert.match(treeHtml(e.outcomeTree), /<p>Added SMS; see <a class="ref" href="#component-send-reminders"/);
    // a save from the page can't set an outcome of its own: the input has no field for it
    const forged = await save({ target: 'note:no-sms', comment: 'x', outcome: 'forged', resolved: '2000-01-01T00:00:00.000Z' });
    assert.ok(forged.errors);
    assert.equal(answersOf(dir).find((x) => x.note === 'no-sms').comment, 'SMS is cheap.');
    const r = await save({ target: 'note:no-sms', verdict: 'overrule', comment: 'SMS is cheap, really.' });
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    assert.equal(r.data.answer.outcome, e.outcome);
    const saved = answersOf(dir).find((x) => x.note === 'no-sms');
    assert.equal(saved.comment, 'SMS is cheap, really.');
    assert.equal(saved.outcome, e.outcome);
    assert.equal(saved.resolved, e.resolved);
    assert.equal(saved.outcomeTree, undefined);
    // emptying the comment and verdict keeps the entry while it has an outcome
    assert.equal((await save({ target: 'note:no-sms' })).errors, null);
    assert.deepEqual(Object.keys(answersOf(dir).find((x) => x.note === 'no-sms')), ['note', 'outcome', 'resolved']);
  } finally {
    sub.close();
    await s.close();
  }
});
