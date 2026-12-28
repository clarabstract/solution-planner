// A rating counts only for the text it was made of.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { itemSums, unratedItems } from '../unrated-items.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'unrated-items.mjs');
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const lines = (text) => text.trim().split('\n');
const before = itemSums(fixtureLoaded());
// the references whose sum an edit changes
const changedBy = (edit) => {
  const loaded = fixtureLoaded();
  edit(loaded);
  return [...itemSums(loaded)].filter(([ref, of]) => before.get(ref) !== of).map(([ref]) => ref).sort();
};
const requirement = (l) => l.requirements.get('remind.after-a-week');

test('every item and note has a sum', () => {
  for (const ref of ['solution-spec.components.billing-service', 'solution-spec.connections.script-reads-billing', 'solution-spec.constraints.existing-billing', 'solution-spec.no-gos.taking-payment', 'requirements.remind.after-a-week', 'notes.no-sms']) assert.match(before.get(ref) ?? '', /^[\w-]{16}$/, ref);
});

test('new wording changes the sum of the item, and of a component responsible for it', () => {
  const holders = Object.entries(fixtureLoaded().spec.components).filter(([, c]) => c.requirements?.some((r) => String(r).endsWith('remind.after-a-week'))).map(([k]) => `solution-spec.components.${k}`);
  assert.ok(holders.length);
  assert.deepEqual(changedBy((l) => { requirement(l).statement += ' Even on a holiday.'; }), ['requirements.remind.after-a-week', ...holders].sort());
  assert.deepEqual(changedBy((l) => { l.spec['no-gos']['taking-payment'] = 'Something else'; }), ['solution-spec.no-gos.taking-payment']);
  const [note] = fixtureLoaded().presentation.notes;
  assert.deepEqual(changedBy((l) => { l.presentation.notes[0].text = 'Something else'; }), [`notes.${note.key}`]);
});

test('new stakes change every sum, and a new problem none', () => {
  assert.deepEqual(changedBy((l) => { l.spec.stakes = 'People get hurt'; }), [...before.keys()].sort());
  assert.deepEqual(changedBy((l) => { l.spec.problem = 'Something else'; }), []);
});

test('test cases, levels, spacing and where an item came from do not', () => {
  assert.deepEqual(changedBy((l) => {
    assert.ok(requirement(l).items.length);
    requirement(l).items = [];
    requirement(l).statement = requirement(l).statement.replace(/ /g, '\n  ');
    l.presentation.notes[0].level = 'high';
    l.provenance = {};
  }), []);
});

test('a rating with no sum, or of another text, counts for nothing', () => {
  const loaded = fixtureLoaded();
  const items = Object.fromEntries([...before].map(([ref, of]) => [ref, { level: 'skip', of }]));
  loaded.ratings = { items };
  assert.deepEqual(unratedItems(loaded), []);
  delete items['notes.no-sms'].of;
  items['requirements.remind.after-a-week'].of = 'another';
  delete items['solution-spec.no-gos.taking-payment'];
  delete items['solution-spec.no-gos.multiple-contacts'].level;
  assert.deepEqual(unratedItems(loaded).map((u) => [u.ref, u.rated]).sort(), [['notes.no-sms', true], ['requirements.remind.after-a-week', true], ['solution-spec.no-gos.multiple-contacts', false], ['solution-spec.no-gos.taking-payment', false]]);
});

test('the command lists what is left, says when nothing is, and never quotes a broken file', () => {
  const dir = path.join(mkdtempSync(path.join(os.tmpdir(), 'unrated-')), 'plan');
  temps.push(path.dirname(dir));
  cpSync(FIXTURE, dir, { recursive: true });
  const ratings = path.join(dir, 'review', 'attention.json');
  const all = run(dir, '--all');
  assert.equal(all.status, 0, all.stderr);
  assert.deepEqual(lines(all.stdout), [...before].map(([ref, of]) => `${ref} [of ${of}]`));
  const items = Object.fromEntries([...before].map(([ref, of]) => [ref, { level: 'skip', of }]));
  const was = JSON.parse(readFileSync(ratings, 'utf8'));
  writeFileSync(ratings, JSON.stringify({ ...was, items }));
  const none = run(dir);
  assert.equal(none.status, 0, none.stderr);
  assert.match(none.stdout, /^NONE LEFT/);
  items['notes.no-sms'].of = 'another';
  writeFileSync(ratings, JSON.stringify({ ...was, items }));
  const one = run(dir);
  assert.equal(one.status, 1);
  assert.deepEqual(lines(one.stdout), [`notes.no-sms [of ${before.get('notes.no-sms')}]`]);
  assert.match(one.stderr, /1 to be rated: 0 with no rating, 1 with one of another text/);
  writeFileSync(ratings, '{ not json');
  const unread = run(dir);
  assert.equal(unread.status, 2);
  assert.equal(unread.stdout, '');
  const feature = path.join(dir, 'spec', 'requirements', 'remind', 'after-a-week.feature');
  writeFileSync(feature, 'SECRET line\n');
  const broken = run(dir, '--all');
  assert.equal(broken.status, 2);
  assert.doesNotMatch(broken.stdout + broken.stderr, /SECRET/);
  assert.equal(run().status, 2);
  assert.equal(run(dir, 'extra').status, 2);
});
