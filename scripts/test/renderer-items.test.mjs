// The renderer changes asked for after the first review, one test each.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { renderDocPage } from '../doc-page.mjs';
import { parseFeature } from '../load.mjs';
import { buildModel, resolveRef } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

const C = (k) => `solution-spec.components.${k}`;
const page = (edit = () => {}) => {
  const l = fixtureLoaded();
  edit(l);
  const m = buildModel(l);
  const html = renderDocPage(m);
  return { m, html, d: new JSDOM(html).window.document };
};

test('1. every normal item sits in a fold, so High only can hide it', () => {
  const { d } = page();
  // an item's own entry with no level mark is normal: it sits in a normal fold (or inside another item);
  // connections carry no level of their own
  const bare = [...d.querySelectorAll('main .doc-item:not([data-attention]):not(.doc-connection)')]
    .filter((e) => !e.closest('details[data-fold="normal"]') && !e.parentElement.closest('.doc-item, .doc-marker'))
    .map((e) => e.id || e.getAttribute('data-target'));
  assert.deepEqual(bare, []);
  assert.ok(d.querySelector('details.doc-level-fold.doc-level-quiet[data-fold="normal"][open]'), 'a group with no high or low items gets a quiet fold');
});

test('3. a group arrow drawn as one, over members whose labels differ, is reported', () => {
  const { m } = page((l) => {
    l.presentation.story[1].blocks[0] = {
      block: 'map',
      layers: [['~', '~', '~', C('send-reminders')], [C('billing-service'), C('write-reminder'), C('client-directory')]],
      groups: [{ title: 'Asked', items: [C('billing-service'), C('write-reminder'), C('client-directory')] }],
      labels: { 'solution-spec.connections.script-reads-billing': 'asks' },
    };
  });
  assert.match(m.problems.other.join('\n'), /arrows between group "Asked" and send-reminders are drawn as one, but their labels differ \(script-reads-billing: "asks", script-gets-wording: none, script-reads-clients: none\); it shows "asks"/);
  // the same labels on all of them is fine
  const same = page((l) => {
    l.presentation.story[1].blocks[0] = {
      block: 'map',
      layers: [['~', '~', '~', C('send-reminders')], [C('billing-service'), C('write-reminder'), C('client-directory')]],
      groups: [{ title: 'Asked', items: [C('billing-service'), C('write-reminder'), C('client-directory')] }],
    };
  });
  assert.doesNotMatch(same.m.problems.other.join('\n'), /drawn as one/);
});

test('4. a note on a top-level field sits beside it in the facts block; the header says what its notes are on', () => {
  const { m, d } = page((l) => l.presentation.notes.push({ key: 'stakes-guess', kind: 'inferred', on: 'solution-spec.stakes', text: 'Stakes were guessed.' }));
  assert.deepEqual(resolveRef('solution-spec.stakes', m.index).anchor, { type: 'field', key: 'stakes' });
  const facts = d.querySelector('dl.doc-facts');
  assert.ok([...facts.querySelectorAll('dt')].some((x) => x.textContent === 'Stakes'));
  const marker = [...d.querySelectorAll('details.doc-marker')].find((x) => x.querySelector('summary').textContent === '1 note on Stakes');
  assert.ok(marker && facts.compareDocumentPosition(marker) & 4, 'after the facts');
  assert.match(marker.textContent, /Stakes were guessed/);
  const header = d.querySelector('header.top');
  assert.doesNotMatch(header.textContent, /Stakes were guessed/);
  assert.ok([...header.querySelectorAll('summary')].some((x) => x.textContent === '1 note on the whole plan'));
});

test('4b. a note on a fact is not repeated when a notes block of the same section writes it out', () => {
  const summaries = (d) => [...d.querySelectorAll('details.doc-marker > summary')].map((x) => x.textContent);
  const note = { key: 'stakes-guess', kind: 'provisional', on: 'solution-spec.stakes', title: 'Stakes are a guess', text: 'Stakes were guessed.' };
  const collect = { block: 'notes', kinds: ['provisional'], on: 'solution-spec.stakes' };
  const here = page((l) => { l.presentation.notes.push(note); l.presentation.story[0].blocks.push(collect); });
  assert.ok(!summaries(here.d).includes('1 note on Stakes'));
  assert.equal(here.d.querySelectorAll('#section-1 [data-target="note:stakes-guess"]').length, 1);
  // collected in another section, the fact still points to it
  const later = page((l) => { l.presentation.notes.push(note); l.presentation.story[1].blocks.push(collect); });
  assert.ok(summaries(later.d).includes('1 note on Stakes'));
});

