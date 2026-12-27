// Before a new plan is approved its requirement files hold only the wording:
// the page shows it, takes comments on it, and asks for no case review.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { JSDOM } from 'jsdom';
import { renderDocPage } from '../doc-page.mjs';
import { loadSolution, parseFeature } from '../load.mjs';
import { joinLines, statementsOf } from '../print-statements.mjs';
import { buildModel } from '../resolve.mjs';
import { targetsOf } from '../review-targets.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

// the fixture as a first draft: every requirement a .draft.feature with its title and statement alone
const dir = mkdtempSync(path.join(os.tmpdir(), 'statement-only-'));
after(() => rmSync(dir, { recursive: true, force: true }));
cpSync(FIXTURE, dir, { recursive: true });
const root = path.join(dir, 'spec', 'requirements');
const statements = new Map();
for (const group of readdirSync(root)) {
  for (const f of readdirSync(path.join(root, group))) {
    const file = path.join(root, group, f);
    const { title, statement } = parseFeature(readFileSync(file, 'utf8'));
    rmSync(file);
    // the fixture's revision of one requirement wins over its approved file
    if (statements.has(title) && !f.endsWith('.draft.feature')) continue;
    writeFileSync(path.join(root, group, `${f.replace(/(\.draft)?\.feature$/, '')}.draft.feature`), `Feature: ${title}\n\n${statement}\n`);
    statements.set(title, statement);
  }
}
const loaded = loadSolution(dir);
const model = buildModel(loaded);
const { document } = new JSDOM(renderDocPage(model)).window;

test('the page shows the wording of each requirement, with no problem reported', () => {
  assert.deepEqual(loaded.loadProblems, []);
  assert.ok(statements.size > 3);
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  for (const [key, statement] of statements) {
    const entry = document.getElementById(`requirement-${key}`);
    assert.ok(flat(entry.textContent).includes(flat(statement)), key);
    assert.match(entry.querySelector('[data-cases-fold] > summary').textContent, /^no test cases yet · /, key);
  }
  assert.match(document.body.textContent, /requirements?, no test cases yet · /);
});

test('a word hyphenated across two lines is printed joined, and "short- and" is not', () => {
  assert.equal(joinLines('one follow-\nup review, kept up-\nto-date'), 'one follow-up review, kept up-to-date');
  assert.equal(joinLines('both short-\nand long-term, pre-\nor post-paid -\nalways'), 'both short- and long-term, pre- or post-paid - always');
});

test('they take comments and no case review, whatever their level', () => {
  assert.ok(model.requirements.some((r) => r.lvl === 'high'));
  for (const i of targetsOf(model).items.filter((x) => x.type === 'requirement')) assert.deepEqual(i.accepts, ['comment'], i.key);
});

test('with cases, a requirement takes a case review as before', () => {
  for (const i of targetsOf(buildModel(fixtureLoaded())).items.filter((x) => x.type === 'requirement')) assert.deepEqual(i.accepts, ['cases', 'missing', 'comment'], i.key);
});

// a copy of a folder, changed by `edit`
function variant(from, edit) {
  const copy = mkdtempSync(path.join(os.tmpdir(), 'statement-only-'));
  after(() => rmSync(copy, { recursive: true, force: true }));
  cpSync(from, copy, { recursive: true });
  edit(copy, path.join(copy, 'spec', 'requirements', 'remind', 'at-most-weekly.draft.feature'));
  return copy;
}
const accepts = (d) => targetsOf(buildModel(loadSolution(d))).items.find((i) => i.key === 'remind.at-most-weekly').accepts;
const page = (d) => renderDocPage(buildModel(loadSolution(d)));

test('in a revision of an approved plan, a draft without a case is still a fault', () => {
  const d = variant(dir, (c) => cpSync(path.join(c, 'spec/solution-spec.draft.yaml'), path.join(c, 'spec/solution-spec.yaml')));
  assert.deepEqual(accepts(d), ['cases', 'missing', 'comment']);
  assert.doesNotMatch(page(d), /no test cases yet/);
});

test('a plan part way through getting its cases counts those it has', () => {
  const d = variant(dir, (c, file) => writeFileSync(file, `${readFileSync(file, 'utf8')}\nExample:\nGiven a client\nThen one reminder\n`));
  assert.deepEqual(accepts(d), ['cases', 'missing', 'comment']);
  assert.match(new JSDOM(page(d)).window.document.body.textContent, /requirements?, 1 test case · /);
});

test('a draft that does not parse is reported, not called case-less', () => {
  const d = variant(dir, (c, file) => writeFileSync(file, 'Feature: remind.at-most-weekly\n\nExample:\nGiven a step\nnot a step\n'));
  assert.equal(loadSolution(d).loadProblems.length, 1);
  assert.match(page(d), /cases unavailable/);
});

test('print-statements gives the wording of drafts and approved files, and never a case', () => {
  const flat = (o) => Object.entries(o).flatMap(([g, r]) => Object.entries(r).map(([n, s]) => [`${g}.${n}`, s]));
  const one = (s) => s.replace(/\s+/g, ' ').trim();
  for (const d of [dir, FIXTURE]) {
    const { statements: got, problems } = statementsOf(d);
    assert.deepEqual(problems, []);
    const listed = flat(got);
    assert.ok(listed.length > 3);
    for (const [key, s] of listed) assert.equal(s, one(statements.get(key)), key);
  }
});

test('print-statements refuses a step with no Example above it, without quoting it', () => {
  writeFileSync(path.join(root, 'remind', 'after-a-week.draft.feature'), 'Feature: remind.after-a-week\n\nWhat went out in a\ngiven week.\n');
  assert.deepEqual(statementsOf(dir).problems, [], 'lower case is prose');
  for (const line of ['  Given a secret case', 'Scenario : a secret case', '* a secret case']) {
    const d = variant(dir, (c, file) => writeFileSync(file, `${readFileSync(file, 'utf8')}\n${line}\n`));
    const { problems } = statementsOf(d);
    assert.equal(problems.length, 1, line);
    assert.match(problems[0], /^remind\.at-most-weekly: /);
    assert.doesNotMatch(problems[0], /secret/);
  }
});
