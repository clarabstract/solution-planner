// The review page (doc-page.mjs, drawn by review-viewer's ReviewDoc) on the
// fixture: what it says and where, read as a document. Its behaviour in the
// browser is review-viewer's and tested there.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { documentIn } from 'review-viewer/document-data.mjs';
import { renderDocPage, toDoc } from '../doc-page.mjs';
import { loadSolution } from '../load.mjs';
import { render } from '../render-review.mjs';
import { buildModel } from '../resolve.mjs';
import { FIXTURE, allIds, balanceErrors, fixtureLoaded } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const { html } = render(FIXTURE);
const doc = (h) => new JSDOM(h).window.document;
const d = doc(html);
const page = (edit) => {
  const l = fixtureLoaded();
  edit(l);
  return renderDocPage(buildModel(l));
};
// the markup without the inline browser bundle and styles
const markup = (h) => h.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/g, '');

test('the page is well formed and has no placeholders', () => {
  assert.match(html, /^<!doctype html>/i);
  assert.deepEqual(balanceErrors(markup(html)), []);
  assert.doesNotMatch(markup(html), /undefined|\[object Object\]|NaN|Infinity/);
});

test('the page is self-contained', () => {
  assert.equal(d.querySelectorAll('script[src], link[rel="stylesheet"], img[src]').length, 0);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.ok(d.querySelector('meta[name="viewport"]'));
});

test('every id is unique and every in-page link has a target', () => {
  const ids = allIds(markup(html));
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
  const missing = [...d.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute('href').slice(1)).filter((id) => id && !d.getElementById(id));
  assert.deepEqual([...new Set(missing)], []);
});

test('what every box and badge of a diagram previews is on the page', () => {
  const diagrams = documentIn(html).sections.flatMap((x) => x.blocks).filter((b) => b.drawn).map((b) => b.drawn);
  const shown = diagrams.flatMap((g) => (g.cells ? Object.values(g.cells).flatMap((c) => [c, ...(c.notes ? [c.notes] : [])]) : (g.steps ?? []).flatMap((x) => [x.from, x.to]).filter((e) => e.component)));
  assert.ok(shown.length);
  for (const { peek, href } of shown) assert.ok(d.getElementById(peek) ?? d.getElementById(href.slice(1)), peek);
});

test('title and top: "Review:" and the name, draft status, summary with references, counts', () => {
  assert.equal(d.title, 'Review: invoice-reminders');
  const top = d.querySelector('header.top');
  assert.match(top.querySelector('h1').textContent, /invoice-reminders/);
  assert.equal(top.querySelector('.doc-status').textContent, 'Draft');
  assert.equal(top.querySelector('.kicker').textContent, 'Solution plan');
  assert.ok(top.querySelector('[data-left-count]'), 'a place for the live left-to-decide count');
  assert.ok(top.querySelector('.summary a.ref[href="#component-send-reminders"] > code'));
  assert.match(d.querySelector('p.counts').textContent, /^5 components · 5 requirements, 7 test cases · 11 notes · 5 items rated Skip/);
  assert.equal(doc(page((l) => (l.isDraft = false))).querySelector('header.top .doc-status').textContent, 'Approved');
});

test('story sections are numbered, in order, and in the contents; then the reference and the checks', () => {
  const titles = ['The problem', 'The whole shape', 'One weekly round', 'The script and its neighbours', 'What each part must do', 'Build order', 'Rules and what is out', 'Everything to weigh'];
  const heads = [...d.querySelectorAll('main h2')];
  assert.deepEqual(heads.slice(0, 8).map((h) => h.textContent), titles.map((t, i) => `${i + 1}. ${t}`));
  titles.forEach((t, i) => {
    assert.equal(heads[i].closest('[id]').id, `section-${i + 1}`);
    assert.equal(d.querySelector(`nav.toc-nav a[href="#section-${i + 1}"]`)?.textContent, `${i + 1}. ${t}`);
  });
  assert.deepEqual(heads.slice(8).map((h) => h.id || h.closest('[id]').id), ['reference', 'checks']);
});

