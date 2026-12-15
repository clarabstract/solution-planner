// Attention on single owns / does-not lines: high flags, low dims.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { JSDOM } from 'jsdom';
import { documentIn } from 'review-viewer/document-data.mjs';
import { renderDocPage } from '../doc-page.mjs';
import { foldedCounts } from '../plan-counts.mjs';
import { buildModel, problemLines } from '../resolve.mjs';
import { balanceErrors, fixtureLoaded } from './helpers.mjs';

const C = (k, f) => `solution-spec.components.${k}.${f}`;
const WHY = 'Someone else has to write it; see {solution-spec.components.write-reminder}.';
const FLAG = { on: C('send-reminders', 'does-not'), item: 'write the wording', level: 'high', why: WHY };

// The fixture with these entries added to its attention list.
function withFlags(...entries) {
  const l = fixtureLoaded();
  l.presentation.attention.push(...(entries.length ? entries : [FLAG]));
  return l;
}
const build = (...e) => buildModel(withFlags(...e));
const attention = (...e) => build(...e).problems.attention.join('\n');
// the page, parsed
const pageOf = (m, opts) => {
  const html = renderDocPage(m, opts);
  return { html, d: new JSDOM(html).window.document, data: documentIn(html) };
};
const entryOf = (d, key) => d.getElementById(`component-${key}`);
// the lines a preview of a component shows, marked ones as { text, mark }: the page draws them from its data
const peekLines = (data, key) => data.items[`component-${key}`].peek.fields.flatMap((f) => f.value);
const stripOf = (d) => d.querySelector('section.doc-callout[aria-label="Look at these first"]');
const componentOf = (m, key) => m.componentsByKey.get(key);

test('line flag: it marks the line and leaves the component at its own level', () => {
  const m = build();
  const c = componentOf(m, 'send-reminders');
  assert.equal(c.lvl, 'normal');
  assert.deepEqual(c.flaggedLines, [{ field: 'does-not', line: 'write the wording', why: WHY }]);
  assert.doesNotMatch(problemLines(m).join('\n'), /covers no component|Unresolved|line was|only goes/);
});

