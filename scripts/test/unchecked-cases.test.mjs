// What the security specialist decided or agreed with needs its cases checked by a test
// specialist, as they are now, before anything is built on them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { uncheckedCases } from '../unchecked-cases.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

const ON = 'requirements.remind.after-a-week';
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'unchecked-cases.mjs');
const temps = [];
const links = [];
// the links go first, so that nothing deletes through one into the skill itself
after(() => { for (const l of links) unlinkSync(l); for (const d of temps) rmSync(d, { recursive: true, force: true }); });

const WHO = { reviewers: ['dana'], specialists: new Set(['security', 'test adequacy']) };
const decided = { origin: 'specialist', specialist: 'security', decision: 'd' };
const find = (entry, loaded = fixtureLoaded()) => uncheckedCases(loaded, { [ON]: entry }, WHO);
const checked = (of, over = {}) => ({ ...decided, 'cases-checked': { by: 'test-adequacy', outcome: 'adequate', of, ...over } });

test('only what the security specialist decided or agreed with needs it', () => {
  for (const entry of [decided, { ...decided, specialist: 'Specialist agent: security' }, { ...decided, specialist: undefined }, { origin: 'told', quote: 'q', 'specialist-review': { specialist: 'security', outcome: 'agrees' } }, { origin: 'told', quote: 'q', 'specialist-review': { outcome: 'agrees' } },
    // its half of an item that was partly the reviewer's, and a decision they approved
    ...['decided', 'needs-approval'].map((outcome) => ({ origin: 'told', quote: 'q', 'specialist-review': { specialist: 'security', outcome, decision: 'd' } }))]) assert.deepEqual(find(entry).map((u) => u.ref), [ON]);
  for (const entry of [{ ...decided, specialist: 'naming' }, { origin: 'told', quote: 'q', 'specialist-review': { specialist: 'naming', outcome: 'agrees' } }, { origin: 'told', quote: 'q', 'specialist-review': { specialist: 'naming', outcome: 'decided', decision: 'd' } }, { origin: 'told', quote: 'q', 'specialist-review': { specialist: 'security', outcome: 'cant-decide' } },
    // no decision, or nobody's: all of it is the reviewer's
    ...['decided', 'needs-approval'].flatMap((outcome) => [{ specialist: 'security' }, { specialist: 'security', decision: ' ' }, { decision: 'd' }].map((block) => ({ origin: 'told', quote: 'q', 'specialist-review': { ...block, outcome } }))),
    { origin: 'own', 'specialist-review': { specialist: 'security', outcome: 'needs-approval', decision: 'd' } }, undefined, { origin: 'own' }, { origin: 'told', quote: 'q' }, { origin: 'own', 'specialist-review': { outcome: 'cant-decide' } }, { origin: 'own', 'specialist-review': { outcome: 'needs-approval' } }]) assert.deepEqual(find(entry), []);
});

test('a check counts only for the wording and cases it was made on', () => {
  const [{ of }] = find(decided);
  assert.deepEqual(find(checked(of)), []);
  assert.deepEqual(find(checked(of, { outcome: 'corrected' })), []);
  assert.match(find(checked('other'))[0].why, /changed since/);
  const reworded = fixtureLoaded();
  reworded.requirements.get('remind.after-a-week').statement += ' Even on a holiday.';
  assert.match(find(checked(of), reworded)[0].why, /changed since/);
  assert.match(find(checked(of, { by: '' }))[0].why, /nobody/);
  assert.match(find(checked(of, { outcome: 'weak' }))[0].why, /nobody/);
});

test('a requirement with no cases is not checked', () => {
  const l = fixtureLoaded();
  l.requirements.get('remind.after-a-week').items = [];
  assert.match(find(checked('x'), l)[0].why, /no cases/);
  // a Rule with no scenario in it is no case
  l.requirements.get('remind.after-a-week').items = [{ kind: 'rule', name: 'r', tags: [], description: '', background: null, items: [] }];
  assert.match(find(checked('x'), l)[0].why, /no cases/);
});

