// The renderer changes asked for after the first review, one test each.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { casesHtml, levelGroups } from '../cards.mjs';
import { parseFeature } from '../load.mjs';
import { renderPage } from '../page.mjs';
import { buildModel, resolveRef } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

const C = (k) => `solution-spec.components.${k}`;
const page = (edit = () => {}) => {
  const l = fixtureLoaded();
  edit(l);
  const m = buildModel(l);
  return { m, html: renderPage(m) };
};

test('1. every normal item sits in a fold, so High only can hide it', () => {
  const { html } = page();
  // walk the markup: each lvl-normal item must have a data-fold="normal" details around it
  const stack = [];
  const bare = [];
  for (const t of html.slice(html.indexOf('<main>'), html.indexOf('</main>')).matchAll(/<(\/?)(details|article|li)\b([^>]*)>/g)) {
    if (t[1]) { stack.pop(); continue; }
    const attrs = t[3];
    if (/class="[^"]*\blvl-normal\b/.test(attrs) && !stack.some((a) => /data-fold="normal"/.test(a)) && !stack.some((a) => /class="(marker|req-more|card-more)/.test(a))) bare.push(attrs.slice(0, 60));
    if (t[2] !== 'li' || !/\/>$/.test(attrs)) stack.push(attrs);
  }
  assert.deepEqual(bare, []);
  assert.match(html, /<details class="fold fold-quiet" data-fold="normal" open><summary>/, 'a group with no high or low items gets a quiet fold');
  const css = readFileSync(new URL('../style.mjs', import.meta.url), 'utf8');
  assert.match(css, /\.fold-quiet > summary \{ display: none; \}/);
  assert.match(css, /html\[data-view="high"\] \.fold-quiet > summary \{ display: inline-block; \}/);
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
  const { m, html } = page((l) => l.presentation.notes.push({ key: 'stakes-guess', kind: 'inferred', on: 'solution-spec.stakes', text: 'Stakes were guessed.' }));
  assert.deepEqual(resolveRef('solution-spec.stakes', m.index).anchor, { type: 'field', key: 'stakes' });
  const facts = html.slice(html.indexOf('<dl class="facts">'), html.indexOf('</dl>'));
  assert.match(facts, /<dt>Stakes<\/dt><dd>.*<details class="marker"><summary data-peek="marker-\d+">1 note<\/summary>.*Stakes were guessed/s);
  const header = html.slice(html.indexOf('<header class="top">'), html.indexOf('</header>'));
  assert.doesNotMatch(header, /Stakes were guessed/);
  assert.match(header, /1 note on the whole plan<\/summary>/);
});

test('5. the strip shows every high row, with no "more" fold', () => {
  const { html } = page((l) => {
    for (let i = 0; i < 9; i++) l.presentation.notes.push({ key: `extra-${i}`, kind: 'inferred', level: 'high', text: `Extra ${i}.` });
  });
  const strip = html.slice(html.indexOf('<section class="first"'), html.indexOf('</section>', html.indexOf('<section class="first"')));
  assert.equal((strip.match(/<li>/g) ?? []).length, 13);
  assert.doesNotMatch(strip, /first-more/);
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
  const html = casesHtml(req);
  assert.match(html, /<p class="gherkin-tags"><code>@slow<\/code><\/p>/);
  assert.match(html, /<h5>Example 1<\/h5><p class="gherkin-tags"><code>@smoke<\/code><\/p>/);
  assert.match(html, /<h5>Example 2<\/h5>/);
  assert.match(html, /<h5>Example 3<\/h5>/, 'numbering carries on inside the Rule');
  assert.match(html, /<div class="examples-about"><p class="gherkin-tags"><code>@edge<\/code><\/p><p>Only the corners\.<\/p><\/div><table class="data examples"><caption>Examples: corners<\/caption>/);
});

test('8. a fact that is a list or a mapping is shown as one', () => {
  const { html } = page((l) => {
    l.spec.budget = ['a day', { review: 'an hour' }];
  });
  assert.doesNotMatch(html, /\[object Object\]/);
  assert.match(html, /<dt>Budget<\/dt><dd><ul><li><p>a day<\/p><\/li><li><ul><li><strong>review:<\/strong> <p>an hour<\/p><\/li><\/ul><\/li><\/ul>/);
});

test('8. no <details> directly inside a <ul>', () => {
  const { html } = page();
  // a details right after a list opens or after one of its items ends is a child of the list
  assert.doesNotMatch(html, /<[uo]l\b[^>]*>\s*<details|<\/li>\s*<details/);
});

test('8. the page script: arrow keys on the view control, and lazy copies rename their ids', () => {
  const js = readFileSync(new URL('../page-script.js', import.meta.url), 'utf8');
  assert.match(js, /ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1/);
  assert.match(js, /el\.id \+ '-copy' \+ copySeq/);
  const { html } = page();
  assert.ok(html.includes(js.trim().slice(0, 200)), 'the page inlines page-script.js');
});

test('a reason given once for a group is shown once, on the first of its run', () => {
  const group = { level: 'high', why: 'These define the wall.' };
  const own = { level: 'high', why: 'Its own reason.' };
  const items = [
    { key: 'a', lvl: 'high', why: group.why, via: group },
    { key: 'b', lvl: 'high', why: group.why, via: group },
    { key: 'c', lvl: 'high', why: own.why, via: own },
    { key: 'd', lvl: 'high', why: group.why, via: group },
  ];
  const html = levelGroups(items, { render: (x) => `[${x.key}:${x.why}]`, noun: 'requirements' });
  assert.equal(html, '[a:These define the wall.][b:][c:Its own reason.][d:These define the wall.]');
});