test('line flag: the reference entry marks it in words, with the why, and says how many while closed', () => {
  const { html, d } = pageOf(build());
  assert.deepEqual(balanceErrors(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')), []);
  const entry = entryOf(d, 'send-reminders');
  assert.equal(entry.querySelector(':scope > details.doc-body > summary .doc-to-check').textContent, '1 line to check');
  const line = entry.querySelector('.doc-col li.doc-line-check');
  assert.equal(line.querySelector('.doc-level-mark').textContent, 'Check');
  assert.equal(line.querySelector('.doc-line-text').textContent, 'write the wording');
  assert.match(line.querySelector('.doc-line-why').innerHTML, /Someone else has to write it; see <a class="ref" href="#component-write-reminder"/);
  assert.equal(line.closest('.doc-col').querySelector('h5').textContent, 'Does not');
  // the line keeps its place: the next line follows it
  assert.equal(line.nextElementSibling.textContent, 'store history');
  // the component itself is not marked Review
  assert.equal(entry.querySelector(':scope > .doc-head [data-level-mark]'), null);
});

test('line flag: two on one component count as two, and the preview marks them', () => {
  const { d, data } = pageOf(build(FLAG, { on: C('send-reminders', 'owns'), item: 'which invoices are due a reminder', level: 'high', why: 'x' }));
  assert.equal(entryOf(d, 'send-reminders').querySelector('.doc-to-check').textContent, '2 lines to check');
  assert.equal(peekLines(data, 'send-reminders').filter((l) => l.mark === 'check').length, 2);
});

test('line flag: the strip lists it under its component and counts it', () => {
  const { d } = pageOf(build());
  const strip = stripOf(d);
  assert.equal(strip.querySelector('.doc-list-count').textContent, '5');
  const row = strip.querySelector('a[href="#component-send-reminders"]').closest('li');
  const sub = row.querySelector('ul.doc-sublines > li');
  assert.equal(sub.querySelector('.doc-tag').textContent, 'does not');
  assert.match(sub.textContent, /write the wording Someone else/);
  // under a component that is already high, its own row takes the lines
  const high = pageOf(build({ on: C('billing-service', 'owns'), item: componentOfLine('billing-service', 'owns'), level: 'high', why: 'y' })).d;
  const rows = [...stripOf(high).querySelectorAll(':scope > ul > li')].filter((li) => li.querySelector(':scope > a[href="#component-billing-service"]'));
  assert.equal(rows.length, 1);
  assert.ok(rows[0].querySelector('ul.doc-sublines'));
  assert.equal(stripOf(high).querySelector('.doc-list-count').textContent, '5');
});

function componentOfLine(key, field) {
  return [].concat(fixtureLoaded().spec.components[key][field])[0];
}

test('line flag: it keeps a low component out of the folds, so High only still shows it', () => {
  // client-directory is rated low in the fixture
  const m = build({ on: C('client-directory', 'does-not'), item: 'track invoices', level: 'high', why: 'z' });
  const { d } = pageOf(m);
  assert.equal(entryOf(d, 'client-directory').closest('details.doc-level-fold'), null, 'in no fold of components');
  assert.ok(entryOf(pageOf(buildModel(fixtureLoaded())).d, 'client-directory').closest('details.doc-level-fold'), 'folded without the flag');
  assert.ok(foldedCounts(buildModel(fixtureLoaded())).some(([k]) => k === 'component'));
  assert.ok(!foldedCounts(m).some(([k]) => k === 'component'), 'it is no longer counted as folded');
});

test('line flag check: a line that is no longer there is named', () => {
  const out = attention({ ...FLAG, item: 'write the words' });
  assert.match(out, /attention\[0\] \(solution-spec\.components\.send-reminders\.does-not\): no line of does-not reads "write the words"; the line was probably reworded/);
  assert.deepEqual(componentOf(build({ ...FLAG, item: 'write the words' }), 'send-reminders').flaggedLines, []);
  // the other list's line does not count
  assert.match(attention({ ...FLAG, on: C('send-reminders', 'owns') }), /no line of owns reads "write the wording"/);
});

test('line flag check: item anywhere else, a level other than high, no why, and a repeat', () => {
  for (const on of ['solution-spec.components.send-reminders', C('send-reminders', 'purpose'), 'solution-spec.components', 'requirements.remind']) {
    assert.match(attention({ ...FLAG, on }), /item only goes with an on that ends in owns or does-not/, on);
  }
  const m = build({ ...FLAG, level: 'normal' });
  assert.match(m.problems.attention.join('\n'), /a single line can only be rated high or low, not "normal"/);
  assert.deepEqual(componentOf(m, 'send-reminders').flaggedLines, []);
  assert.deepEqual(componentOf(m, 'send-reminders').lowLines, []);
  assert.equal(componentOf(m, 'send-reminders').lvl, 'normal');
  assert.match(attention({ ...FLAG, why: undefined }), /a high entry needs a why/);
  assert.match(attention(FLAG, FLAG), /is flagged twice/);
});

test('line flag check: flagged lines count towards too much rated high', () => {
  assert.deepEqual(buildModel(fixtureLoaded()).problems.attention, []);
  // the fixture has 28 items (4 are connections) and 4 high; two flagged lines make 6, one more than a fifth
  const second = { ...FLAG, on: C('send-reminders', 'does-not'), item: 'store history' };
  assert.match(attention(FLAG, second), /^6 of 28 items are rated Look, more than one in five; aim for about one in seven \(counting 2 flagged lines\)$/);
});

test('line flag: the line and why are escaped', () => {
  const l = withFlags({ ...FLAG, item: '<img src=x>', why: '<script>1</script>' });
  l.spec.components['send-reminders']['does-not'] = ['<img src=x>'];
  const { html, d } = pageOf(buildModel(l));
  const line = entryOf(d, 'send-reminders').querySelector('li.doc-line-check');
  assert.equal(line.querySelector('.doc-line-text').textContent, '<img src=x>');
  assert.equal(line.querySelector('.doc-line-why').textContent, '<script>1</script>');
  assert.doesNotMatch(html, /<img src=x>|<script>1<\/script>/);
});

test('line flag: the schema takes high and low, and refuses it elsewhere, at normal, or high without a why', () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'references', 'presentation.schema.json');
  const validate = new Ajv({ allErrors: true, strict: true }).compile(JSON.parse(readFileSync(file, 'utf8')));
  const ok = (entry) => validate(withFlags(entry).presentation);
  assert.ok(ok(FLAG), JSON.stringify(validate.errors));
  assert.ok(ok({ ...FLAG, on: C('send-reminders', 'owns') }));
  assert.ok(!ok({ ...FLAG, on: 'solution-spec.components.send-reminders' }));
  assert.ok(ok({ ...FLAG, level: 'low' }), JSON.stringify(validate.errors));
  assert.ok(ok({ on: FLAG.on, item: FLAG.item, level: 'low' }), JSON.stringify(validate.errors));
  assert.ok(!ok({ ...FLAG, level: 'low', on: 'solution-spec.components.send-reminders' }));
  assert.ok(!ok({ ...FLAG, level: 'normal' }));
  assert.ok(!ok({ ...FLAG, why: undefined }));
  assert.ok(!ok({ ...FLAG, item: '' }));
});