test('the specialist that decided it cannot have checked its cases', () => {
  const [{ of }] = find(decided);
  for (const by of ['security', 'Security', 'Specialist agent: security']) assert.match(find(checked(of, { by }))[0].why, /the specialist that decided/);
  const agreed = (by) => ({ origin: 'told', quote: 'q', 'specialist-review': { specialist: 'security', outcome: 'agrees' }, 'cases-checked': { by, outcome: 'adequate', of } });
  assert.match(find(agreed('security'))[0].why, /the specialist that decided/);
  assert.deepEqual(find(agreed('test-adequacy')), []);
  const half = (by, over) => ({ origin: 'told', quote: 'q', 'specialist-review': { specialist: 'security', outcome: 'decided', decision: 'd' }, 'cases-checked': { by, outcome: 'adequate', of, ...over } });
  assert.match(find(half('security'))[0].why, /the specialist that decided/);
  assert.deepEqual([find(half('test-adequacy')), find(half('reviewer', { quote: 'fine as they are' }))], [[], []]);
  assert.deepEqual(find(checked(of, { by: 'reviewer', quote: 'fine as they are' })), [], 'the person can decide the cases');
});

test('cases settled by the reviewer need their words', () => {
  const [{ of }] = find(decided);
  for (const over of [{}, { quote: '' }, { quote: '  ' }, { quote: null }, { quote: true }]) {
    for (const by of ['reviewer', 'Reviewer', ' reviewer ', 'dana', 'Dana']) {
      const [left] = uncheckedCases(fixtureLoaded(), { [ON]: checked(of, { by, ...over }) }, WHO);
      assert.match(left?.why ?? 'none', /the reviewer.*no quote/, by);
    }
  }
  const all = (by, quote) => uncheckedCases(fixtureLoaded(), { [ON]: checked(of, { by, quote }) }, WHO);
  assert.deepEqual(all('dana', 'fine as they are'), []);
  // a name that only holds the word or theirs is an agent's
  for (const by of ['test-reviewer', 'spec-reviewer subagent', 'the reviewer', 'reviewer (dana)', 'reviewer, by an agent', 'the person', 'dana-tests', 'bandana']) assert.match(all(by, 'fine as they are')[0]?.why ?? 'none', /neither the reviewer nor a specialist/, by);
});

test("only the reviewer and the specialists their profile names can have checked cases", () => {
  const [{ of }] = find(decided);
  for (const by of ['opus', 'the session that wrote the plan', 'test-adequacy-2', 'somebody', 'naming']) {
    for (const quote of [undefined, 'fine']) assert.match(find(checked(of, { by, quote }))[0]?.why ?? 'none', /neither the reviewer nor a specialist/, by);
  }
  for (const by of ['test-adequacy', 'Test adequacy', 'Specialist agent: test adequacy']) {
    assert.deepEqual(find(checked(of, { by })), [], by);
    assert.match(find(checked('other', { by }))[0].why, /changed since/);
  }
});