test('every connection is on one map at the top of the connections, each arrow a link to its connection', () => {
  const { m, d } = page((l) => { l.spec.components.alone = { ...l.spec.components['write-reminder'], requirements: [] }; });
  const section = d.getElementById('reference-connections');
  const map = section.querySelector('svg.map');
  assert.ok(map.compareDocumentPosition(section.querySelector('.doc-item')) & 4, 'above the list');
  assert.deepEqual([...map.querySelectorAll('a.edge-link')].map((a) => a.getAttribute('href')).sort(), m.connections.map((c) => `#connection-${c.key}`).sort());
  for (const a of map.querySelectorAll('a.edge-link')) assert.ok(d.getElementById(a.getAttribute('href').slice(1)));
  assert.match(section.querySelector('figcaption').textContent, /Not connected to anything: alone/);
  const none = page((l) => { l.spec.connections = {}; });
  assert.equal(none.d.querySelector('#reference-connections svg'), null);
});

test('5. the strip shows every high row, with no "more" fold', () => {
  const { d } = page((l) => {
    for (let i = 0; i < 9; i++) l.presentation.notes.push({ key: `extra-${i}`, kind: 'inferred', level: 'high', text: `Extra ${i}.` });
  });
  const strip = d.querySelector('section.doc-callout');
  assert.equal(strip.querySelectorAll(':scope > ul > li').length, 13);
  assert.equal(strip.querySelector('details'), null);
});

test('7. an outside name with a dot or colon stays a plain name; a real reference still resolves', () => {
  const { m, html } = page((l) => {
    l.presentation.story[1].blocks[0].layers[0] = ['~', 'Node.js', '~'];
    l.presentation.story[1].blocks[0].subtitles = { 'Node.js': 'the runtime' };
    l.presentation.story[2].blocks[0].steps[0].from = 'ops: on call';
  });
  const map = m.sections[1].blocks[0];
  assert.ok(map.layers[0].some((c) => c.outside && c.name === 'Node.js'));
  assert.equal(map.subtitles.get('outside:Node.js'), 'the runtime');
  assert.deepEqual(m.sections[2].blocks[0].steps[0].from, { name: 'ops: on call' });
  assert.match(html, />Node\.js</);
  assert.ok(!m.problems.unresolved.some((u) => /Node\.js|ops: on call/.test(u.ref)));
  // a typo under a known root is still reported, not drawn as a name
  const typo = page((l) => (l.presentation.story[1].blocks[0].layers[0] = ['~', 'solution-spec.components.nope', '~']));
  assert.ok(typo.m.problems.unresolved.some((u) => u.ref === 'solution-spec.components.nope'));
});

test('8. Gherkin tags and Examples descriptions are shown, and cases are numbered through Rules', () => {
  const req = parseFeature(`@slow
Feature: a.b

Statement.

@smoke
Example:
Given one

Rule: second
Example:
Given two

Example:
Given three

Scenario Outline: table
Given <x>

@edge
Examples: corners
Only the corners.
| x |
| 1 |
`);
  assert.deepEqual(req.tags, ['@slow']);
  const m = buildModel(fixtureLoaded());
  const r = m.requirements.find((x) => x.key === 'remind.at-most-weekly');
  Object.assign(r, { tags: req.tags, background: req.background, items: req.items });
  const cases = new JSDOM(renderDocPage(m)).window.document.getElementById('requirement-remind.at-most-weekly').querySelector('[data-cases-fold]');
  const html = cases.innerHTML;
  assert.match(html, /<code>@slow<\/code>/);
  assert.match(html, /Example 1<\/h5>.*?<code>@smoke<\/code>/s);
  assert.match(html, /Example 2<\/h5>/);
  assert.match(html, /Example 3<\/h5>/, 'numbering carries on inside the Rule');
  assert.match(html, /<code>@edge<\/code>.*Only the corners\./s);
  assert.match(html, /<caption>Examples: corners<\/caption>/);
});

test('8. a fact that is a list or a mapping is shown as one', () => {
  const { html } = page((l) => {
    l.spec.budget = ['a day', { review: 'an hour' }];
  });
  assert.doesNotMatch(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ''), /\[object Object\]/);
  assert.match(html, /<dt>Budget<\/dt><dd><ul><li><p>a day<\/p><\/li><li><ul><li><strong>review:<\/strong> <p>an hour<\/p><\/li><\/ul><\/li><\/ul>/);
});

test('8. no <details> directly inside a <ul>', () => {
  const { html } = page();
  // a details right after a list opens or after one of its items ends is a child of the list
  assert.doesNotMatch(html, /<[uo]l\b[^>]*>\s*<details|<\/li>\s*<details/);
});
