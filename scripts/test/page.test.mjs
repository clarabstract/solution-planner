import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadSolution } from '../load.mjs';
import { foldedCounts, highItems, renderPage as renderMarked } from '../page.mjs';
import { withoutMarkers } from './helpers.mjs';
const renderPage = (...a) => withoutMarkers(renderMarked(...a));
import { render } from '../render-review.mjs';
import { buildModel } from '../resolve.mjs';
import { FIXTURE, allIds, balanceErrors, fixtureLoaded } from './helpers.mjs';

const html = withoutMarkers(render(FIXTURE).html);
const page = (edit) => {
  const l = fixtureLoaded();
  edit(l);
  return renderPage(buildModel(l));
};
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));

test('the page is well formed and has no placeholders', () => {
  assert.deepEqual(balanceErrors(html), []);
  assert.doesNotMatch(html, /undefined|\[object Object\]|NaN|Infinity/);
  assert.match(html, /^<!doctype html>/);
});

test('the page is self-contained', () => {
  assert.doesNotMatch(html, /<link\b|<script[^>]*\ssrc=|\ssrc=|@import|url\(/i);
  // links to a component's location are the only place a URL may appear
  const stripped = html.replace(/<a href="https?:[^"]*">[^<]*<\/a>/g, '');
  assert.doesNotMatch(stripped, /https?:\/\//);
  assert.match(html, /prefers-color-scheme: dark/);
  assert.match(html, /name="viewport"/);
});

test('every id is unique and every in-page link has a target', () => {
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length, 'duplicate ids');
  const missing = [...html.matchAll(/href="#([^"]*)"/g)].map((m) => m[1]).filter((id) => !ids.includes(id));
  assert.deepEqual([...new Set(missing)], []);
});

test('top: name, draft status, summary with code, counts', () => {
  const top = between(html, '<header class="top">', '</header>');
  assert.match(top, /invoice-reminders/);
  assert.match(top, /status draft">Draft/);
  assert.match(top, /<a class="ref" href="#component-send-reminders" data-peek="peek-component-send-reminders"><code>send-reminders<\/code><\/a> script asks/);
  assert.match(top, /5 components · 5 requirements, 7 cases · 11 notes · 4 high/);
  assert.match(page((l) => (l.isDraft = false)), /class="status">Approved/);
});

test('story sections are numbered, in order, and in the table of contents', () => {
  const titles = ['The problem', 'The whole shape', 'One weekly round', 'The script and its neighbours', 'What each part must do', 'Build order', 'Rules and what is out', 'Everything to weigh'];
  let last = -1;
  titles.forEach((t, i) => {
    const at = html.indexOf(`<span class="num">${i + 1}.</span> ${t}</h2>`);
    assert.ok(at > last, t);
    last = at;
    assert.match(html, new RegExp(`href="#section-${i + 1}"><span class="num">${i + 1}\\.</span>${t}`));
  });
  assert.ok(html.indexOf('id="reference"') > last);
  assert.ok(html.indexOf('id="checks"') > html.indexOf('id="reference"'));
});

test('reference has an entry with a stable id for everything in the spec', () => {
  const ref = html.slice(html.indexOf('id="reference"'), html.indexOf('id="checks"'));
  for (const id of [
    'component-billing-service', 'component-send-reminders', 'component-write-reminder', 'component-client-directory', 'component-email-provider',
    'requirement-remind.at-most-weekly', 'requirement-integrations.weekly-round', 'requirement-report.what-went-out',
    'requirements-remind', 'requirements-integrations', 'requirements-report',
    'connection-script-reads-billing', 'connection-script-sends-email',
    'constraint-existing-billing', 'no-go-taking-payment', 'no-go-multiple-contacts',
  ]) {
    assert.ok(ref.includes(`id="${id}"`), id);
  }
  // reference lists requirements grouped by activity, with statements
  assert.match(ref, /A client gets at most one reminder per invoice per week\./);
  assert.match(ref, /Taking payment from within a reminder/);
  assert.match(ref, /uses look up an invoice email address; contract owned by/);
});

test('component cards follow the action', () => {
  const ref = html.slice(html.indexOf('id="reference"'));
  const card = (key) => between(ref.slice(ref.indexOf(`id="component-${key}"`) - 60), '<article', '</article>\n<article');
  const get = (key) => {
    const start = ref.indexOf(`id="component-${key}"`);
    return ref.slice(start, ref.indexOf('</article>', start));
  };
  assert.ok(card);
  const ext = get('email-provider');
  assert.match(ext, /Relied on for/);
  assert.match(ext, /Replace with/);
  assert.match(ext, /Any provider with a send API/);
  assert.doesNotMatch(ext, /Does not/);
  const mod = get('billing-service');
  assert.match(mod, /Changes/);
  assert.match(mod, /Affects/);
  assert.match(mod, /Breaking<\/h5><p>No</);
  assert.match(mod, /Called by/);
  const build = get('send-reminders');
  assert.match(build, /Why separate/);
  assert.match(build, /Owns/);
  assert.match(build, /Does not/);
  assert.ok(build.indexOf('class="purpose"') < build.indexOf('Owns'));
  assert.match(build, /Calls<\/h5><ul>.*script-reads-billing/s);
  assert.match(build, /uses draft wording for an invoice/);
});

test('requirements: key and statement on show, owners and cases one click away, cases written once', () => {
  const s5 = between(html, 'id="section-5"', 'id="section-6"');
  assert.match(s5, /<a class="ref" href="#requirement-remind.after-a-week" data-peek="peek-requirement-remind.after-a-week"><code>remind.after-a-week<\/code>/);
  assert.match(s5, /A client gets at most one reminder per invoice per week\./);
  // normal: closed, and a stub that is filled from the reference entry
  assert.match(s5, /<details class="req-more lazy" data-req="remind.after-a-week"><summary>1 case, 1 owner<span class="case-state"> · unreviewed<\/span><\/summary><div class="req-body"><p><a href="#requirement-remind.after-a-week">Open in reference<\/a>/);
  assert.doesNotMatch(s5, /<table|<h5>Rule|<pre>/);
  // the cases themselves are written out exactly once, in the reference
  assert.equal((html.match(/Around the threshold/g) ?? []).length, 1);
  assert.equal((html.match(/<pre>1043: the address bounced/g) ?? []).length, 1);
  const ref = html.slice(html.indexOf('id="reference"'));
  const entry = ref.slice(ref.indexOf('id="requirement-remind.after-a-week"'));
  assert.match(entry, /<details class="req-more"><summary>1 case, 1 owner<span class="case-state"> · unreviewed<\/span><\/summary><div class="req-body"><p class="owners">Owners: <a class="ref" href="#component-send-reminders"/);
  assert.match(entry, /<table class="data examples"><caption>Examples: Around the threshold<\/caption><thead><tr><th>days<\/th><th>reminders<\/th>/);
  assert.equal((entry.slice(0, entry.indexOf('</article>')).match(/<tr><td>/g) ?? []).length, 4);
  assert.match(entry, /an invoice &lt;days&gt; days overdue/);
  assert.match(ref, /<h5>Rule<\/h5>/);
  assert.match(ref, /<h6>Background<\/h6>/);
  assert.match(ref, /<pre>1043: the address bounced &lt;check it&gt;/);
  assert.match(ref, /draft file/, 'the draft file stood in');
  assert.match(ref, /names the bookkeeper&#39;s phone number/);
});

test('component cards are compact: name, kind, purpose and counts; the full card is written once', () => {
  const s4 = between(html, 'id="section-4"', 'id="section-5"');
  const from = s4.slice(s4.indexOf('<article class="card lvl-normal action-build">'));
  const card = from.slice(0, from.indexOf('</article>'));
  assert.match(card, /<header><h4><a class="ref" href="#component-send-reminders"[^>]*><code>send-reminders<\/code><\/a><\/h4><span class="tag">script<\/span><span class="tag tag-action">build<\/span><\/header>/);
  assert.match(card, /<summary class="brief"><span class="purpose">Runs the weekly round of reminders<\/span> <span class="counts">1 owns, 2 does-not, 3 requirements<\/span><\/summary>/);
  assert.match(card, /<details class="card-more lazy" data-card="send-reminders" data-body="normal">/);
  assert.match(card, /Open in reference/);
  assert.doesNotMatch(card, /Why separate/);
  const ref = html.slice(html.indexOf('id="reference"'));
  const entry = ref.slice(ref.indexOf('id="component-send-reminders"'), ref.indexOf('</article>', ref.indexOf('id="component-send-reminders"')));
  assert.match(entry, /<div class="card-body">[\s\S]*Why separate[\s\S]*Requirements/);
  assert.match(entry, /<li class="lvl-normal ent"><div class="ent-head"><span class="ent-key"><a class="ref" href="#requirement-remind.after-a-week"/);
  assert.equal((html.match(/Deterministic logic that changes on its own schedule/g) ?? []).length, 1, 'only in the reference card');
  assert.match(script, /'component-' \+ card/);
  assert.match(script, /getElementById\(card \? 'component-' \+ card : 'requirement-'/);
});

test('every story section has a stable id for deep links, listed in the contents', () => {
  for (let i = 1; i <= 8; i++) {
    assert.ok(allIds(html).includes(`section-${i}`));
    assert.match(html, new RegExp(`<a href="#section-${i}">`));
  }
});

test('diagrams scale to their container, scroll only below the readable size, and say so', () => {
  const svgs = [...html.matchAll(/<svg class="(?:map|flow)"[^>]*>/g)].map((m) => m[0]);
  assert.ok(svgs.length >= 3);
  for (const tag of svgs) {
    assert.match(tag, /viewBox="0 0 [\d.]+ [\d.]+"/);
    assert.doesNotMatch(tag, /\swidth=|\sheight=/);
    const w = Number(/viewBox="0 0 ([\d.]+)/.exec(tag)[1]);
    const max = Number(/max-width:([\d.]+)px/.exec(tag)[1]);
    const min = Number(/min-width:([\d.]+)px/.exec(tag)[1]);
    assert.equal(max, w);
    assert.ok(min >= w * 0.8 && min <= w * 0.85, 'text stays above about 9px');
  }
  assert.match(html, /\.diagram svg \{[^}]*width: 100%/);
  assert.match(html, /\.diagram \{[^}]*overflow-x: auto/);
  assert.equal((html.match(/class="scroll-hint" hidden/g) ?? []).length, svgs.length);
  assert.match(html, /h\.hidden = /);
});

test('prose is narrow; diagrams, tables, cards and lists are not', () => {
  assert.match(css, /main p, main \.statement, [^{]*\{ max-width: 68ch; \}/, 'running prose keeps a readable measure');
  assert.match(css, /\.page \{ max-width: 1500px;/, 'the page uses the room it has, up to a cap');
  assert.doesNotMatch(html, /\.diagram[^{]*\{[^}]*max-width: 6\dch/);
  assert.doesNotMatch(html, /\.cards[^{]*\{[^}]*max-width/);
  assert.doesNotMatch(html, /ul\.plain \{[^}]*max-width/);
});

test('every block type renders', () => {
  assert.match(html, /class="block block-facts"[\s\S]*<dt>Stakes<\/dt>/);
  assert.match(html, /class="block block-map"/);
  assert.match(html, /class="block block-flow"[\s\S]*<svg class="flow"/);
  assert.match(html, /class="block block-components"/);
  assert.match(html, /class="block block-requirements"/);
  assert.match(html, /class="block block-constraints"[\s\S]*Overdue status comes from the existing billing service/);
  assert.match(html, /class="block block-no-gos"/);
  assert.match(html, /<ol class="order"><li><h4>Change billing first<\/h4><p>Nothing else can run without <code>list overdue<\/code>\.<\/p>/);
  assert.match(html, /class="block block-notes"/);
});

test('the no-gos block shows only the listed no-go', () => {
  const b = between(html, 'class="block block-no-gos"', 'id="section-8"');
  assert.match(b, /taking-payment/);
  assert.doesNotMatch(b, /multiple-contacts/);
});

test('notes: a card per kind, alternatives, links, markers', () => {
  for (const kind of ['choice', 'inferred', 'provisional', 'unresolved', 'left-out']) {
    assert.match(html, new RegExp(`<aside class="note note-${kind} lvl-\\w+"`), kind);
  }
  assert.match(html, /<strong>Closest alternative\.<\/strong> A template in <a class="ref" href="#component-send-reminders"/);
  // the last notes block shows only what was not placed after its item earlier
  const s8 = between(html, 'id="section-8"', 'id="reference"');
  assert.equal((s8.match(/<aside class="note /g) ?? []).length, 5);
  assert.match(s8, /on the whole plan/);
  // the target is named without the path to it: keys under solution-spec mean nothing to a reader
  assert.match(s8, /on <a class="ref" href="#top">the whole plan<\/a>/);
  assert.match(s8, /on <a class="ref" href="#reference-components"><code>components<\/code>/);
  assert.match(between(html, 'id="s4-b2-notes"', 'id="s4-b3"'), /on <a class="ref" href="#component-send-reminders" data-peek="peek-component-send-reminders"><code>send-reminders.owns<\/code>/);
  assert.match(s8, /on <a class="ref" href="#requirements-remind"><code>remind<\/code>/);
  // markers: on the header (spec note), on cards, requirement entries, constraints, connections
  assert.match(between(html, '<header class="top">', '</header>'), /<details class="marker"><summary data-peek="marker-\d+">1 note on the whole plan<\/summary>/);
  const ref = html.slice(html.indexOf('id="reference"'));
  const entry = (id) => ref.slice(ref.indexOf(`id="${id}"`), ref.indexOf(`id="${id}"`) + 2500);
  assert.match(entry('component-write-reminder'), /<details class="marker"><summary data-peek="marker-\d+">1 note<\/summary>/);
  assert.match(entry('constraint-existing-billing'), /<summary data-peek="marker-\d+">1 note<\/summary>/);
  assert.match(entry('connection-script-gets-wording'), /<summary data-peek="marker-\d+">1 note<\/summary>/);
  assert.match(entry('no-go-multiple-contacts'), /<summary data-peek="marker-\d+">1 note<\/summary>/);
  assert.match(entry('reference-components'), /<summary data-peek="marker-\d+">1 note<\/summary>/);
  assert.match(entry('requirements-remind'), /<summary data-peek="marker-\d+">1 note<\/summary>/);
  // the map shows a badge and collects the notes in place
  assert.match(html, /class="badge" data-peek="s2-b1-notes-write-reminder" aria-label="1 note on write-reminder"><circle[^>]*r="7"\/><\/a>/);
  assert.match(html, /<details class="marker map-notes" id="s2-b1-notes"><summary>Notes on the components in this map \(3\)/);
});

test('check results are on the page and in the checks list', () => {
  const checks = html.slice(html.indexOf('id="checks"'));
  assert.match(checks, /Never shown in the story[\s\S]*no-go <a class="ref" href="#no-go-multiple-contacts"/);
  const { lines } = render(FIXTURE);
  assert.deepEqual(lines, ['Never shown in the story: no-go multiple-contacts']);
  const bad = page((l) => {
    l.presentation.story[1].blocks[0].layers.reverse();
    l.presentation.story[1].blocks[0].layers.push(['solution-spec.components.ghost']);
    l.presentation.story.pop();
  });
  const c = bad.slice(bad.indexOf('id="checks"'));
  assert.match(c, /Unresolved references[\s\S]*ghost[\s\S]*no component &quot;ghost&quot;/);
  assert.match(c, /Arrows that point upward[\s\S]*points upward/);
  assert.match(c, /Notes shown nowhere in the story[\s\S]*<aside/);
  assert.deepEqual(balanceErrors(bad), []);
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
  assert.match(out, /Summary &lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;q&quot; <code>a&lt;b<\/code>/);
  assert.deepEqual(balanceErrors(out), []);
});

test('check: markdown-like text outside backticks stays plain', () => {
  const out = page((l) => (l.presentation.summary = 'Uses *stars* and <b>bold</b> and `code`.'));
  assert.match(out, /Uses \*stars\* and &lt;b&gt;bold&lt;\/b&gt; and <code>code<\/code>\./);
});

test('a presentation.draft.yaml replaces presentation.yaml and the header says so', () => {
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixture-draft-presentation');
  assert.ok(existsSync(path.join(dir, 'review', 'presentation.yaml')));
  const loaded = loadSolution(dir);
  assert.equal(loaded.presentationDraft, true);
  assert.equal(loaded.isDraft, false);
  const out = render(dir).html;
  assert.match(between(out, '<header class="top">', '</header>'), /Presentation draft/);
  assert.match(out, /The draft presentation\./);
  assert.match(out, /Drafted/);
  assert.doesNotMatch(out, /The recorded presentation\./);
  assert.match(out, /class="status">Approved/);
  assert.doesNotMatch(html, /Presentation draft\./, 'the main fixture has no draft presentation');
});

test('command line: exit 0 and a written page when the files can be read, 1 when not', () => {
  const script = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'render-review.mjs');
  const ok = spawnSync(process.execPath, [script, FIXTURE], { encoding: 'utf8' });
  assert.equal(ok.status, 0);
  assert.match(ok.stderr, /Never shown in the story: no-go multiple-contacts/);
  assert.ok(existsSync(path.join(FIXTURE, 'review', 'index.html')));
  const missing = spawnSync(process.execPath, [script, `${FIXTURE}-nope`], { encoding: 'utf8' });
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Cannot read the solution spec/);
  assert.equal(spawnSync(process.execPath, [script], { encoding: 'utf8' }).status, 2);
});

// ---- note popovers ---------------------------------------------------------

test('map markers: a dot for one note, the count for several, no SVG title, peek target under the map', () => {
  const one = html.match(/<a href="#s2-b1-notes" class="badge" data-peek="s2-b1-notes-write-reminder"[^>]*>.*?<\/a>/)[0];
  assert.doesNotMatch(one, /<title>|<text/);
  assert.match(one, /r="7"/);
  const svg = between(html, '<svg class="map"', '</svg>');
  assert.doesNotMatch(svg, /class="badge"[^>]*><title>/);
  const multi = renderPage(buildModel((() => { const l = fixtureLoaded(); l.presentation.notes.push({ kind: 'inferred', on: 'solution-spec.components.write-reminder', text: 'a second one' }); return l; })()));
  assert.match(multi, /data-peek="s2-b1-notes-write-reminder" aria-label="2 notes on write-reminder"><circle[^>]*r="10"\/><text[^>]*>2<\/text>/);
});

test('the notes stay under the map as the no-script fallback, grouped by component', () => {
  const box = between(html, '<details class="marker map-notes" id="s2-b1-notes">', '</details>\n<p class="caption">');
  assert.match(box, /<div class="map-note-group" data-for="write-reminder"><h6><a class="ref" href="#component-write-reminder"/);
  assert.match(box, /<div class="group-notes" id="s2-b1-notes-write-reminder"><aside class="note note-choice lvl-high" data-note="wording-is-a-skill">/);
  assert.match(box, /Closest alternative/);
});

// ---- peek: one preview mechanism for links and note markers ---------------------

test('peek: every data-peek points at an element that exists, and there is one template per item, not per link', () => {
  const ids = new Set(allIds(html));
  const targets = [...html.slice(0, html.indexOf('<script>')).matchAll(/data-peek="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(targets.length > 100, 'links, map boxes, lifeline heads and markers all carry one');
  for (const t of new Set(targets)) assert.ok(ids.has(t), t);
  const templates = [...html.matchAll(/<template id="(peek-[^"]+)">/g)].map((m) => m[1]);
  assert.equal(new Set(templates).size, templates.length);
  assert.equal(templates.length, 5 + 5 + 4 + 1 + 2 + 11, 'components, requirements, connections, constraints, no-gos, notes');
  assert.equal((html.match(/Deterministic logic that changes on its own schedule/g) ?? []).length, 1, 'the full card is written once; previews do not copy it');
});

test('peek: every link to a component, requirement, connection, constraint or no-go carries one', () => {
  const refs = [...html.matchAll(/<a class="ref[^"]*" href="#((?:component|requirement|connection|constraint|no-go)-[^"]+)"([^>]*)>/g)];
  assert.ok(refs.length > 50);
  for (const [, id, rest] of refs) assert.match(rest, /data-peek="peek-/, id);
  // map boxes and lifeline heads too
  for (const m of html.matchAll(/<a href="#component-([^"]+)" class="box[^"]*"([^>]*)>/g)) assert.match(m[2], /data-peek="peek-component-/);
  // links that have no entry to preview do not pretend to
  assert.doesNotMatch(html, /href="#reference-components"[^>]*data-peek/);
});

test('peek: the previews are compact forms of the entries', () => {
  const tpl = (id) => {
    const from = html.slice(html.indexOf(`<template id="${id}">`));
    return from.slice(0, from.indexOf('</template>'));
  };
  const c = tpl('peek-component-send-reminders');
  assert.match(c, /<span class="tag">script<\/span><span class="tag tag-action">build<\/span>/);
  assert.match(c, /<p class="purpose">Runs the weekly round of reminders<\/p>/);
  assert.match(c, /<h5>Owns<\/h5>[\s\S]*which invoices are due a reminder/);
  assert.match(c, /<h5>Does not<\/h5>[\s\S]*write the wording/);
  assert.doesNotMatch(c, /Why separate|Calls|Called by|Requirements/);
  const ext = tpl('peek-component-email-provider');
  assert.match(ext, /<h5>Relied on for<\/h5>[\s\S]*bounce reports/);
  assert.doesNotMatch(ext, /Owns/);
  const r = tpl('peek-requirement-remind.after-a-week');
  assert.match(r, /A client gets a reminder once an invoice is more than a week\noverdue\./);
  assert.match(r, /Owners: <a class="ref" href="#component-send-reminders"/);
  assert.match(r, />1 case</);
  const k = tpl('peek-connection-script-reads-billing');
  assert.match(k, /<a class="ref" href="#component-send-reminders"[^>]*><code>send-reminders<\/code><\/a> calls <a class="ref" href="#component-billing-service"/);
  assert.match(k, /Uses list overdue invoices; record a reminder/);
  assert.match(tpl('peek-constraint-existing-billing'), /Overdue status comes from the existing billing service/);
  assert.match(tpl('peek-no-go-taking-payment'), /Taking payment from within a reminder/);
});

test('peek: note markers preview their notes, from the notes already on the page', () => {
  const m = html.match(/<summary data-peek="(marker-\d+)">1 note<\/summary><div class="marker-body" id="\1">/);
  assert.ok(m, 'a marker whose body is the peek source');
  assert.match(html, /<details class="marker"><summary data-peek="marker-\d+">/);
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length);
});

test('peek: hover with a short delay, focus, tap, Escape, stays open over the popover, stays in the viewport', () => {
  assert.match(script, /document\.createElement\('div'\)/);
  assert.match(script, /pop\.className = 'note-pop'/);
  assert.match(script, /closest\('\[data-peek\]'\)/);
  assert.match(script, /e\.pointerType !== 'mouse'/, 'hover is for a mouse');
  assert.match(script, /openTimer = setTimeout\(function \(\) \{ showPop\(t\); \}, 300\)/, 'a short open delay');
  assert.match(script, /'focusin'/);
  assert.match(script, /e\.key === 'Escape'/);
  assert.match(script, /pop\.addEventListener\('pointerenter', function \(\) \{ clearTimeout\(hideTimer\)/);
  assert.match(script, /pop\.addEventListener\('pointerleave', hideSoon\)/);
  assert.match(script, /var options = \[\[r\.right \+ 8, cy\], \[mid, r\.bottom \+ 8\], \[mid, r\.top - h - 8\], \[r\.left - w - 8, cy\]\]/, 'beside, then below, above, left');
  assert.match(script, /Math\.min\(pick\[1\], vh - h - 8\)/, 'clamped into the viewport');
  assert.match(script, /first tap previews, the second follows the link/);
  assert.match(script, /src\.tagName === 'TEMPLATE' \? src\.content\.cloneNode\(true\) : src\.cloneNode\(true\)/, 'cloned from the page');
  assert.match(script, /removeAttribute\('data-peek'\)/, 'no peek inside a peek');
  assert.match(css, /\.note-pop \{[^}]*position: absolute;[^}]*max-height: min\(26rem, calc\(100vh - 16px\)\);[^}]*overflow: auto/);
});

test('peek: without script the links are plain links and the notes are details', () => {
  assert.match(html, /<a class="ref" href="#component-billing-service" data-peek=/);
  assert.match(html, /<details class="marker"><summary data-peek=/);
  assert.match(html, /<div hidden>\n<template id="peek-component-/);
});

// ---- {references} in prose --------------------------------------------------------

test('braces: a {reference} in prose becomes the item\'s key, linked, with a preview; code and escaping still work', () => {
  const top = between(html, '<div class="summary">', '<p class="counts">');
  assert.match(top, /A weekly <a class="ref" href="#component-send-reminders" data-peek="peek-component-send-reminders"><code>send-reminders<\/code><\/a> script asks/);
  const s1 = between(html, 'id="section-1"', 'id="section-2"');
  assert.match(s1, /the only change\s+to something that already exists is <a class="ref" href="#component-billing-service"[^>]*><code>billing-service<\/code><\/a>\./);
  const s2 = between(html, 'id="section-2"', 'id="section-3"');
  assert.match(s2, /<code>billing-service<\/code> is\s+changed/, 'backtick code is untouched');
  assert.match(s2, /The wording lives in <a class="ref" href="#component-write-reminder"[^>]*><code>write-reminder<\/code>/);
  assert.match(s2, /<p class="caption"><a class="ref" href="#component-send-reminders"[^>]*><code>send-reminders<\/code><\/a> drives everything;/);
  // a note's text and alternative
  assert.match(html, /pending the bookkeeper&#39;s answer; see <a class="ref" href="#requirement-remind.at-most-weekly"[^>]*><code>remind.at-most-weekly<\/code>/);
  assert.match(html, /Closest alternative\.<\/strong> A template in <a class="ref" href="#component-send-reminders"/);
  assert.doesNotMatch(html, /\{solution-spec|\{requirements/);
});

test('braces: an unresolved one is reported, shown as plain text, and nothing else in the prose is interpreted', () => {
  const l = fixtureLoaded();
  l.presentation.summary = 'See {solution-spec.components.ghost} and {not.a.thing} and `{solution-spec.components.ghost}` and <b>{x}</b>.';
  l.presentation.story[0].text = 'Also {requirements.remind.nope}.';
  l.presentation.story[1].blocks[0].caption = 'Caption {solution-spec.connections.nope}.';
  l.presentation.notes[0].text = 'Note {solution-spec.no-gos.nope}.';
  l.presentation.notes[0].alternative = 'Alt {solution-spec.constraints.nope}.';
  const m = buildModel(l);
  const where = m.problems.unresolved.map((u) => `${u.ref} @ ${u.where}`);
  assert.ok(where.some((w) => /ghost @ summary/.test(w)));
  assert.ok(where.some((w) => /not\.a\.thing @ summary/.test(w)));
  assert.equal(where.filter((w) => /ghost @ summary/.test(w)).length, 1, 'the one in backticks is code, not a reference');
  assert.ok(where.some((w) => /remind\.nope @ story\[0\]/.test(w)));
  assert.ok(where.some((w) => /connections\.nope @ .*caption/.test(w)));
  assert.ok(where.some((w) => /no-gos\.nope @ notes\[0\]\.text/.test(w)));
  assert.ok(where.some((w) => /constraints\.nope @ notes\[0\]\.alternative/.test(w)));
  const out = renderPage(m);
  assert.match(out, /See \{solution-spec\.components\.ghost\} and \{not\.a\.thing\} and <code>\{solution-spec\.components\.ghost\}<\/code> and &lt;b&gt;\{x\}&lt;\/b&gt;\./);
  assert.match(out, /Also \{requirements\.remind\.nope\}\./);
  assert.match(out, /Unresolved references[\s\S]*<code>solution-spec\.components\.ghost<\/code> in summary/);
  assert.deepEqual(balanceErrors(out), []);
});

// ---- navigation, pinned headings, colour ----------------------------------

const css = html.slice(html.indexOf('<style>'), html.indexOf('</style>'));
const script = html.slice(html.indexOf('<script>'), html.indexOf('</script>'));

test('the contents sidebar is sticky on wide screens and scrolls itself when long', () => {
  assert.match(css, /@media \(min-width: 61em\) \{[^@]*\.toc-nav \{[^}]*position: sticky;[^}]*top: 1rem;[^}]*max-height: calc\(100vh - 2rem\);[^}]*overflow-y: auto/);
  assert.match(html, /<nav class="toc-nav" aria-label="Contents">/);
});

test('the contents entry for the current section is marked with aria-current and styled from it', () => {
  assert.match(css, /\.toc a\[aria-current\] \{[^}]*font-weight: 600/, 'not by colour alone');
  assert.match(css, /\.toc a\[aria-current\] \{[^}]*box-shadow: inset 3px/);
  assert.match(script, /setAttribute\('aria-current', 'location'\)/);
  assert.match(script, /addEventListener\('scroll'/);
  assert.match(script, /a\.addEventListener\('click'/, 'also on click');
  // the entries it watches: every story section and every reference part, and every target exists
  const ids = allIds(html);
  const hrefs = [...between(html, '<nav class="toc-nav"', '</nav>').matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
  assert.equal(hrefs.length, 8 + 5 + 1);
  for (const h of hrefs) assert.ok(ids.includes(h), h);
  assert.ok(hrefs.includes('reference-requirements') && hrefs.includes('section-1') && hrefs.includes('checks'));
});

test('without script nothing hides: the contents are open and there is no smooth-scroll animation', () => {
  assert.match(html, /<details class="toc" open>/);
  assert.doesNotMatch(css, /(?<!over)scroll-behavior/); // overscroll-behavior (the menu panel) is not smooth scrolling
});

test('headings are pinned: section title, then the item being read, with opaque themed backgrounds', () => {
  assert.match(css, /main h2, \.part > h3 \{\s*position: sticky; top: 0;[^}]*height: var\(--bar1\);[^}]*background: var\(--bg\);[^}]*white-space: nowrap; overflow: hidden; text-overflow: ellipsis/);
  assert.match(css, /\.story \.card > header, \.reference \.card > header, \.story article\.req > h4, \.reference \.group > h4 \{\s*position: sticky; top: var\(--bar1\);[^}]*height: var\(--bar2\);[^}]*background: var\(--surface\);[^}]*text-overflow: ellipsis/);
  assert.match(css, /main section\.reference > h2 \{ position: static/, 'the reference part, not "Reference", is pinned');
  // the structure that bounds each pinned heading to its own part or group
  assert.equal((html.match(/<section class="part">/g) ?? []).length, 5);
  assert.equal((html.match(/<section class="group"><h4 id="requirements-/g) ?? []).length, 3);
  assert.match(html, /<section class="story" id="section-1"><h2>/);
});

test('pinned bars stay compact, and smaller still on a phone', () => {
  const rem = (v) => Number(/([\d.]+)rem/.exec(v)[1]);
  const bar1 = rem(/--bar1: ([\d.]+rem)/.exec(css)[1]);
  const bar2 = rem(/--bar2: ([\d.]+rem)/.exec(css)[1]);
  assert.ok(bar1 + bar2 <= 5);
  const phone = css.slice(css.indexOf('@media (max-width: 40em)'));
  assert.ok(rem(/--bar1: ([\d.]+rem)/.exec(phone)[1]) + rem(/--bar2: ([\d.]+rem)/.exec(phone)[1]) <= 4);
});

test('every anchor target lands below the pinned headings', () => {
  assert.match(css, /\[id\] \{ scroll-margin-top: calc\(var\(--bar1\) \+ var\(--bar2\) \+ 0\.75rem\); \}/);
  assert.match(css, /article\[id\], li\[id\], h4\[id\], \.group\[id\] \{ scroll-margin-top: calc\(var\(--bar1\) \+ 0\.25rem\); \}/);
  assert.match(css, /section\.story\[id\], section\.checks\[id\], \.part > h3\[id\], #top \{ scroll-margin-top: 0; \}/);
});

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const vars = (block) => Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
const light = vars(css.slice(css.indexOf(':root'), css.indexOf('@media (prefers-color-scheme: dark)')));
const dark = vars(css.slice(css.indexOf('@media (prefers-color-scheme: dark)'), css.indexOf('* { box-sizing')));

test('one purple accent in both themes, with AA contrast for link-sized text', () => {
  const hue = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  };
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    assert.ok(hue(t.accent) > 255 && hue(t.accent) < 285, `${name} accent is purple`);
    assert.ok(contrast(t.accent, t.bg) >= 4.5, `${name}: link on page`);
    assert.ok(contrast(t.accent, t.surface) >= 4.5, `${name}: link on cards`);
    assert.ok(contrast(t.accent, t['accent-tint']) >= 4.5, `${name}: current entry and open markers`);
    assert.ok(contrast(t.fg, t.bg) >= 7 && contrast(t.muted, t.bg) >= 4.5 && contrast(t.muted, t.surface) >= 4.5, `${name}: text`);
  }
  // deeper violet on light, lighter lavender on dark
  assert.ok(luminance(light.accent) < 0.15 && luminance(dark.accent) > 0.3);
  // neutrals lean slightly toward the accent instead of being grey
  for (const t of [light, dark]) for (const k of ['bg', 'fg', 'muted', 'rule']) assert.ok(hue(t[k]) > 240 && hue(t[k]) < 290, `${k} is tinted`);
  // it is the only accent: no other hue is used for chrome
  const hexes = [...new Set(css.match(/#[0-9a-f]{6}/g))];
  assert.ok(hexes.every((h) => Object.values(light).includes(h) || Object.values(dark).includes(h)));
  assert.equal(css.match(/(?<!var\(--)accent: /g)?.length, 2);
});

test('note kinds stay distinguishable without colour: a label and a border style each', () => {
  const styles = ['choice', 'inferred', 'provisional', 'unresolved', 'left-out'].map((k) => {
    const rule = new RegExp(`\.note-${k.replace('-', '\-')} \{([^}]*)\}`).exec(css)[1];
    return rule.replace(/border-color[^;]*;?|border-left-color[^;]*;?/g, '').trim();
  });
  assert.equal(new Set(styles).size, 5);
  for (const k of ['Choice', 'Inferred', 'Provisional', 'Unresolved', 'Left out']) assert.match(html, new RegExp(`<span class="note-kind">${k}</span>`));
});

// ---- attention on the page ----------------------------------------------------------

test('strip: every high item, spec items and notes, under the summary, with its reason and a preview', () => {
  const model = buildModel(fixtureLoaded());
  renderPage(model);
  const strip = between(html, '<section class="first"', '</section>');
  assert.match(strip, /Look at these first <span class="count">4<\/span>/);
  assert.equal((strip.match(/<li>/g) ?? []).length, 4);
  assert.match(strip, /<span class="tag">component<\/span> <a class="ref" href="#component-billing-service" data-peek="peek-component-billing-service"><code>billing-service<\/code><\/a> <span class="first-why">It changes a service other things already depend on\.<\/span>/);
  assert.match(strip, /<span class="tag">requirement<\/span> <a class="ref" href="#requirement-remind.at-most-weekly"[^>]*>.*Defines the weekly limit/);
  assert.match(strip, /<span class="tag">no-go<\/span>.*Moving money is the one thing/);
  // a note: its first sentence, linked to where the notes are listed, previewing the note
  assert.match(strip, /<span class="tag tag-note">choice<\/span> <a class="ref" href="#note-1" data-peek="peek-note-note-1">The wording is a skill rather than a template in the script, so tone can be judged per client\.<\/a>/);
  assert.ok(html.includes('id="note-1"'), 'the link has somewhere to land');
  assert.ok(html.indexOf('<section class="first"') > html.indexOf('<div class="summary">') && html.indexOf('<section class="first"') < html.indexOf('<p class="counts">'));
  assert.equal(highItems(model).length, 4);
  // the count line stays one short line
  assert.match(html, /<p class="counts">5 components · 5 requirements, 7 cases · 11 notes · 4 high · <a href="#folded">\d+ routine items folded<\/a><\/p>/);
  assert.match(html, /<p class="folded-line" id="folded">Folded as routine: /);
  // nothing high, no strip
  const none = page((l) => { l.presentation.attention = []; l.presentation.notes.forEach((n) => delete n.level); });
  assert.doesNotMatch(none, /class="first"/);
});

test('high: a mark that is not only a colour, the reason, and shown open', () => {
  const ref = html.slice(html.indexOf('id="reference"'));
  const from = ref.slice(ref.indexOf('id="component-billing-service"'));
  const card = from.slice(0, from.indexOf('</article>'));
  assert.match(card, /<span class="lvl-mark">High<\/span>/);
  assert.match(card, /<p class="why">It changes a service other things already depend on\.<\/p>/);
  assert.match(card, /<details class="card-more" data-body="high" open>/);
  assert.match(css, /\.lvl-mark \{[^}]*text-transform: uppercase/);
  assert.match(css, /\.why \{[^}]*border-left: 3px solid/);
  // a high requirement shows its statement and why, but its cases stay folded
  const s5 = between(html, 'id="section-5"', 'id="section-6"');
  assert.match(s5, /<details class="req-more lazy" data-req="remind.at-most-weekly">/);
  assert.match(s5, /<p class="why">Defines the weekly limit, which is easy to get subtly wrong\.<\/p>/);
  // and a high component is drawn with the flag on the map
  assert.match(html, /<g class="high-flag"><title>High attention<\/title>/);
  assert.match(html, /<a href="#component-billing-service" class="box lvl-high"/);
});

test('normal: one line, the rest a click away; low: folded into a count that opens in place', () => {
  const s4 = between(html, 'id="section-4"', 'id="section-5"');
  assert.match(s4, /<details class="fold" data-fold="low"><summary>1 routine component<\/summary>/);
  assert.match(s4, /<details class="fold" data-fold="normal" open><summary>3 more components at normal attention<\/summary>/);
  const s5 = between(html, 'id="section-5"', 'id="section-6"');
  assert.match(s5, /<details class="fold" data-fold="normal" open><summary>3 more requirements at normal attention<\/summary>/);
  assert.match(s5, /<details class="fold" data-fold="low"><summary>1 routine requirement<\/summary>/);
  // the high one comes first, outside any fold
  assert.ok(s5.indexOf('remind.at-most-weekly') < s5.indexOf('data-fold="normal"'));
  assert.match(s5.slice(s5.indexOf('data-fold="low"')), /gentler-for-long-standing/);
  const s7 = between(html, 'id="section-7"', 'id="section-8"');
  assert.match(s7, /class="lvl-normal ent"><div class="ent-head"><span class="ent-key"><a class="ref" href="#constraint-existing-billing"/);
  assert.match(s7, /taking-payment/);
  assert.doesNotMatch(s7, /multiple-contacts/);
});

test('notes block: high first, then the rest, the minor ones folded into a count', () => {
  const s8 = between(html, 'id="section-8"', 'id="reference"');
  const fold = s8.indexOf('data-fold="normal"');
  const minor = s8.indexOf('data-fold="low"');
  assert.ok(fold > -1 && fold < minor);
  assert.match(s8, /<summary>3 notes<\/summary>/);
  assert.match(s8, /<summary>2 minor notes<\/summary>/);
  const low = s8.slice(minor);
  assert.equal((low.match(/<aside class="note /g) ?? []).length, 2);
  assert.match(low, /lvl-low/);
  // notes placed after a block are grouped the same way
  const placed = between(html, 'id="s4-b2-notes"', 'id="s4-b3"');
  const high = placed.indexOf('note-choice lvl-high');
  assert.ok(high > -1 && high < placed.indexOf('data-fold="normal"'));
  assert.match(placed, /<summary>3 more notes at normal attention<\/summary>/);
});

test('the detail control: High only, Default, Everything; remembered; opens and closes only', () => {
  assert.match(html, /<div class="view-ctl" role="radiogroup" aria-label="Detail" hidden>/);
  for (const v of ['high', 'default', 'all']) assert.match(html, new RegExp(`<button type="button" role="radio" aria-checked="(?:true|false)" data-view="${v}">`));
  assert.match(between(html, '<nav class="toc-nav"', '<details class="toc"'), /High only<\/button><button[^>]*>Default<\/button><button[^>]*>Everything/);
  // remembered, wrapped in try/catch
  assert.match(script, /try \{ var v = localStorage\.getItem\('review-view'\);[^}]*\} catch \(e\) \{\}/);
  assert.match(script, /try \{ localStorage\.setItem\('review-view', v\); \} catch \(err\) \{\}/);
  // what each view does to what is expanded
  assert.match(script, /details\[data-body\]'\), function \(d\) \{ d\.open = d\.getAttribute\('data-body'\) === 'high' \|\| v === 'all'/);
  assert.match(script, /details\[data-fold="low"\]'\), function \(d\) \{ d\.open = v === 'all'/);
  assert.match(script, /details\[data-fold="normal"\]'\), function \(d\) \{ d\.open = v !== 'high'/);
  // it removes nothing, and a jump to a folded item opens what holds it
  assert.doesNotMatch(script, /\.remove\(\)|removeChild|display = 'none'/);
  assert.match(script, /for \(var n = el; n; n = n\.parentElement\) if \(n\.tagName === 'DETAILS'\) n\.open = true;/);
  // without script the default view is what the markup says
  assert.match(html, /<details class="fold" data-fold="normal" open>/);
  assert.doesNotMatch(html, /<details class="fold" data-fold="low" open>/);
});

test('checks: how many items are folded, so hidden is never silent', () => {
  assert.deepEqual(foldedCounts(buildModel(fixtureLoaded())), [['component', 1], ['requirement', 1], ['no-go', 1], ['note', 2]]);
  const checks = html.slice(html.indexOf('id="checks"'));
  assert.match(checks, /Folded as routine: 1 component, 1 requirement, 1 no-go, 2 notes\./);
  assert.doesNotMatch(checks, /None\./);
});

test('chrome stays short: no boilerplate, no empty headings', () => {
  assert.doesNotMatch(html, /Generated from the spec|This diagram is wider|The cases are in the reference entry|Every component and requirement named/);
  const clean = page((l) => { l.presentation.story[6].blocks[1] = { block: 'no-gos' }; });
  const c = clean.slice(clean.indexOf('id="checks"'));
  assert.match(c, /<p>No problems\.<\/p>/);
  assert.doesNotMatch(c, /<h3>/);
});

// ---- legend and strip ------------------------------------------------------------------

const legendOf = (out, id) => {
  const from = out.slice(out.indexOf(`id="${id}"`));
  return [...from.slice(0, from.indexOf('</ul>')).matchAll(/<\/svg>([^<]*)<\/li>/g)].map((m) => m[1]);
};

test('legend: names each encoding the map uses, and only those', () => {
  // the fixture's first map: build, modify, reuse, external, an outside name, a high component, a low one, notes
  assert.deepEqual(legendOf(html, 's2-b1'), ['calls: from the caller to what it calls', 'group: an arrow to or from the frame goes to or from every box in it', 'build', 'modify', 'reuse', 'external', 'outside the plan', 'high attention', 'low attention', 'has notes']);
  // the second map shows only build and modify, highlights one thing, and has no outside name
  const second = legendOf(html, 's4-b1');
  assert.ok(second.includes('build') && second.includes('modify'));
  assert.ok(!second.includes('reuse') && !second.includes('external') && !second.includes('outside the plan'));
  assert.ok(second.includes('not in focus'), 'highlight dims the rest');
  // no modify or reuse swatch when no such component is on the map
  const only = page((l) => {
    l.presentation.story[1].blocks[0].layers = [['solution-spec.components.send-reminders'], ['solution-spec.components.write-reminder']];
    delete l.presentation.story[1].blocks[0].groups;
    delete l.presentation.story[1].blocks[0].arrows;
    delete l.presentation.story[1].blocks[0].subtitles;
    l.presentation.attention = [];
  });
  assert.deepEqual(legendOf(only, 's2-b1'), ['calls: from the caller to what it calls', 'build', 'has notes']);
  // not in focus is drawn differently from low attention, not just fainter
  assert.match(css, /svg \.dim \.shape, svg\.legend-dim \.shape \{ fill: none; stroke-width: 1; stroke-dasharray: 2 3; \}/);
  // the swatches are drawn in the same style as the boxes
  assert.match(html, /<svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true" class="legend-low">/);
  assert.match(css, /\.legend-low \{ opacity: 0\.6; \}/);
  assert.match(css, /svg \.lvl-low \{ opacity: 0\.6; \}/, 'the same fade as a low box');
});

test('legend: a Key fold below 700px, open in the markup so the export and wide screens show it', () => {
  const lists = html.split('<ul class="legend"').length - 1;
  assert.ok(lists >= 2);
  assert.equal(html.split('<details class="legend-key" open><summary>Key</summary><ul class="legend"').length - 1, lists, 'every legend is inside a Key fold');
  assert.ok(css.includes('.legend-key > summary { display: none; }'), 'no toggle when wide');
  assert.ok(css.includes('@media (max-width: 700px) {\n  .legend-key > summary { display: flex; align-items: center; min-height: 44px;'));
  // the page script closes the folds below 700px and opens them again when the window widens
  const at = html.indexOf("querySelectorAll('details.legend-key')");
  assert.ok(at > 0);
  const script = html.slice(at, at + 500);
  assert.ok(script.includes("matchMedia('(min-width: 701px)')") && script.includes('keys[i].open = wide.matches'));
});

test('return link: remembered per solution in localStorage, offered only by a plain visit, never scrolls by itself', () => {
  for (const s of [
    "'review-return:' + (nameEl ? nameEl.textContent.trim() : document.title)",
    'var RETURN_AFTER = 20000;',
    'JSON.parse(localStorage.getItem(RETURN)',
    'try { localStorage.setItem(RETURN, ',
    "addEventListener('pagehide', rememberPlace)", // saved when the page is hidden
    'if (!readerMoved) return;', // opening the page and leaving never overwrites the place with the top
    "a.href = '#' + encodeURIComponent(r.id);", // an ordinary in-page link: history entry and folds come from the shared click handler
    'if (location.hash || window.scrollY > window.innerHeight / 2',
  ]) assert.ok(html.includes(s), s);
  // each storage access sits in a try
  const read = html.indexOf('JSON.parse(localStorage.getItem(RETURN)');
  assert.ok(html.slice(read - 40, read).includes('try {'));
  assert.match(css, /\.return-place \.rp-go \{[^}]*min-height: 44px/);
  assert.ok(css.includes('.return-place .rp-x { min-width: 44px; min-height: 44px;'));
});

test('strip: one row for an attention entry that covers several items, linked to the group', () => {
  const grouped = page((l) => {
    l.presentation.attention = [{ on: 'requirements.remind', level: 'high', why: 'These define the weekly rule.' }, { on: 'solution-spec.components.billing-service', level: 'high', why: 'Changes a shared service.' }];
    l.presentation.notes.forEach((n) => delete n.level);
  });
  const strip = between(grouped, '<section class="first"', '</section>');
  assert.match(strip, /Look at these first <span class="count">2<\/span>/);
  assert.equal((strip.match(/<li>/g) ?? []).length, 2);
  assert.match(strip, /<span class="tag">requirement<\/span> <a class="ref" href="#requirements-remind"><code>remind<\/code><\/a> <span class="first-count">3 requirements<\/span> <span class="first-why">These define the weekly rule\.<\/span>/);
  assert.doesNotMatch(strip, /at-most-weekly|after-a-week|gentler/, 'the covered items are not listed one by one');
  assert.match(strip, /billing-service/, 'a single item keeps its own row');
  // individually rated items and notes stay one row each
  assert.equal((between(html, '<section class="first"', '</section>').match(/<li>/g) ?? []).length, 4);
  // an entry on a section: one row linked to the section, mixed types say "items"
  const mixed = page((l) => {
    l.presentation.attention = [{ on: 'solution-spec', level: 'high', why: 'The lot.' }];
    l.presentation.notes.forEach((n) => delete n.level);
  });
  assert.match(between(mixed, '<section class="first"', '</section>'), /<span class="tag">items<\/span> <a class="ref" href="#top"><code>solution-spec<\/code><\/a> <span class="first-count">\d+ items<\/span>/);
});

test('the served page has no folded notes list under a map: markers preview from templates and jump to the real card', () => {
  const served = renderPage(buildModel(fixtureLoaded()), { bodyEnd: '<!-- server -->' });
  assert.doesNotMatch(served, /<details class="marker map-notes"|on this map|Notes on the components in this map/);
  assert.match(served, /<template id="s2-b1-notes-write-reminder"><aside class="note note-choice lvl-high" data-note="wording-is-a-skill">/);
  const badge = served.match(/<a href="([^"]+)" class="badge" data-peek="s2-b1-notes-write-reminder"/);
  assert.ok(badge, 'the marker still previews its notes');
  assert.notEqual(badge[1], '#s2-b1-notes');
  const id = badge[1].slice(1);
  assert.match(served, new RegExp(`<aside class="note [^"]*" id="${id}"[^>]*data-note="wording-is-a-skill"`));
  // every marker's preview source exists
  for (const m of served.matchAll(/class="badge" data-peek="([^"]+)"/g)) assert.ok(served.includes(`id="${m[1]}"`), m[1]);
});

test('cases are always folded: high requirements, the Everything view, previews, the reference', () => {
  // no case list is open or opened by a level or a view: the control carries neither open nor data-body
  assert.doesNotMatch(html, /<details class="req-more[^>]*(data-body|open)/);
  assert.equal((html.match(/<details class="req-more/g) || []).length > 3, true);
  // the high requirement, in the story and in the reference
  assert.match(html, /<article class="req lvl-high" id="requirement-remind.at-most-weekly">[\s\S]*?<details class="req-more">/);
  // the view control opens only what carries data-body, and the cases carry none
  assert.match(script, /querySelectorAll\('details\[data-body\]'\)/);
  assert.doesNotMatch(script, /req-more/);
  // a high component's body still opens (its lists), with its requirement list's cases folded
  assert.match(html, /<details class="card-more" data-body="high" open>/);
});

test('a jump to a case opens only the list that holds it', () => {
  // the existing jump opens every details around the target, and nothing else
  assert.match(script, /for \(var n = el; n; n = n\.parentElement\) if \(n\.tagName === 'DETAILS'\) n\.open = true;/);
  // so a link into one requirement's cases can only open that requirement's own control
  const entries = html.match(/<article class="req lvl-[a-z]+" id="requirement-[^"]+">[\s\S]*?<\/article>/g) || [];
  assert.ok(entries.length > 1);
  for (const e of entries) assert.equal((e.match(/<details class="req-more/g) || []).length, 1);
});

test('changes view: a requirement whose cases changed opens only the changed cases; the rest sit behind "N unchanged cases"', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../changes-client.js', import.meta.url), 'utf8');
  assert.match(src, /' unchanged case' \+ \(run\.length === 1 \? '' : 's'\)/);
  assert.match(src, /more\.open = true;/);
  assert.match(src, /querySelectorAll\('section\.case'\)/);
  // folds that "changed only" opens are component folds, never a case list
  assert.match(src, /querySelectorAll\('main details\[data-fold\]'\)/);
});

test('entries with a key and prose: a header row, then the statement as its own block', () => {
  const lis = html.match(/<li class="lvl-[a-z]+ ent"[^>]*>[\s\S]*?<\/p>/g) || [];
  assert.ok(lis.length >= 6, 'requirements in cards, constraints, no-gos, connections');
  for (const li of lis) {
    assert.match(li, /^<li[^>]*><div class="ent-head"><span class="ent-key">/, li.slice(0, 80));
    // the header holds the key and the badge only; the statement follows it as a paragraph of its own
    assert.match(li, /<\/div><p class="statement">/);
  }
  assert.match(html, /<li id="connection-[^"]+" class="ent"><div class="ent-head">/);
  const css = html.match(/<style>[\s\S]*?<\/style>/)[0];
  assert.match(css, /\.ent-head \{[^}]*display: flex[^}]*min-height/);
  assert.match(css, /\.ent-key \{[^}]*white-space: nowrap/);
});
