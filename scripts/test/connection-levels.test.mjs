// Every item the rater can rate shows its level on the page: a connection
// rated Skip is folded away like a constraint, and every marked item carries
// the data-attention its rating gives.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { PAGE_LEVEL } from 'review-viewer/attention.mjs';
import { renderDocPage } from '../doc-page.mjs';
import { foldedCounts, countLine } from '../plan-counts.mjs';
import { buildModel } from '../resolve.mjs';
import { fixtureLoaded, rate } from './helpers.mjs';

const KEY = 'script-reads-billing';
const OTHER = 'script-gets-wording';

test('a connection rated Skip is in the rated Skip fold, marked low, and counted', () => {
  const l = rate(fixtureLoaded(), { [`solution-spec.connections.${KEY}`]: 'skip', [`solution-spec.connections.${OTHER}`]: 'review' });
  const m = buildModel(l);
  assert.equal(m.connections.find((c) => c.key === KEY).lvl, 'low');
  assert.equal(m.connections.find((c) => c.key === OTHER).lvl, 'high');
  assert.deepEqual(foldedCounts(m), [['connection', 1]]);
  assert.doesNotMatch(countLine(m), /to review/); // the page counts what is left live
  const { document } = new JSDOM(renderDocPage(m)).window;
  const el = (key) => document.querySelector(`[data-target="on:solution-spec.connections.${key}"]`);
  assert.equal(el(KEY).getAttribute('data-attention'), 'low');
  assert.equal(el(OTHER).getAttribute('data-attention'), 'high');
  const fold = el(KEY).closest('details');
  assert.match(fold.querySelector('summary').textContent, /1 connection rated Skip/);
  assert.equal(el(OTHER).closest('details')?.querySelector('summary')?.textContent.includes('rated Skip') ?? false, false);
});

test('connections count toward the one-in-five Review budget', () => {
  const m0 = buildModel(fixtureLoaded());
  const total = m0.components.length + m0.requirements.length + m0.connections.length + m0.constraints.length + m0.noGos.length + m0.notes.length;
  const atLimit = Math.floor(total / 5);
  const others = [...m0.components.map((c) => `solution-spec.components.${c.key}`), ...m0.constraints.map((c) => `solution-spec.constraints.${c.key}`), ...m0.noGos.map((c) => `solution-spec.no-gos.${c.key}`)];
  const refs = Object.fromEntries(others.slice(0, atLimit).map((r) => [r, 'review']));
  assert.equal(Object.keys(refs).length, atLimit, 'the fixture has enough items');
  const attention = (r) => buildModel(rate(fixtureLoaded(), r)).problems.attention.join('\n');
  assert.equal(attention(refs), '');
  // one more, and it is a connection: over the line
  const over = attention({ ...refs, [`solution-spec.connections.${m0.connections[0].key}`]: 'review' });
  assert.match(over, new RegExp(`${atLimit + 1} of ${total} items are rated Review`));
});

test('every rated item on the page carries the data-attention its rating gives', () => {
  const l = fixtureLoaded();
  const m0 = buildModel(l);
  // rate every item of every kind, cycling through the levels
  const levels = ['review', 'skip', 'maybe'];
  const refs = {};
  let i = 0;
  const add = (ref) => { refs[ref] = levels[i++ % levels.length]; };
  for (const c of m0.components) add(`solution-spec.components.${c.key}`);
  for (const c of m0.connections) add(`solution-spec.connections.${c.key}`);
  for (const c of m0.constraints) add(`solution-spec.constraints.${c.key}`);
  for (const c of m0.noGos) add(`solution-spec.no-gos.${c.key}`);
  for (const r of m0.requirements) add(`requirements.${r.key}`);
  for (const n of m0.notes.filter((x) => x.key)) add(`notes.${n.key}`);
  rate(l, refs);
  const { document } = new JSDOM(renderDocPage(buildModel(l))).window;
  let checked = 0;
  for (const [ref, level] of Object.entries(refs)) {
    const target = ref.startsWith('notes.') ? `note:${ref.slice(6)}` : `on:${ref}`;
    const els = [...document.querySelectorAll(`[data-target="${target}"]`)];
    assert.ok(els.length, `${ref} is on the page`);
    const want = PAGE_LEVEL[level];
    for (const el of els) {
      if (want === 'normal') assert.ok(!el.hasAttribute('data-attention') || el.getAttribute('data-attention') === 'normal', ref);
      else assert.equal(el.getAttribute('data-attention'), want, ref);
      checked++;
    }
  }
  assert.ok(checked >= Object.keys(refs).length);
});