test('the reference has an entry with a stable id for everything in the spec', () => {
  const ref = d.getElementById('reference');
  const after = (id) => ref.compareDocumentPosition(d.getElementById(id)) & 4;
  for (const id of [
    'reference-components', 'reference-requirements', 'reference-connections', 'reference-constraints', 'reference-no-gos',
    'component-billing-service', 'component-send-reminders', 'component-write-reminder', 'component-client-directory', 'component-email-provider',
    'requirement-remind.at-most-weekly', 'requirement-integrations.weekly-round', 'requirement-report.what-went-out',
    'requirements-remind', 'requirements-integrations', 'requirements-report',
    'connection-script-reads-billing', 'connection-script-sends-email',
    'constraint-existing-billing', 'no-go-taking-payment', 'no-go-multiple-contacts',
  ]) {
    assert.ok(d.getElementById(id) && after(id), id);
  }
  assert.match(d.getElementById('requirement-remind.at-most-weekly').textContent, /A client gets at most one reminder per invoice per week\./);
  assert.match(d.getElementById('no-go-taking-payment').textContent, /Taking payment from within a reminder/);
  // the parts are counted
  assert.match(d.querySelector('#reference-components > h3').textContent, /Components\s*5/);
});

test('component entries follow the action: kind icon and word, external as an icon, no tag for build', () => {
  const entry = (key) => d.getElementById(`component-${key}`);
  const labels = (key) => [...entry(key).querySelectorAll('h5, dt')].map((x) => x.textContent);
  assert.ok(entry('email-provider').querySelector('.doc-head .doc-kind[title="external"] svg'));
  assert.ok(labels('email-provider').includes('Relied on for') && labels('email-provider').includes('Replace with'));
  assert.ok(!labels('email-provider').includes('Does not'));
  assert.match(entry('email-provider').textContent, /Any provider with a send API/);
  assert.ok([...entry('billing-service').querySelectorAll('.doc-head .doc-tag')].some((t) => t.textContent === 'modify'));
  for (const l of ['Changes', 'Affects', 'Called by']) assert.ok(labels('billing-service').includes(l), l);
  const build = entry('send-reminders');
  assert.ok(![...build.querySelectorAll('.doc-head .doc-tag')].some((t) => t.textContent === 'build'), 'build goes without saying');
  for (const l of ['Owns', 'Does not', 'Why separate', 'Calls']) assert.ok(labels('send-reminders').includes(l), l);
  // owns and does-not side by side
  assert.deepEqual([...build.querySelectorAll('.doc-cols > .doc-col > h5')].slice(0, 2).map((h) => h.textContent), ['Owns', 'Does not']);
  // "Why separate" is a small-caps heading over its text, as the other labels are
  assert.equal(build.querySelector('.doc-headed > .doc-col > h5').textContent, 'Why separate');
  assert.equal(build.querySelector('.doc-fields dt')?.textContent === 'Why separate', false);
});

test('a workflow says where it runs', () => {
  const l = fixtureLoaded();
  Object.assign(l.spec.components['send-reminders'], { kind: 'workflow', 'runs-on': 'a cloud job runner' });
  const item = toDoc(buildModel(l)).sections.flatMap((s) => s.blocks ?? []).flatMap((b) => b.items ?? []).find((i) => i.kind === 'component' && i.title === 'send-reminders');
  assert.deepEqual(item.fields.find((f) => f.label === 'Runs on'), { label: 'Runs on', value: 'a cloud job runner' });
});

test('a mobile app says so and has an icon of its own; any other ui is a ui', () => {
  const l = fixtureLoaded();
  const { components } = l.spec;
  Object.assign(components['send-reminders'], { kind: 'ui', platform: 'mobile' });
  Object.assign(components['client-directory'], { kind: 'ui' });
  const doc = toDoc(buildModel(l));
  const tagOf = (key) => doc.sections.flatMap((s) => s.blocks ?? []).flatMap((b) => b.items ?? []).find((i) => i.kind === 'component' && i.title === key).tags[0];
  assert.deepEqual(tagOf('send-reminders'), { icon: 'mobile', text: 'mobile app' });
  assert.deepEqual(tagOf('client-directory'), { icon: 'ui', text: 'ui' });
  assert.match(renderDocPage(buildModel(l)), /mobile app · build/, 'the map says it too');
});

test('constraints are a plain ruled list, not a card each', () => {
  assert.ok(d.getElementById('constraint-existing-billing').closest('.doc-items').classList.contains('doc-ruled'));
  assert.ok(!d.getElementById('no-go-taking-payment').closest('.doc-items').classList.contains('doc-ruled'), 'other lists keep their cards');
});

