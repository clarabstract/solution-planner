// Notes have keys, and sections may: the reviewer's answers point at them.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { renderDocPage } from '../doc-page.mjs';
import { buildModel } from '../resolve.mjs';
import { targetsOf } from '../review-targets.mjs';
import { fixtureLoaded } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const schema = JSON.parse(readFileSync(path.join(here, '..', '..', 'references', 'presentation.schema.json'), 'utf8'));
const validate = new Ajv({ allErrors: true, strict: true }).compile(schema);
const other = (edit) => {
  const l = fixtureLoaded();
  edit(l.presentation);
  return buildModel(l).problems.other.join('\n');
};

test('check: a note with no key, a key that is not kebab-case, or a key used twice', () => {
  assert.match(other((p) => delete p.notes[1].key), /notes\[1\]: key is missing/);
  assert.match(other((p) => (p.notes[1].key = 'One Call')), /notes\[1\]: key "One Call" is not kebab-case/);
  assert.match(other((p) => (p.notes[2].key = p.notes[0].key)), /notes\[2\]: key "wording-is-a-skill" is used by another note/);
  assert.doesNotMatch(other(() => {}), /key/);
});

test('check: a section key that is not kebab-case or is used twice', () => {
  assert.match(other((p) => (p.story[0].key = 'The_Problem')), /story\[0\]: key "The_Problem" is not kebab-case/);
  assert.match(other((p) => (p.story[2].key = 'whole-shape')), /story\[2\]: key "whole-shape" is used by another section/);
});

test('schema: key is required on a note, kebab-case; optional on a section', () => {
  const p = () => structuredClone(fixtureLoaded().presentation);
  const a = p();
  delete a.notes[0].key;
  assert.equal(validate(a), false);
  const b = p();
  b.notes[0].key = 'Not Kebab';
  assert.equal(validate(b), false);
  const c = p();
  c.story[0].key = 'bad key';
  assert.equal(validate(c), false);
  const d = p();
  delete d.story[1].key;
  assert.equal(validate(d), true, JSON.stringify(validate.errors));
});

test('every note card carries its key; the static page has no review controls', () => {
  const m = buildModel(fixtureLoaded());
  const html = renderDocPage(m);
  for (const n of m.notes) assert.match(html, new RegExp(`data-target="note:${n.key}"`));
  assert.doesNotMatch(html, /REVIEW_SERVER = |class="rv-/);
});

test('walkthrough addresses: by key, else by title; blocks by type and position; repeated titles numbered', () => {
  const l = fixtureLoaded();
  l.presentation.story.push({ title: 'The problem', blocks: [{ block: 'facts', fields: ['budget'] }, { block: 'notes' }, { block: 'facts', fields: ['stakes'] }] });
  const t = targetsOf(buildModel(l));
  const at = t.walkthrough.map((w) => w.at);
  assert.equal(at[0], 'summary');
  assert.ok(at.includes('story.the-problem'));
  assert.ok(at.includes('story.whole-shape'), 'the key wins over the title');
  assert.ok(at.includes('story.whole-shape.map-1'));
  assert.ok(at.includes('story.the-script-and-its-neighbours.map-1'));
  assert.ok(at.includes('story.the-problem-2'));
  assert.ok(at.includes('story.the-problem-2.facts-2'));
  assert.equal(t.walkthrough.find((w) => w.at === 'story.the-problem-2.facts-2').dom, `s${l.presentation.story.length}-b3`);
  assert.equal(t.notes.length, 11);
  assert.ok(t.items.some((i) => i.on === 'solution-spec.connections.script-reads-billing' && i.dom === 'connection-script-reads-billing'));
});
