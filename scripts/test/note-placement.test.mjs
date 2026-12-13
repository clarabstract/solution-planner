// A note on an item is placed after the block that first shows the item in
// full; notes blocks collect the rest.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { highItems, renderPage as renderMarked } from '../page.mjs';
import { withoutMarkers } from './helpers.mjs';
const renderPage = (...a) => withoutMarkers(renderMarked(...a));
import { buildModel, problemLines } from '../resolve.mjs';
import { allIds, balanceErrors, fixtureLoaded } from './helpers.mjs';

const build = (edit = () => {}) => {
  const l = fixtureLoaded();
  edit(l.presentation);
  return buildModel(l);
};
const keysOf = (notes) => notes.map((n) => n.key);
const placedAt = (m, s, b) => keysOf(m.sections[s].blocks[b].placed);
const notesIn = (m, s, b) => keysOf(m.sections[s].blocks[b].notes);
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a)));

test('placement: after the first components, requirements, constraints or no-gos block that shows the item', () => {
  const m = build();
  // section 4: block 1 is a map, block 2 the components
  assert.deepEqual(placedAt(m, 3, 0), [], 'a map does not show an item in full');
  assert.deepEqual(m.sections[2].blocks[0].placed, [], 'nor does a flow');
  assert.deepEqual(placedAt(m, 3, 1), ['wording-is-a-skill', 'one-call-per-invoice', 'not-breaking', 'due-rule-in-script']);
  assert.deepEqual(placedAt(m, 4, 0), ['week-is-seven-days']);
  assert.deepEqual(placedAt(m, 6, 0), ['billing-roadmap-owner'], 'the constraints block');
  // the no-gos block lists only taking-payment, so the note on multiple-contacts is not placed
  assert.deepEqual(placedAt(m, 6, 1), []);
  // a section, a group, the spec and the whole plan are never placed
  for (const k of ['small-enough', 'one-remind-activity', 'budget-unconfirmed', 'no-sms', 'one-contact-per-client']) {
    assert.equal(m.notes.find((n) => n.key === k).placedAt, undefined, k);
  }
});

test('placement: a connection note goes after the first components block showing either end', () => {
  const m = build((p) => p.story[0].blocks.push({ block: 'components', items: ['solution-spec.components.write-reminder'] }));
  assert.deepEqual(placedAt(m, 0, 2), ['wording-is-a-skill', 'one-call-per-invoice']);
  assert.ok(!placedAt(m, 3, 1).includes('one-call-per-invoice'));
});

test('placement on the page: its own element after the block, high first, same note markup', () => {
  const m = build();
  const html = renderPage(m);
  assert.deepEqual(balanceErrors(html), []);
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
  // the block keeps its id; the notes follow it directly, in an element of their own
  assert.match(html, /<\/div><div class="block-notes placed-notes" id="s4-b2-notes">/);
  assert.ok(html.indexOf('id="s4-b2"') < html.indexOf('id="s4-b2-notes"'));
  const placed = between(html, 'id="s4-b2-notes"', 'id="s4-b3"');
  for (const k of ['wording-is-a-skill', 'one-call-per-invoice', 'not-breaking', 'due-rule-in-script']) {
    assert.match(placed, new RegExp(`<aside class="note [^"]*" id="note-\\d+" data-note="${k}">`), k);
  }
  const high = placed.indexOf('lvl-high');
  assert.ok(high > -1 && high < placed.indexOf('data-fold="normal"'), 'high first, the rest in the normal fold');
  // nothing placed, no element
  assert.doesNotMatch(html, /id="s4-b1-notes" class|id="s6-b1-notes"/);
});

test('no repetition: a later notes block leaves out a placed note', () => {
  const m = build();
  // the last section's notes block has no filter
  const last = notesIn(m, 7, 0);
  assert.ok(!last.includes('wording-is-a-skill'));
  assert.ok(!last.includes('week-is-seven-days'));
  assert.deepEqual(last.sort(), ['budget-unconfirmed', 'no-sms', 'one-contact-per-client', 'one-remind-activity', 'small-enough'].sort());
  // a notes block before the item's block still shows it, and so does the placement
  const m2 = build((p) => p.story[0].blocks.push({ block: 'notes', on: 'solution-spec.components' }));
  assert.ok(notesIn(m2, 0, 2).includes('wording-is-a-skill'));
  assert.ok(placedAt(m2, 3, 1).includes('wording-is-a-skill'));
});

test('a later notes block shows a placed note again only when its on names that note\'s own target', () => {
  const m = build((p) => p.story.at(-1).blocks.push(
    { block: 'notes', on: 'solution-spec.components.write-reminder' },
    { block: 'notes', on: 'solution-spec.components.send-reminders' },
    { block: 'notes', on: 'solution-spec.components.send-reminders.owns' },
  ));
  assert.deepEqual(notesIn(m, 7, 1), ['wording-is-a-skill']);
  assert.deepEqual(notesIn(m, 7, 2), [], 'the note is on a field of it, not on it');
  assert.deepEqual(notesIn(m, 7, 3), ['due-rule-in-script']);
  // links still land where the note first appears
  assert.equal(m.noteHome.get(m.notes[0].id), 's4-b2-notes');
});

