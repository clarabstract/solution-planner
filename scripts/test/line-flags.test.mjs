// Attention on single owns / does-not lines: high flags, low dims.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { foldedCounts, highItems, renderPage } from '../page.mjs';
import { buildModel, problemLines } from '../resolve.mjs';
import { CSS } from '../style.mjs';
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
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b, s.indexOf(a) + a.length));
const referenceCard = (html, key) => between(html.slice(html.indexOf('id="reference"')), `id="component-${key}"`, '</article>');
const componentOf = (m, key) => m.componentsByKey.get(key);

test('line flag: it marks the line and leaves the component at its own level', () => {
  const m = build();
  const c = componentOf(m, 'send-reminders');
  assert.equal(c.lvl, 'normal');
  assert.deepEqual(c.flaggedLines, [{ field: 'does-not', line: 'write the wording', why: WHY }]);
  assert.doesNotMatch(problemLines(m).join('\n'), /covers no component|Unresolved|line was|only goes/);
});

test('line flag: the card and the reference entry mark it in words, with the why, and say how many beneath a closed card', () => {
  const html = renderPage(build());
  assert.deepEqual(balanceErrors(html), []);
  const card = referenceCard(html, 'send-reminders');
  assert.match(card, /<span class="to-check">1 line to check<\/span><\/summary>/);
  // outside the details, so it shows while the card is closed
  assert.match(card, /<\/details><ul class="card-flags"><li class="line-flag"><span class="lvl-mark">Check<\/span> <span class="line-list">Does not:<\/span> <span class="line-text">write the wording<\/span> <span class="line-why">Someone else has to write it; see <a class="ref" href="#component-write-reminder"/);
  // and in the list itself
  assert.match(card, /<h5>Does not<\/h5><ul><li class="line-flag"><span class="lvl-mark">Check<\/span> <span class="line-text">write the wording<\/span>[\s\S]*?<li>store history<\/li>/);
  assert.doesNotMatch(card, /<span class="lvl-mark">High<\/span>[\s\S]*<details class="card-more/);
  // the story's card has the flags too, without being opened
  assert.match(between(html, 'id="section-4"', 'id="section-5"'), /<ul class="card-flags">/);
  assert.match(CSS, /\.card-more\[open\]\[data-filled\] \+ \.card-flags, \.card-more\[open\]:not\(\.lazy\) \+ \.card-flags \{ display: none; \}/);
  assert.match(CSS, /\.line-flag \.line-text \{ font-weight: 700; \}/);
});

test('line flag: two on one component count as two, and the preview marks them', () => {
  const html = renderPage(build(FLAG, { on: C('send-reminders', 'owns'), item: 'which invoices are due a reminder', level: 'high', why: 'x' }));
  assert.match(referenceCard(html, 'send-reminders'), /2 lines to check/);
  assert.match(between(html, '<template id="peek-component-send-reminders">', '</template>'), /<li class="line-flag">[\s\S]*<li class="line-flag">/);
});

test('line flag: the strip lists it under its component, with the preview, and counts it', () => {
  const m = build();
  const html = renderPage(m);
  const strip = between(html, '<section class="first"', '</section>');
  assert.match(strip, /Look at these first <span class="count">5<\/span>/);
  assert.match(strip, /<li><span class="tag">component<\/span> <a class="ref" href="#component-send-reminders" data-peek="peek-component-send-reminders"><code>send-reminders<\/code><\/a><ul class="first-lines"><li><span class="tag">does not<\/span> <span class="line-text">write the wording<\/span> <span class="first-why">Someone else/);
  assert.equal(highItems(m).filter((r) => r.holder).length, 1);
  // under a component that is already high, its own row takes the lines
  const high = build({ on: C('billing-service', 'owns'), item: componentOfLine('billing-service', 'owns'), level: 'high', why: 'y' });
  const rows = highItems(high);
  assert.equal(rows.filter((r) => r.link.includes('#component-billing-service"')).length, 1);
  assert.equal(rows.find((r) => r.lines).holder, undefined);
  assert.match(renderPage(high), /Look at these first <span class="count">5<\/span>/);
});

function componentOfLine(key, field) {
  return [].concat(fixtureLoaded().spec.components[key][field])[0];
}

test('line flag: it keeps a low component out of the folds, so High only still shows it', () => {
  // client-directory is rated low in the fixture
  const m = build({ on: C('client-directory', 'does-not'), item: 'track invoices', level: 'high', why: 'z' });
  const html = renderPage(m);
  const part = between(html, 'id="reference-components"', 'id="reference-requirements"');
  const at = part.indexOf('id="component-client-directory"');
  const fold = part.search(/<summary>\d+ (more|routine) components?( at normal attention)?<\/summary>/);
  assert.ok(at > -1 && fold > -1 && at < fold, 'before any fold of components');
  assert.ok(foldedCounts(buildModel(fixtureLoaded())).some(([k]) => k === 'component'));
  assert.ok(!foldedCounts(m).some(([k]) => k === 'component'), 'it is no longer counted as folded');
});

test('line flag: the export has it too', () => {
  const html = renderPage(build());
  assert.match(html, /class="card-flags"/);
  assert.match(html, /class="first-lines"/);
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
  assert.match(attention(), /^5 of 24 items are rated high, more than one in five; aim for about one in seven \(counting 1 flagged line\)$/);
});

test('line flag: the line and why are escaped', () => {
  const l = withFlags({ ...FLAG, item: '<img src=x>', why: '<script>1</script>' });
  l.spec.components['send-reminders']['does-not'] = ['<img src=x>'];
  const html = renderPage(buildModel(l));
  assert.match(html, /<span class="line-text">&lt;img src=x&gt;<\/span> <span class="line-why">&lt;script&gt;1&lt;\/script&gt;/);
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
const lowLine = /<li class="line-low" title="Routine"><span class="sr-only">Routine: <\/span>write the wording<\/li>/;

test('low line: dimmed on the reference entry, the preview and the served page, with a cue in words', () => {
  const m = build(LOW);
  const html = renderPage(m);
  assert.deepEqual(balanceErrors(html), []);
  assert.deepEqual(componentOf(m, 'send-reminders').lowLines, [{ field: 'does-not', line: 'write the wording', why: '' }]);
  assert.match(referenceCard(html, 'send-reminders'), lowLine);
  assert.match(between(html, '<template id="peek-component-send-reminders">', '</template>'), lowLine);
  assert.match(referenceCard(renderPage(m, { bodyEnd: '<!-- served -->' }), 'send-reminders'), lowLine);
});

test('low line: it keeps its place in the list', () => {
  const lines = (h) => [...referenceCard(h, 'send-reminders').matchAll(/<li(?: class="line-low"[^>]*)?>(?:<span class="sr-only">Routine: <\/span>)?([^<]*)<\/li>/g)].map((x) => x[1]);
  const before = lines(renderPage(buildModel(fixtureLoaded())));
  assert.ok(before.includes('write the wording'));
  assert.deepEqual(lines(renderPage(build(LOW))), before);
});

test('low line: the muted colour, not opacity, and the cue is hidden from sight only', () => {
  const rule = /\.line-low \{([^}]*)\}/.exec(CSS)[1];
  assert.match(rule, /color: var\(--muted\)/);
  assert.doesNotMatch(rule, /opacity|display|visibility/);
  assert.doesNotMatch(/\.sr-only \{([^}]*)\}/.exec(CSS)[1], /display|visibility/);
});

test('low line: nothing in the strip, the counts, the level or the folds', () => {
  const base = buildModel(fixtureLoaded());
  const m = build(LOW, { on: C('client-directory', 'does-not'), item: 'track invoices', level: 'low' });
  assert.deepEqual(m.problems.attention, []);
  assert.deepEqual(highItems(m).map((r) => r.link), highItems(base).map((r) => r.link));
  assert.deepEqual(foldedCounts(m), foldedCounts(base));
  assert.equal(componentOf(m, 'send-reminders').lvl, 'normal');
  assert.equal(componentOf(m, 'client-directory').lvl, 'low');
  const html = renderPage(m);
  assert.doesNotMatch(html, /class="card-flags"|class="to-check"|class="first-lines"/);
  assert.match(referenceCard(html, 'client-directory'), /class="line-low"/);
});

test('low line: a why is only the title, as plain escaped text, and its references are checked', () => {
  const html = renderPage(build({ ...LOW, why: 'Zebra {solution-spec.components.write-reminder} "q" <b>' }));
  assert.match(referenceCard(html, 'send-reminders'), /title="Routine: Zebra write-reminder &quot;q&quot; &lt;b&gt;"/);
  // once on the reference entry and nowhere else in its text
  assert.equal(referenceCard(html, 'send-reminders').split('Zebra').length, 2);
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
  const card = referenceCard(renderPage(m), 'client-directory');
  assert.match(card, /1 line to check/);
  assert.match(card, /class="line-low"/);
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
