// The markers the review viewer's client scripts find things by (see
// review-targets.mjs and docs/review-viewer-design.md): every place on the
// page that can be answered carries data-target and data-accepts, and its
// heading data-target-head. Planner class names are only for styling.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderPage } from '../page.mjs';
import { buildModel } from '../resolve.mjs';
import { targetsOf } from '../review-targets.mjs';
import { fixtureLoaded } from './helpers.mjs';

const model = buildModel(fixtureLoaded());
const html = renderPage(model);
const marked = [...html.matchAll(/<(\w+)([^>]*) data-target="([^"]+)" data-accepts="([^"]*)"([^>]*)>/g)].map((m) => ({ tag: m[1], target: m[3], accepts: m[4].split(' '), rest: m[2] + m[5] }));

test('every note with a key and every item is marked, with what it accepts', () => {
  const t = targetsOf(model);
  const targets = new Set(marked.map((m) => m.target));
  for (const n of t.notes) assert.ok(targets.has(`note:${n.note}`), n.note);
  for (const m of marked) {
    if (m.target.startsWith('note:')) assert.deepEqual(m.accepts, t.notes.find((n) => n.note === m.target.slice(5)).accepts, m.target);
    if (m.target.startsWith('on:')) assert.ok(t.resolve(m.target.slice(3)), m.target);
  }
  assert.ok(marked.some((m) => m.target.startsWith('on:') && m.accepts.includes('cases')));
});

test('the walkthrough is marked by its address, comment only', () => {
  const walk = marked.filter((m) => m.target.startsWith('at:'));
  assert.ok(walk.some((m) => m.target === 'at:summary'));
  assert.ok(walk.some((m) => m.tag === 'section'));
  for (const m of walk) assert.deepEqual(m.accepts, ['comment']);
});

test('attention is on notes always and on items when rated; cases are counted on requirements', () => {
  for (const m of marked.filter((x) => x.target.startsWith('note:'))) assert.match(m.rest, /data-attention="(high|normal|low)"/);
  assert.match(html, /<article class="req lvl-high"[^>]* data-attention="high" data-cases="\d+">/);
  assert.match(html, /data-case-state/);
  assert.match(html, /data-cases-fold/);
  assert.match(html, /<p class="counts" data-progress-after>/);
});

test('a level on a note is marked for the viewer, with the item its rating would be on', () => {
  const l = fixtureLoaded();
  const n = l.presentation.notes.find((x) => x.on === 'solution-spec.components.billing-service');
  n.level = 'high';
  const page = renderPage(buildModel(l));
  const card = page.slice(page.indexOf(`data-target="note:${n.key}"`)).split('</aside>')[0];
  assert.match(card, /^[^>]* data-about="on:solution-spec\.components\.billing-service"/);
  assert.match(card, /<span class="lvl-mark" data-level-mark>Review<\/span>/);
});

// ---- The doc page (doc-page.mjs): the same markers, drawn by review-viewer ----

const { renderDocPage } = await import('../doc-page.mjs');
const docHtml = renderDocPage(model);
const docMarked = [...docHtml.matchAll(/<(\w+)([^>]*) data-target="([^"]+)" data-accepts="([^"]*)"([^>]*)>/g)].map((m) => ({ tag: m[1], target: m[3], accepts: m[4].split(' '), rest: m[2] + m[5] }));

test('doc page: every note with a key and every item is marked, with what it accepts', () => {
  const t = targetsOf(model);
  const targets = new Set(docMarked.map((m) => m.target));
  for (const n of t.notes) assert.ok(targets.has(`note:${n.note}`), n.note);
  for (const i of t.items) assert.ok(targets.has(`on:${i.on}`), i.on);
  for (const m of docMarked) {
    if (m.target.startsWith('note:')) assert.deepEqual(m.accepts, t.notes.find((n) => n.note === m.target.slice(5)).accepts, m.target);
    if (m.target.startsWith('on:')) assert.deepEqual(m.accepts, t.items.find((i) => `on:${i.on}` === m.target).accepts, m.target);
  }
});

test('doc page: the walkthrough is marked by the same addresses as the classic page, comment only', () => {
  const walk = docMarked.filter((m) => m.target.startsWith('at:'));
  const at = (list) => [...new Set(list.filter((m) => m.target.startsWith('at:')).map((m) => m.target))].sort();
  assert.deepEqual(at(walk), at(marked));
  for (const m of walk) assert.deepEqual(m.accepts, ['comment']);
});

test('doc page: levels other than normal are marked (normal goes unmarked), cases are counted on requirements', () => {
  for (const m of docMarked.filter((x) => x.target.startsWith('note:'))) {
    const level = model.notes.find((n) => `note:${n.key}` === m.target).lvl;
    if (level === 'normal') assert.doesNotMatch(m.rest, /data-attention/);
    else assert.match(m.rest, new RegExp(`data-attention="${level}"`));
  }
  assert.match(docHtml, /data-target="on:requirements\.[^"]+" data-accepts="cases missing comment" data-attention="high"[^>]* data-cases="\d+"/);
  assert.match(docHtml, /data-case-state/);
  assert.match(docHtml, /data-cases-fold/);
  assert.match(docHtml, /<p class="counts" data-progress-after="">/);
});

test('doc page: a level on a note is marked for the viewer, with the item its rating would be on', () => {
  const l = fixtureLoaded();
  const n = l.presentation.notes.find((x) => x.on === 'solution-spec.components.billing-service');
  n.level = 'high';
  const page = renderDocPage(buildModel(l));
  const card = page.slice(page.indexOf(`data-target="note:${n.key}"`)).split('</aside>')[0];
  assert.match(card, /^[^>]* data-about="on:solution-spec\.components\.billing-service"/);
  assert.match(card, /data-level-mark="">Review<\/span>/);
});