test('remaining: every note not shown anywhere earlier, filtered by kinds and on as usual', () => {
  const m = build((p) => (p.story.at(-1).blocks = [{ block: 'notes', kinds: ['unresolved'], remaining: true }, { block: 'notes', remaining: true }]));
  assert.deepEqual(notesIn(m, 7, 0), ['budget-unconfirmed']);
  // the rest are collected in sections 1, 4 and 5, or by the block before
  assert.deepEqual(notesIn(m, 7, 1), ['no-sms']);
  assert.deepEqual(m.problems.uncollected, []);
  // early in the story it still leaves out notes placed later
  const m2 = build((p) => p.story[0].blocks.push({ block: 'notes', remaining: true }));
  assert.deepEqual(notesIn(m2, 0, 2).sort(), ['budget-unconfirmed', 'no-sms', 'one-remind-activity', 'small-enough'].sort());
  // the schema-free check: remaining must be a boolean
  const m3 = build((p) => (p.story.at(-1).blocks[0].remaining = 'yes'));
  assert.match(m3.problems.other.join('\n'), /remaining must be true or false/);
});

test('check: a note neither placed nor collected', () => {
  const m = build((p) => {
    p.story.pop();
    p.story[0].blocks.pop(); // the left-out notes block
  });
  const keys = m.problems.uncollected.map((u) => u.note.key).sort();
  assert.deepEqual(keys, ['budget-unconfirmed', 'no-sms', 'one-contact-per-client']);
  assert.match(problemLines(m).join('\n'), /Note shown nowhere in the story/);
  // with no notes block at all, a placed note is still not reported
  const m2 = build((p) => p.story.forEach((s) => (s.blocks = s.blocks.filter((b) => b.block !== 'notes'))));
  assert.ok(!m2.problems.uncollected.some((u) => u.note.key === 'wording-is-a-skill'));
});

test('links to a note land where its card first appears', () => {
  const m = build();
  const byKey = (k) => m.notes.find((n) => n.key === k);
  assert.equal(m.noteHome.get(byKey('wording-is-a-skill').id), 's4-b2-notes');
  assert.equal(m.noteHome.get(byKey('billing-roadmap-owner').id), 's7-b1-notes');
  assert.equal(m.noteHome.get(byKey('one-contact-per-client').id), 's1-b2', 'collected before anything shows it');
  assert.equal(m.noteHome.get(byKey('no-sms').id), 's8-b1');
  const html = renderPage(m);
  const id = byKey('wording-is-a-skill').id;
  assert.match(highItems(m).find((r) => r.note).link, new RegExp(`href="#${id}"`));
  assert.equal((html.match(new RegExp(`id="${id}"`, 'g')) ?? []).length, 1);
  assert.ok(between(html, 'id="s4-b2-notes"', 'id="s4-b3"').includes(`id="${id}"`));
});

// The doc page (doc-page.mjs) places them the same way, under the same ids.
test('doc page: placed notes follow their block under the same id, high first, each note written out once where it first appears', async () => {
  const { JSDOM } = await import('jsdom');
  const { renderDocPage } = await import('../doc-page.mjs');
  const m = build();
  const html = renderDocPage(m);
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
  const d = new JSDOM(html).window.document;
  const block = d.getElementById('s4-b2');
  const placed = d.getElementById('s4-b2-notes');
  assert.ok(placed && block.compareDocumentPosition(placed) & 4, 'after the block');
  assert.equal(block.nextElementSibling, placed, 'directly after it');
  for (const k of ['wording-is-a-skill', 'one-call-per-invoice', 'not-breaking', 'due-rule-in-script']) {
    const n = m.notes.find((x) => x.key === k);
    const el = d.getElementById(n.id);
    assert.ok(el && placed.contains(el), k);
    assert.equal(el.getAttribute('data-target'), `note:${k}`);
  }
  const high = placed.querySelector('[data-attention="high"]');
  const fold = placed.querySelector('[data-fold="normal"]');
  assert.ok(high && fold && high.compareDocumentPosition(fold) & 4, 'high first, the rest in the normal fold');
  assert.equal(d.getElementById('s4-b1-notes'), null);
  assert.equal(d.getElementById('s6-b1-notes'), null);
  // links land where the note first appears
  const id = m.notes.find((x) => x.key === 'wording-is-a-skill').id;
  assert.ok(d.querySelector(`.doc-callout a[href="#${id}"]`), 'from Look at these first');
  for (const k of ['one-contact-per-client', 'no-sms']) assert.ok(d.getElementById(m.notes.find((x) => x.key === k).id).closest(`#${m.noteHome.get(m.notes.find((x) => x.key === k).id)}`), k);
});