test("the plan's author cannot have checked its cases, whatever it quotes", () => {
  const [{ of }] = find(decided);
  for (const by of ['planner', 'solution-planner', 'The author', 'planner for the reviewer']) {
    assert.match(find(checked(of, { by, quote: 'fine' }))[0]?.why ?? 'none', /the plan's author/, by);
  }
});

test('a decided entry that matches no requirement is reported, not skipped', () => {
  const l = fixtureLoaded();
  const all = (record) => uncheckedCases(l, record, WHO).map((u) => [u.ref, u.why]);
  for (const key of ['requirements.remind.no-such-file', 'other-plan:requirements.remind.after-a-week', 'requirement.remind.after-a-week']) {
    const got = all({ [key]: decided });
    assert.equal(got.length, 1, key);
    assert.equal(got[0][0], key);
    assert.match(got[0][1], /matches no requirement file/);
  }
  // this solution's own prefix names the same requirement
  const [{ of }] = find(decided);
  const prefixed = `${l.spec.solution}:${ON}`;
  assert.match(all({ [prefixed]: decided })[0][1], /nobody/);
  assert.deepEqual(all({ [prefixed]: checked(of) }), []);
  assert.deepEqual(all({ 'requirements.remind.no-such-file': { origin: 'own' }, 'solution-spec.components.x': decided, 'notes.x': decided, 'finding:x': decided }), []);
});

test('what could not be read is reported, without quoting a case', () => {
  const l = fixtureLoaded();
  Object.assign(l.requirements.get('remind.after-a-week'), { error: "got 'Given a secret step'", items: [] });
  l.loadProblems = ["Requirement file x (remind.after-a-week) is not valid Gherkin: got 'Given a secret step'", 'The ratings file is broken'];
  const got = uncheckedCases(l, {});
  assert.deepEqual(got.map((u) => u.ref), [ON, null]);
  assert.match(got[0].why, /not valid Gherkin/);
  assert.match(got[1].why, /ratings file is broken/);
  assert.doesNotMatch(JSON.stringify(got), /secret step/);
});

test('the command: 1 while any is left, 0 when none is, 2 with no record, and never a case', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'unchecked-cases-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  const ratings = path.join(dir, 'review', 'attention.json');
  writeFileSync(ratings, JSON.stringify({ ...JSON.parse(readFileSync(ratings, 'utf8')), reviewer: 'dana' }));
  const record = path.join(dir, 'review', 'provenance.yaml');
  mkdirSync(path.join(dir, 'reviewers', 'dana'), { recursive: true });
  writeFileSync(path.join(dir, 'reviewers', 'dana', 'profile.md'), '| Area | Specialist | Decides alone |\n| --- | --- | --- |\n| Tests | Specialist agent: test adequacy, then me | Cases only |\n');
  const env = { ...process.env, REVIEWERS_ROOT: path.join(dir, 'reviewers'), REVIEWER: 'dana' };
  const run = (more = {}) => spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', env: { ...env, ...more } });
  rmSync(record, { force: true });
  assert.equal(run().status, 2);
  writeFileSync(record, stringify({ [ON]: decided }));
  const r = run();
  assert.equal(r.status, 1, r.stderr);
  const of = /^requirements\.remind\.after-a-week \[of ([\w-]{16})\]: nobody/.exec(r.stdout)?.[1];
  assert.ok(of, r.stdout);
  assert.doesNotMatch(r.stdout + r.stderr, /\b(Given|When|Then)\b/);
  // the reviewer's own name, as the ratings or this computer's settings have it
  for (const by of ['dana', 'robin']) {
    writeFileSync(record, stringify({ [ON]: checked(of, { by }) }));
    const named = run({ REVIEWER: 'robin' });
    assert.equal(named.status, 1, by);
    assert.match(named.stdout, /the reviewer.*no quote/);
  }
  writeFileSync(record, stringify({ [ON]: checked(of) }));
  const clear = run();
  assert.equal(clear.status, 0);
  assert.match(clear.stdout, /^NONE LEFT: /);
  // without a profile nobody says who that is
  assert.match(run({ REVIEWERS_ROOT: path.join(dir, 'nowhere') }).stdout, /neither the reviewer nor a specialist/);
  // started through a link to the skill's folder, as ~/.claude/skills is
  const link = path.join(dir, 'skill-link');
  symlinkSync(path.join(path.dirname(SCRIPT), '..'), link, 'junction');
  links.push(link);
  const linked = spawnSync(process.execPath, [path.join(link, 'scripts', 'unchecked-cases.mjs'), dir], { encoding: 'utf8', env });
  assert.match(linked.stdout, /^NONE LEFT: /);
  writeFileSync(record, stringify({ [ON]: decided }));
  assert.equal(spawnSync(process.execPath, [path.join(link, 'scripts', 'unchecked-cases.mjs'), dir], { encoding: 'utf8', env }).status, 1);
});