test('requirements in the story: key and statement on show, cases one click away and written once', () => {
  const s5 = d.getElementById('section-5');
  assert.ok(s5.querySelector('a.ref[href="#requirement-remind.after-a-week"] > code'));
  assert.match(s5.textContent, /A client gets at most one reminder per invoice per week\./);
  assert.equal(s5.querySelector('details[data-cases-fold][open]'), null);
  assert.equal(s5.querySelector('table, pre'), null);
  assert.equal((markup(html).match(/Around the threshold/g) ?? []).length, 1);
});

test('every block type renders', () => {
  assert.ok([...d.querySelectorAll('dl.doc-facts dt')].some((x) => x.textContent === 'Stakes'));
  assert.ok(d.querySelector('#section-3 svg.flow'));
  assert.ok(d.querySelector('#section-2 svg'));
  assert.match(d.getElementById('section-7').textContent, /Overdue status comes from the existing billing service/);
  const order = d.querySelector('#section-6 ol');
  assert.ok(order);
  assert.match(order.textContent, /Change billing first/);
  assert.ok(order.querySelector('code'));
});

test('the no-gos block shows only the listed no-go', () => {
  const s7 = d.getElementById('section-7');
  assert.match(s7.textContent, /taking-payment/);
  assert.doesNotMatch(s7.textContent, /multiple-contacts/);
});

test('notes: each kind tagged, alternatives with references, the whole-plan marker', () => {
  const kinds = new Set([...d.querySelectorAll('aside.doc-note > .doc-head > .doc-kind')].map((t) => t.textContent));
  for (const k of ['Choice', 'Inferred', 'Provisional', 'Unresolved', 'Left out']) assert.ok(kinds.has(k), k);
  assert.ok([...d.querySelectorAll('aside.doc-note')].some((n) => /Closest alternative/.test(n.textContent) && n.querySelector('a.ref[href="#component-send-reminders"]')));
  assert.ok([...d.querySelectorAll('header.top details.doc-marker > summary')].some((s) => s.textContent === '1 note on the whole plan'));
  for (const id of ['component-write-reminder', 'constraint-existing-billing', 'connection-script-gets-wording', 'no-go-multiple-contacts']) {
    assert.ok(d.getElementById(id).querySelector('details.doc-marker'), id);
  }
});

test('check results are on the page, and the command line reports them', () => {
  const checks = d.getElementById('checks');
  assert.match(checks.textContent, /Never shown in the story/);
  assert.ok(checks.querySelector('a.ref[href="#no-go-multiple-contacts"]'));
  assert.deepEqual(render(FIXTURE).lines, ['Never shown in the story: no-go multiple-contacts']);
  const bad = page((l) => {
    l.presentation.story[1].blocks[0].layers.reverse();
    l.presentation.story[1].blocks[0].layers.push(['solution-spec.components.ghost']);
    l.presentation.story.pop();
  });
  const c = doc(bad).getElementById('checks').textContent;
  assert.match(c, /Unresolved references[\s\S]*ghost[\s\S]*no component "ghost"/);
  assert.match(c, /Arrows that point upward[\s\S]*points upward/);
  assert.match(c, /Notes shown nowhere in the story/);
  assert.deepEqual(balanceErrors(markup(bad)), []);
});

test('everything from the files is escaped, and only `code` is interpreted', () => {
  const evil = '<script>alert(1)</script> & "q" `a<b`';
  const out = page((l) => {
    l.presentation.summary = `Summary ${evil}`;
    l.presentation.story[0].text = `Text ${evil}`;
    l.presentation.notes[0].text = evil;
    l.presentation.story[1].blocks[0].caption = evil;
    l.spec.components['write-reminder'].purpose = evil;
    l.spec.components['write-reminder'].owns = [evil];
    l.spec.constraints['existing-billing'].statement = evil;
    l.spec.connections['script-gets-wording'].uses = [evil];
    l.requirements.get('remind.after-a-week').statement = evil;
    l.requirements.get('remind.after-a-week').items[0].name = evil;
  });
  assert.doesNotMatch(out, /<script>alert/);
  const summary = doc(out).querySelector('header.top .summary');
  assert.equal(summary.textContent, 'Summary <script>alert(1)</script> & "q" a<b');
  assert.equal(summary.querySelector('code').textContent, 'a<b');
  assert.deepEqual(balanceErrors(markup(out)), []);
});

