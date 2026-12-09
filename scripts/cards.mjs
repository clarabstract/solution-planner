// HTML for the things that appear both in the story and in the reference:
// component cards, requirement entries, notes and their markers.

import { countCases } from './load.mjs';
import { anchorHref, compId, compLink, entryLink, peekAttr, peekId, reqId, reqLink, rich, richParagraphs } from './links.mjs';
import { anchorKey } from './resolve.mjs';
import { itemMarkers, noteMarkers } from './review-targets.mjs';
import { esc, paragraphs, plain, plural, shortRef, text, toList } from './util.mjs';

export const KIND_LABEL = { choice: 'Choice', inferred: 'Inferred', provisional: 'Provisional', unresolved: 'Unresolved', 'left-out': 'Left out' };

export { anchorHref, compId, compLink, reqId, reqLink };

// ---- Notes ---------------------------------------------------------------

export function noteCard(m, n, { anchor = false } = {}) {
  const on = n.on
    ? `on <a class="ref" href="${esc(anchorHref(n.on.anchor))}"${peekAttr(n.on.anchor)}>${n.onRef === 'solution-spec' ? 'the whole plan' : `<code>${esc(shortRef(n.onRef))}</code>`}</a>`
    : n.onRef
      ? `on <code>${esc(n.onRef)}</code> (unresolved)`
      : 'on the whole plan';
  const alt = n.alternative
    ? `<p class="note-alt"><strong>Closest alternative.</strong> ${rich(m, n.alternative)}</p>`
    : '';
  return `<aside class="note note-${esc(n.kind)} lvl-${esc(n.lvl ?? 'normal')}"${anchor ? ` id="${esc(n.id)}"` : ''}${n.key ? ` data-note="${esc(n.key)}"` : ''}${noteMarkers(n)}><p class="note-head"${n.key ? ' data-target-head' : ''}><span class="note-kind">${esc(KIND_LABEL[n.kind] ?? n.kind)}</span>${levelPill(n)} ${on}</p><p>${rich(m, n.text)}</p>${alt}</aside>`;
}

// `about` says what the notes are on, where the place alone doesn't
export function marker(m, anchor, { about = '' } = {}) {
  const notes = m.notesByAnchor.get(anchorKey(anchor)) ?? [];
  if (!notes.length) return '';
  const id = `marker-${(m.markerSeq = (m.markerSeq ?? 0) + 1)}`;
  return `<details class="marker"><summary data-peek="${id}">${plural(notes.length, 'note')}${about ? ` ${esc(about)}` : ''}</summary><div class="marker-body" id="${id}">${notes.map((n) => noteCard(m, n)).join('')}</div></details>`;
}

// ---- Requirement cases ---------------------------------------------------