// ---- Low lines -------------------------------------------------------------

const LOW = { on: C('send-reminders', 'does-not'), item: 'write the wording', level: 'low' };
const lowLineIn = (root) => [...root.querySelectorAll('li.doc-line-routine')].find((li) => /write the wording/.test(li.textContent));

test('low line: dimmed on the reference entry and the preview, with a cue in words', () => {
  const m = build(LOW);
  const { d, data } = pageOf(m);
  assert.deepEqual(componentOf(m, 'send-reminders').lowLines, [{ field: 'does-not', line: 'write the wording', why: '' }]);
  const li = lowLineIn(entryOf(d, 'send-reminders'));
  assert.ok(li);
  assert.equal(li.getAttribute('title'), 'Routine');
  assert.equal(li.querySelector('.doc-sr-only').textContent.trim(), 'Routine:');
  assert.deepEqual(peekLines(data, 'send-reminders').filter((l) => l.mark).map((l) => [l.text, l.mark]), [['write the wording', 'routine']]);
});

test('low line: it keeps its place in the list', () => {
  const lines = (m) => [...entryOf(pageOf(m).d, 'send-reminders').querySelectorAll('.doc-col li')].map((li) => li.textContent.replace(/^Routine:\s*/, ''));
  const before = lines(buildModel(fixtureLoaded()));
  assert.ok(before.includes('write the wording'));
  assert.deepEqual(lines(build(LOW)), before);
});

test('low line: nothing in the strip, the counts, the level or the folds', () => {
  const base = buildModel(fixtureLoaded());
  const m = build(LOW, { on: C('client-directory', 'does-not'), item: 'track invoices', level: 'low' });
  assert.deepEqual(m.problems.attention, []);
  const links = (model) => [...stripOf(pageOf(model).d).querySelectorAll('a')].map((a) => a.getAttribute('href'));
  assert.deepEqual(links(m), links(base));
  assert.deepEqual(foldedCounts(m), foldedCounts(base));
  assert.equal(componentOf(m, 'send-reminders').lvl, 'normal');
  assert.equal(componentOf(m, 'client-directory').lvl, 'low');
  const { d } = pageOf(m);
  assert.equal(d.querySelector('.doc-to-check, .doc-line-check, .doc-sublines'), null);
  assert.ok(entryOf(d, 'client-directory').querySelector('li.doc-line-routine'));
});

test('low line: a why is only the title, as plain escaped text, and its references are checked', () => {
  const { d } = pageOf(build({ ...LOW, why: 'Zebra {solution-spec.components.write-reminder} "q" <b>' }));
  const entry = entryOf(d, 'send-reminders');
  assert.equal(lowLineIn(entry).getAttribute('title'), 'Routine: Zebra write-reminder "q" <b>');
  // only in the title: nowhere in the entry's text
  assert.doesNotMatch(entry.textContent, /Zebra/);
  assert.match(problemLines(build({ ...LOW, why: '{solution-spec.components.nope}' })).join('\n'), /Unresolved reference in attention\[0\]\.why/);
});

test('low line: beside a high line in a low component, only the high one is what lifts it out of the fold', () => {
  const m = build(
    { on: C('client-directory', 'does-not'), item: 'track invoices', level: 'high', why: 'z' },
    { on: C('client-directory', 'owns'), item: componentOfLine('client-directory', 'owns'), level: 'low' },
  );
  const c = componentOf(m, 'client-directory');
  assert.equal(c.flaggedLines.length, 1);
  assert.equal(c.lowLines.length, 1);
  assert.ok(!foldedCounts(m).some(([k]) => k === 'component'));
  const entry = entryOf(pageOf(m).d, 'client-directory');
  assert.equal(entry.querySelector('.doc-to-check').textContent, '1 line to check');
  assert.ok(entry.querySelector('li.doc-line-routine'));
});

test('low line check: both high and low is reported and shows as high, in either order', () => {
  for (const pair of [[FLAG, LOW], [LOW, FLAG]]) {
    const m = build(...pair);
    assert.match(m.problems.attention.join('\n'), /"write the wording" is rated both high and low; it is shown as high/);
    assert.equal(componentOf(m, 'send-reminders').flaggedLines.length, 1);
    assert.deepEqual(componentOf(m, 'send-reminders').lowLines, []);
  }
  assert.match(attention(LOW, LOW), /is flagged twice/);
  assert.match(attention({ ...LOW, item: 'gone' }), /no line of does-not reads "gone"/);
});