test('markdown-like text outside backticks stays plain', () => {
  const summary = doc(page((l) => (l.presentation.summary = 'Uses *stars* and <b>bold</b> and `code`.'))).querySelector('header.top .summary');
  assert.equal(summary.textContent, 'Uses *stars* and <b>bold</b> and code.');
  assert.equal(summary.querySelectorAll('b, em, strong').length, 0);
});

test('braces: a {reference} in prose becomes the item\'s key, linked; an unresolved one stays plain and is reported', () => {
  assert.ok(d.querySelector('#section-1 a.ref[href="#component-billing-service"] > code'));
  assert.ok(d.querySelector('#section-2 a.ref[href="#component-write-reminder"] > code'));
  assert.doesNotMatch(d.querySelector('main').textContent, /\{solution-spec|\{requirements/);
  const l = fixtureLoaded();
  l.presentation.summary = 'See {solution-spec.components.ghost} and `{solution-spec.components.ghost}`.';
  const m = buildModel(l);
  assert.equal(m.problems.unresolved.filter((u) => /ghost/.test(u.ref) && u.where === 'summary').length, 1, 'the one in backticks is code, not a reference');
  const out = doc(renderDocPage(m));
  assert.match(out.querySelector('header.top .summary').textContent.replace(/﻿/g, ''), /^See \{solution-spec\.components\.ghost\} and \{solution-spec\.components\.ghost\}\.$/);
  assert.match(out.getElementById('checks').textContent, /Unresolved references[\s\S]*solution-spec\.components\.ghost/);
});

test('a presentation.draft.yaml replaces presentation.yaml and the header says so', () => {
  const dir = path.join(HERE, 'fixture-draft-presentation');
  assert.ok(existsSync(path.join(dir, 'review', 'presentation.yaml')));
  const loaded = loadSolution(dir);
  assert.equal(loaded.presentationDraft, true);
  assert.equal(loaded.isDraft, false);
  const out = render(dir).html;
  const top = doc(out).querySelector('header.top');
  assert.match(top.textContent, /Presentation draft/);
  assert.match(out, /The draft presentation\./);
  assert.doesNotMatch(out, /The recorded presentation\./);
  assert.equal(top.querySelector('.doc-status').textContent, 'Approved');
  assert.doesNotMatch(d.querySelector('header.top').textContent, /Presentation draft/, 'the main fixture has no draft presentation');
});

test('command line: exit 0 and a written page when the files can be read, 1 when not, 2 on bad usage', () => {
  const script = path.join(HERE, '..', 'render-review.mjs');
  const ok = spawnSync(process.execPath, [script, FIXTURE], { encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stderr, /Never shown in the story: no-go multiple-contacts/);
  assert.ok(existsSync(path.join(FIXTURE, 'review', 'index.html')));
  const missing = spawnSync(process.execPath, [script, `${FIXTURE}-nope`], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Cannot read the solution spec/);
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
});

test('the strip lists every high item and note under the summary, counted', () => {
  const strip = d.querySelector('header.top section.doc-callout');
  assert.equal(strip.querySelector('.doc-callout-title').firstChild.textContent.trim(), 'Look at these first');
  const rows = [...strip.querySelectorAll(':scope > ul > li')];
  assert.equal(Number(strip.querySelector('.doc-list-count').textContent), rows.length);
  assert.ok(rows.some((r) => r.querySelector('a[href="#component-billing-service"]')));
  assert.ok(rows.some((r) => r.querySelector('[data-state-of^="note:"]')), 'a note, with its state');
  assert.ok(rows.some((r) => r.querySelector('[data-state-of^="on:"]')), 'an item, with its state');
});

test('a notes section with every note rated Skip says nothing needs a decision', () => {
  const m = buildModel(fixtureLoaded());
  for (const n of m.notes) n.lvl = 'high';
  assert.equal(doc(renderDocPage(m)).querySelectorAll('.doc-empty').length, 0);
  for (const n of m.notes) n.lvl = 'low';
  const after = doc(renderDocPage(m));
  assert.ok([...after.querySelectorAll('.doc-empty')].some((p) => p.textContent === 'Nothing needs your decision'));
});