function stepsHtml(steps) {
  const items = steps.map((s) => {
    let extra = '';
    if (s.table) {
      extra += `<table class="data"><tbody>${s.table.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    if (s.docString !== undefined) extra += `<pre>${esc(s.docString)}</pre>`;
    return `<li><span class="kw">${esc(s.keyword)}</span> ${esc(s.text)}${extra}</li>`;
  });
  return `<ol class="steps">${items.join('')}</ol>`;
}

const tagsHtml = (tags) => (tags?.length ? `<p class="gherkin-tags">${tags.map((t) => `<code>${esc(t)}</code>`).join(' ')}</p>` : '');

function caseHtml(c, n) {
  const title = c.name ? `${c.keyword}: ${c.name}` : `${c.keyword} ${n}`;
  let out = `<section class="case"><h5>${esc(title)}</h5>${tagsHtml(c.tags)}`;
  if (c.description) out += paragraphs(c.description);
  out += stepsHtml(c.steps);
  for (const ex of c.examples) {
    const extra = tagsHtml(ex.tags) + (ex.description ? paragraphs(ex.description) : '');
    if (extra) out += `<div class="examples-about">${extra}</div>`;
    out += `<table class="data examples"><caption>${esc(ex.name ? `Examples: ${ex.name}` : 'Examples')}</caption><thead><tr>${ex.header.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${ex.rows.map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;  }
  return out + '</section>';
}

// Cases are numbered through the whole file, Rules included, so "Example 3"
// names one case.
function itemsHtml(items, counter = { n: 0 }) {
  return items
    .map((it) => {
      if (it.kind === 'rule') {
        let out = `<section class="rule"><h5>${esc(it.name ? `Rule: ${it.name}` : 'Rule')}</h5>${tagsHtml(it.tags)}`;
        if (it.description) out += paragraphs(it.description);
        if (it.background) out += `<div class="background"><h6>Background</h6>${stepsHtml(it.background)}</div>`;
        return out + itemsHtml(it.items, counter) + '</section>';
      }
      counter.n += 1;
      return caseHtml(it, counter.n);
    })
    .join('');
}

export function casesHtml(req) {
  if (req.error) return `<p class="empty">This file could not be parsed: ${esc(req.error)}</p>`;
  let out = tagsHtml(req.tags);
  if (req.background) out += `<div class="background"><h6>Background</h6>${stepsHtml(req.background)}</div>`;
  return out + itemsHtml(req.items);
}

const casesSummary = (req) => (req.error ? 'cases unavailable' : plural(countCases(req.items), 'case'));

// ---- Attention ------------------------------------------------------------
// High items show in full with the reason, normal ones as one line with the
// rest a click away, low ones folded into a count that opens in place.

export const levelPill = (x) => (x.lvl === 'high' ? ' <span class="lvl-mark" data-level-mark>High</span>' : '');
export const whyLine = (m, x) => (x.lvl === 'high' && x.why ? `<p class="why">${rich(m, x.why)}</p>` : '');

// A component with a flagged line is never folded away, whatever its level.
export const hasFlags = (x) => Boolean(x.flaggedLines?.length);

// Renders items in three groups. `noun` is plural ("requirements"); `wrap`
// puts a group of rendered items in its container.
export function levelGroups(items, { render, noun, wrap = (h) => h, foldLabel }) {
  // what stays on show: high items, then any with a flagged line
  // A reason given once for a whole group is said once, on the first of a run
  // of items that took it from the same attention entry, not on every one.
  let via = null;
  const high = [...items.filter((x) => x.lvl === 'high'), ...items.filter((x) => x.lvl !== 'high' && hasFlags(x))].map((x) => {
    const again = Boolean(x.via) && x.via === via;
    via = x.via ?? null;
    return again ? { ...x, why: '' } : x;
  });
  const low = items.filter((x) => x.lvl === 'low' && !hasFlags(x));
  const normal = items.filter((x) => x.lvl !== 'high' && x.lvl !== 'low' && !hasFlags(x));
  const rows = (list) => wrap(list.map(render).join(''));
  const word = (n) => (n === 1 ? noun.replace(/s$/, '') : noun);
  let out = high.length ? rows(high) : '';
  if (normal.length) {
    // With nothing high or low beside them, normal items still sit in a
    // fold, a quiet one whose summary only shows in the High only view, so
    // that view can hide them like any other.
    out += high.length || low.length
      ? `<details class="fold" data-fold="normal" open><summary>${normal.length}${high.length ? ' more' : ''} ${esc(word(normal.length))}${high.length ? ' at normal attention' : ''}</summary><div class="fold-body">${rows(normal)}</div></details>`
      : `<details class="fold fold-quiet" data-fold="normal" open><summary>${normal.length} ${esc(word(normal.length))}</summary><div class="quiet-body">${rows(normal)}</div></details>`;
  }
  if (low.length) out += `<details class="fold" data-fold="low"><summary>${esc(foldLabel ? foldLabel(low.length) : `${low.length} routine ${word(low.length)}`)}</summary><div class="fold-body">${rows(low)}</div></details>`;
  return out;
}

// The cases are written out once, in the reference entry. Everywhere else the
// control copies them from there on first open (see style.mjs); without
// script it is a link to the entry.
// `tracked`: the page's script keeps its "unreviewed" up to date (data-case-state).
function moreControl(m, req, { entry, tracked = false }) {
  const owners = (m.reqOwners.get(req.key) ?? []).length;
  // only a high requirement's cases are reviewed up front; the rest say, quietly, that they weren't
  const unreviewed = req.lvl !== 'high' && !req.error && countCases(req.items) ? `<span class="case-state"${tracked ? ' data-case-state' : ''}> · unreviewed</span>` : '';
  const summary = esc(`${casesSummary(req)}, ${plural(owners, 'owner')}`) + unreviewed;
  // Cases are long: always folded on first render, whatever the attention level or view (no data-body, so the view control leaves it alone)
  const attrs = `class="req-more${entry ? '' : ' lazy'}"${entry ? '' : ` data-req="${esc(req.key)}"`} data-cases-fold`;
  if (entry) {
    const names = (m.reqOwners.get(req.key) ?? []).map((k) => compLink(m, k)).join(', ');
    return `<details ${attrs}><summary>${summary}</summary><div class="req-body"><p class="owners">Owners: ${names || '<span class="empty">none</span>'}</p>${casesHtml(req)}</div></details>`;
  }
  return `<details ${attrs}><summary>${summary}</summary><div class="req-body"><p><a href="#${esc(reqId(req.key))}">Open in reference</a></p></div></details>`;
}

// A requirement: key and statement on show, owners and cases behind a click.
// `entry` makes it the reference entry (it gets an id).
export function requirementEntry(m, req, { entry = false } = {}) {
  const name = entry ? `<code>${esc(req.key)}</code>` : reqLink(m, req.key);
  return `<article class="req lvl-${esc(req.lvl)}"${entry ? ` id="${esc(reqId(req.key))}"` : ''}${itemMarkers('requirement', req.key, req.lvl)} data-cases="${req.error ? 0 : countCases(req.items)}">
<h4 class="req-key" data-target-head>${name}${levelPill(req)}${req.draft ? ' <span class="tag">draft file</span>' : ''}</h4>
<p class="statement">${esc(req.statement)}</p>
${whyLine(m, req)}${marker(m, { type: 'requirement', key: req.key })}
${moreControl(m, req, { entry, tracked: true })}
</article>`;
}

// ---- Component card ------------------------------------------------------

// A line the presentation flags: said in words and weight, not colour alone.
const flagBody = (m, f, label = '') =>
  `<span class="lvl-mark">Check</span> ${label}<span class="line-text">${esc(f.line)}</span>${f.why ? ` <span class="line-why">${rich(m, f.why)}</span>` : ''}`;

// A routine line stays where it is, dimmed, and says so in words to a screen
// reader and in its title; the why is only ever in the title.
const lowLi = (f) => `<li class="line-low" title="${esc(f.why ? `Routine: ${plain(f.why)}` : 'Routine')}"><span class="sr-only">Routine: </span>${esc(f.line)}</li>`;

// `flag` and `low` find a line's rating, where the list's lines can carry one.
const ul = (v, m, flag, low) => {
  const items = toList(v).map((x) => {
    const f = flag?.(text(x));
    if (f) return `<li class="line-flag">${flagBody(m, f)}</li>`;
    const l = low?.(text(x));
    return l ? lowLi(l) : `<li>${esc(x)}</li>`;
  });
  return items.length ? `<ul>${items.join('')}</ul>` : '<p class="empty">none</p>';
};
export const FIELD_LABEL = { owns: 'Owns', 'does-not': 'Does not' };
const lineList = (m, c, name) => {
  const find = (list) => (line) => list.find((f) => f.field === name && f.line === line);
  return ul(c[name], m, find(c.flaggedLines), find(c.lowLines));
};

// The flagged lines beneath a closed card; style.mjs hides them once the card
// is open, since the lists there mark them.
function flaggedBeneath(m, c) {
  if (!c.flaggedLines.length) return '';
  return `<ul class="card-flags">${c.flaggedLines.map((f) => `<li class="line-flag">${flagBody(m, f, `<span class="line-list">${FIELD_LABEL[f.field]}:</span> `)}</li>`).join('')}</ul>`;
}
const field = (label, body) => `<div class="field"><h5>${esc(label)}</h5>${body}</div>`;

function linksOf(m, c) {
  const calls = m.connections.filter((x) => x.fromKey === c.key && x.toKey);
  const calledBy = m.connections.filter((x) => x.toKey === c.key && x.fromKey);
  const row = (x, other) =>
    `<li>${compLink(m, other)} <span class="uses">uses ${toList(x.uses).map(esc).join('; ') || 'nothing listed'}</span> <a class="ref conn" href="#connection-${esc(x.key)}"${peekAttr({ type: 'connection', key: x.key })}>${esc(x.key)}</a></li>`;
  if (!calls.length && !calledBy.length) return '';
  return `<div class="cols links">${field('Calls', calls.length ? `<ul>${calls.map((x) => row(x, x.toKey)).join('')}</ul>` : '<p class="empty">nothing</p>')}${field('Called by', calledBy.length ? `<ul>${calledBy.map((x) => row(x, x.fromKey)).join('')}</ul>` : '<p class="empty">nothing</p>')}</div>`;
}

function reqLine(m, r) {
  return `<li class="lvl-${esc(r.lvl)} ent"${itemMarkers('requirement', r.key, r.lvl)}><div class="ent-head" data-target-head="flex"><span class="ent-key">${reqLink(m, r.key)}</span>${levelPill(r)}</div><p class="statement">${esc(r.statement)}</p>${whyLine(m, r)}${moreControl(m, r, { entry: false })}${marker(m, { type: 'requirement', key: r.key })}</li>`;
}

// What the compact card says: how much there is behind it.
function counts(c) {
  const n = (v) => toList(v).length;
  const parts = [];
  if (c.action === 'external') parts.push([n(c['relied-on-for']), 'relied on']);
  else parts.push([n(c.owns), 'owns'], [n(c['does-not']), 'does-not']);
  if (c.action === 'modify') parts.push([n(c.changes), n(c.changes) === 1 ? 'change' : 'changes']);
  parts.push([c.requirementKeys.length, c.requirementKeys.length === 1 ? 'requirement' : 'requirements']);
  return parts.filter(([k]) => k).map(([k, l]) => `${k} ${l}`).join(', ');
}

export function componentCard(m, c, { entry = false } = {}) {
  const action = text(c.action);
  const name = entry ? `<code>${esc(c.key)}</code>` : compLink(m, c.key);
  let body = '';
  if (c.owns !== undefined || c['does-not'] !== undefined) {
    body += `<div class="cols">${field('Owns', lineList(m, c, 'owns'))}${field('Does not', lineList(m, c, 'does-not'))}</div>`;
  }
  if (c['why-separate']) body += field('Why separate', paragraphs(c['why-separate']));
  if (action === 'external') {
    body += `<div class="cols">${field('Relied on for', ul(c['relied-on-for']))}${field('Replace with', paragraphs(c['replace-with']))}</div>`;
  }
  if (action === 'modify') {
    body += `<div class="cols">${field('Changes', ul(c.changes))}${field('Affects', ul(c.affects))}</div>`;
    body += field('Breaking', `<p>${c.breaking === true ? 'Yes' : c.breaking === false ? 'No' : esc(c.breaking ?? 'not stated')}</p>`);
    if (c['purpose-change']) body += field('Purpose change', paragraphs(c['purpose-change']));
  }
  if (c.location) {
    const loc = String(c.location);
    body += field('Location', /^https?:\/\//.test(loc) ? `<p><a href="${esc(loc)}">${esc(loc)}</a></p>` : `<p><code>${esc(loc)}</code></p>`);
  }
  const reqs = c.requirementKeys.map((k) => m.reqByKey.get(k)).filter(Boolean);
  // each level group is a list of its own, so a fold is never directly inside a <ul>
  if (reqs.length) body += field('Requirements', levelGroups(reqs, { render: (r) => reqLine(m, r), noun: 'requirements', wrap: (h) => `<ul class="req-list">${h}</ul>` }));
  body += linksOf(m, c);
  const high = c.lvl === 'high';
  // the full card is written once, in the reference; elsewhere it is copied from there when opened
  const lazy = entry ? '' : ` lazy" data-card="${esc(c.key)}`;
  const inner = entry ? body : `<p><a href="#${esc(compId(c.key))}">Open in reference</a></p>`;
  return `<article class="card lvl-${esc(c.lvl)} action-${esc(action)}"${entry ? ` id="${esc(compId(c.key))}"` : ''}${itemMarkers('component', c.key, c.lvl)}>
<header data-target-head="flex"><h4>${name}</h4><span class="tag">${esc(c.kind)}</span><span class="tag tag-action">${esc(action)}</span>${levelPill(c)}</header>
${whyLine(m, c)}${marker(m, { type: 'component', key: c.key })}
<details class="card-more${lazy}" data-body="${high ? 'high' : 'normal'}"${high ? ' open' : ''}><summary class="brief"><span class="purpose">${esc(c.purpose)}</span> <span class="counts">${esc(counts(c))}</span>${c.flaggedLines.length ? ` <span class="to-check">${plural(c.flaggedLines.length, 'line')} to check</span>` : ''}</summary><div class="card-body">${inner}</div></details>${flaggedBeneath(m, c)}
</article>`;
}

// ---- Previews -------------------------------------------------------------
// One <template> per item that has an entry. Any element with data-peek
// pointing at one shows it in the shared popover (see style.mjs).

const compactList = (label, v, body = ul(v)) => (toList(v).length ? `<div class="field"><h5>${esc(label)}</h5>${body}</div>` : '');

export function peekTemplates(m) {
  const tpl = (type, key, body) => `<template id="${esc(peekId(type, key))}"><div class="peek"${type === 'note' ? '' : itemMarkers(type, key)}>${body}</div></template>`;
  const out = [];
  for (const c of m.components) {
    const action = text(c.action);
    const cols = action === 'external'
      ? compactList('Relied on for', c['relied-on-for'])
      : `<div class="cols">${compactList('Owns', c.owns, lineList(m, c, 'owns'))}${compactList('Does not', c['does-not'], lineList(m, c, 'does-not'))}</div>`;
    out.push(tpl('component', c.key, `<p class="peek-head" data-target-head>${entryLink('component', c.key)}<span class="tag">${esc(c.kind)}</span><span class="tag tag-action">${esc(action)}</span></p><p class="purpose">${esc(c.purpose)}</p>${cols}`));
  }
  for (const r of m.requirements) {
    const owners = (m.reqOwners.get(r.key) ?? []).map((k) => compLink(m, k)).join(', ') || 'none';
    out.push(tpl('requirement', r.key, `<p class="peek-head" data-target-head>${entryLink('requirement', r.key)}${r.draft ? '<span class="tag">draft file</span>' : ''}</p><p class="statement">${esc(r.statement)}</p><p class="owners">Owners: ${owners}</p><p class="owners">${esc(casesSummary(r))}</p>`));
  }
  const end = (k, raw) => (k ? compLink(m, k) : `<code>${esc(raw)}</code>`);
  for (const c of m.connections) {
    out.push(tpl('connection', c.key, `<p class="peek-head" data-target-head>${entryLink('connection', c.key)}</p><p>${end(c.fromKey, c.from)} calls ${end(c.toKey, c.to)}</p><p class="owners">Uses ${toList(c.uses).map(esc).join('; ') || 'nothing listed'}</p>`));
  }
  for (const c of m.constraints) out.push(tpl('constraint', c.key, `<p class="peek-head" data-target-head>${entryLink('constraint', c.key)}<span class="tag">constraint</span></p><p class="statement">${esc(c.statement)}</p>`));
  for (const c of m.noGos) out.push(tpl('no-go', c.key, `<p class="peek-head" data-target-head>${entryLink('no-go', c.key)}<span class="tag">no-go</span></p><p class="statement">${esc(c.statement)}</p>`));
  for (const n of m.notes) out.push(tpl('note', n.id, noteCard(m, n)));
  return out.join('\n');
}
