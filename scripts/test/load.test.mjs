import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LoadError, countCases, loadSolution, parseFeature } from '../load.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

test('reads the draft spec when there is one', () => {
  const l = fixtureLoaded();
  assert.equal(l.isDraft, true);
  assert.equal(l.spec.solution, 'invoice-reminders');
  assert.ok(l.presentation.story.length >= 5);
});

test('finds every requirement and lets a draft file stand in', () => {
  const l = fixtureLoaded();
  assert.deepEqual([...l.requirements.keys()], [
    'integrations.weekly-round',
    'remind.after-a-week',
    'remind.at-most-weekly',
    'remind.gentler-for-long-standing',
    'report.what-went-out',
  ]);
  const g = l.requirements.get('remind.gentler-for-long-standing');
  assert.equal(g.draft, true);
  assert.match(g.statement, /phone|reach the bookkeeper/);
  assert.equal(g.items[0].steps.length, 4);
  assert.equal(l.requirements.get('remind.after-a-week').draft, false);
});

test('parses statement, rules, backgrounds, outlines and tables', () => {
  const r = fixtureLoaded().requirements;
  const weekly = r.get('remind.at-most-weekly');
  assert.equal(weekly.statement, 'A client gets at most one reminder per invoice per week.');
  assert.equal(weekly.background, null);
  assert.deepEqual(weekly.items.map((i) => i.kind), ['case', 'rule']);
  assert.equal(weekly.items[1].background.length, 1);
  assert.equal(weekly.items[1].items.length, 2);
  assert.equal(countCases(weekly.items), 3);

  const outline = r.get('remind.after-a-week');
  assert.equal(outline.statement, 'A client gets a reminder once an invoice is more than a week\noverdue.');
  assert.equal(outline.background.length, 1);
  const sc = outline.items[0];
  assert.equal(sc.keyword, 'Scenario Outline');
  assert.deepEqual(sc.examples[0].header, ['days', 'reminders']);
  assert.equal(sc.examples[0].rows.length, 4);
  assert.equal(sc.examples[0].name, 'Around the threshold');

  const report = r.get('report.what-went-out');
  const [given, , , then] = report.items[0].steps;
  assert.equal(given.table.length, 3);
  assert.match(then.docString, /bounced <check it>/);
});

test('an unreadable spec or presentation is a LoadError', () => {
  assert.throws(() => loadSolution(`${FIXTURE}-missing`), LoadError);
});

test('invalid Gherkin throws from parseFeature', () => {
  assert.throws(() => parseFeature('this is not gherkin'));
});
