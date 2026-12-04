// Assembles the whole review page from the model.

import { FIELD_LABEL, KIND_LABEL, componentCard, compLink, hasFlags, levelGroups, levelPill, marker, noteCard, peekTemplates, reqLink, requirementEntry, whyLine } from './cards.mjs';
import { anchorHref, entryLink, peekAttr, peekId, rich, richParagraphs } from './links.mjs';
import { layoutMap, renderFlow, renderMap } from './diagrams.mjs';
import { countsOf } from './resolve.mjs';
import { CSS, SCRIPT } from './style.mjs';
import { itemMarkers, targetsOf, walkMarkers } from './review-targets.mjs';
import { esc, paragraphs, plain, plural, toList } from './util.mjs';

const cards = (html) => `<div class="cards">${html}</div>`;

// ---- Blocks --------------------------------------------------------------

// The legend names each encoding this map uses, and only those.
function legend(use) {
  const sample = (cls, extra = '', wrap = '') =>
    `<svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true"${wrap}><rect class="shape ${cls}" x="2" y="2" width="30" height="14" rx="${cls === 'shape-build' ? 6 : 2}"/>${extra}</svg>`;
  const dot = (cls, body = '') => `<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" class="${cls}"><circle cx="9" cy="9" r="${body ? 8 : 6}"/>${body}</svg>`;
  const arrow = '<svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true" class="legend-arrow"><path d="M2 9 L26 9"/><path class="head" d="M32 9 L25 5 L25 13 Z"/></svg>';
  const bothArrow = '<svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true" class="legend-arrow"><path d="M8 9 L26 9"/><path class="head" d="M32 9 L25 5 L25 13 Z"/><path class="head" d="M2 9 L9 5 L9 13 Z"/></svg>';
  const frame = '<svg width="34" height="18" viewBox="0 0 34 18" aria-hidden="true" class="legend-frame"><rect x="1.5" y="1.5" width="31" height="15" rx="4"/></svg>';
  const items = [
    use.arrows && [arrow, use.states ? 'can change to' : 'calls: from the caller to what it calls'],
    use.both && [bothArrow, 'can change either way'],
    use.frames && [frame, 'group: an arrow to or from the frame goes to or from every box in it'],
    use.build && [sample('shape-build'), 'build'],
    use.modify && [sample('shape-modify', '<rect class="shape-inner" x="5" y="5" width="24" height="8"/>'), 'modify'],
    use.reuse && [sample('shape-reuse'), 'reuse'],
    use.external && [sample('shape-external'), 'external'],
    use.outside && [sample('shape-plain').replace('rx="2"', 'rx="7"'), 'outside the plan'],
    use.states && [sample('shape-plain shape-state').replace('rx="2"', 'rx="7"'), 'a state'],
    use.high && [dot('legend-flag', '<text x="9" y="13" text-anchor="middle">!</text>'), 'high attention'],
    use.low && [sample('shape-build', '', ' class="legend-low"'), 'low attention'],
    use.notes && [dot('legend-note'), 'has notes'],
    use.dim && [sample('shape-build', '', ' class="legend-dim"'), 'not in focus'],
  ].filter(Boolean);
  // open in the markup (the export, no script, wide screens); the page script folds it below 700px
  return `<details class="legend-key" open><summary>Key</summary><ul class="legend" aria-label="Legend">${items.map(([svg, t]) => `<li>${svg}${esc(t)}</li>`).join('')}</ul></details>`;
}

// the scroll hint sits right before the diagram: the page script finds it there
const HINT = '<p class="tap-hint">Tap the diagram to open it full-screen.</p><p class="scroll-hint" hidden>Wider than the window: scroll sideways.</p>';
const diagram = (svg) => `${HINT}<div class="diagram">${svg}</div>`;

function mapBlock(m, b, id) {
  const layout = b.layout ?? layoutMap(m, b);
  const svg = renderMap(layout, {
    id,
    states: b.states,
    componentsByKey: m.componentsByKey,
    highlight: b.highlight,
    label: plain(b.caption) || 'Component map',
    noteCount: (k) => (m.notesByAnchor.get(`component:${k}`) ?? []).length,
    // the served page: a marker goes to its first note's own card
    noteHref: m.served ? (k) => { const n = (m.notesByAnchor.get(`component:${k}`) ?? []).find((x) => m.noteHome.has(x.id)); return n ? `#${n.id}` : '#top'; } : undefined,
    peek: (k) => peekAttr({ type: 'component', key: k }),
    level: (k) => m.componentsByKey.get(k)?.lvl ?? 'normal',
  });
  const onMap = new Set(b.layers.flat().map((c) => c.key).filter(Boolean));
  const groups = [...onMap].map((k) => [k, m.notesByAnchor.get(`component:${k}`) ?? []]).filter(([, ns]) => ns.length);
  const total = groups.reduce((n, [, ns]) => n + ns.length, 0);
  const sources = groups.map(([k, ns]) => `<template id="${esc(id)}-notes-${esc(k)}">${ns.map((n) => noteCard(m, n)).join("")}</template>`).join("");
  // The served page has previews: a marker previews its notes from the template, and the notes live after their items. The export has no script to rely on, so it keeps a folded list.
  const notesHtml = m.served ? sources : total
    ? `<details class="marker map-notes" id="${esc(id)}-notes"><summary>Notes on the components in this map (${total})</summary><div class="marker-body">${groups.map(([k, ns]) => `<div class="map-note-group" data-for="${esc(k)}"><h6>${compLink(m, k)}</h6><div class="group-notes" id="${esc(id)}-notes-${esc(k)}">${ns.map((n) => noteCard(m, n)).join('')}</div></div>`).join('')}</div></details>`
    : '';
  const comps = [...onMap].map((k) => m.componentsByKey.get(k)).filter(Boolean);
  const use = {
    outside: !b.states && b.layers.flat().some((c) => c.outside),
    states: Boolean(b.states),
    both: layout.routes.some((r) => r.both),
    high: comps.some((c) => c.lvl === 'high'),
    low: comps.some((c) => c.lvl === 'low'),
    notes: groups.length > 0,
    dim: (b.highlight ?? []).length > 0,
    arrows: layout.routes.length > 0,
    frames: layout.frames.size > 0,
  };
  for (const a of ['build', 'modify', 'reuse', 'external']) use[a] = comps.some((c) => c.action === a);
  return legend(use) + diagram(svg) + notesHtml;
}

function orderBlock(m, b) {
  return `<ol class="order">${b.steps
    .map(
      (s) =>
        `<li><h4>${esc(s.title)}</h4>${s.text ? `<p>${rich(m, s.text)}</p>` : ''}<p class="comps">${s.components.map((k) => compLink(m, k)).join(' ')}</p></li>`,
    )
    .join('')}</ol>`;
}

// Constraints or no-gos, one row each. `entry` makes them the reference
// entries: the key is plain text and the row gets the id links land on.
function statementRows(m, kind, pool, { entry = false } = {}) {
  return levelGroups(pool, {
    noun: kind === 'constraint' ? 'constraints' : 'no-gos',
    render: (e) => `<li class="lvl-${esc(e.lvl)} ent"${entry ? ` id="${kind}-${esc(e.key)}"` : ''}${itemMarkers(kind, e.key, e.lvl)}><div class="ent-head" data-target-head="flex"><span class="ent-key">${entry ? `<code>${esc(e.key)}</code>` : entryLink(kind, e.key)}</span>${levelPill(e)}</div><p class="statement">${esc(e.statement)}</p>${whyLine(m, e)}${marker(m, { type: kind, key: e.key })}</li>`,
    wrap: (html) => `<ul class="plain">${html}</ul>`,
  });
}

// A fact is usually text, but a list or a mapping is shown as one rather
// than as "[object Object]".
function factText(v) {
  if (Array.isArray(v)) return `<ul>${v.map((x) => `<li>${factText(x)}</li>`).join('')}</ul>`;
  if (v !== null && typeof v === 'object') return `<ul>${Object.entries(v).map(([k, x]) => `<li><strong>${esc(k)}:</strong> ${factText(x)}</li>`).join('')}</ul>`;
  return paragraphs(v);
}

function facts(m, b) {
  const labels = { problem: 'Problem', budget: 'Budget', stakes: 'Stakes' };
  const rows = b.fields.filter((f) => m.spec[f] !== undefined).map((f) => `<dt>${labels[f]}</dt><dd>${factText(m.spec[f])}${marker(m, { type: 'field', key: f })}</dd>`);
  return rows.length ? `<dl class="facts">${rows.join('')}</dl>` : '';
}

function notesBlock(m, notes, id) {
  const render = (n) => noteCard(m, n, { anchor: m.noteHome.get(n.id) === id });
  return levelGroups(notes, { render, noun: 'notes', foldLabel: (n) => `${n} minor ${n === 1 ? 'note' : 'notes'}` });
}

// The notes placed after the block that first shows their item in full: an
// element of its own, so the block's own id and structure stay as they are.
function placedNotes(m, b, id) {
  if (!b.placed?.length) return '';
  const pid = `${id}-notes`;
  return `<div class="block-notes placed-notes" id="${esc(pid)}">${notesBlock(m, b.placed, pid)}</div>`;
}

// The walkthrough's address of each part of the page, by its id ('summary' for the summary).
const walkAt = (m) => new Map(targetsOf(m).walkthrough.map((w) => [w.dom ?? 'summary', w.at]));

// Diagrams and build orders take a comment of their own; other blocks are commented on with their section.
const COMMENTED_BLOCKS = ['map', 'flow', 'order'];

function block(m, b, id) {
  let body;
  switch (b.type) {
    case 'facts': body = facts(m, b); break;
    case 'map': body = mapBlock(m, b, id); break;
    case 'flow': body = diagram(renderFlow(b.steps, { label: plain(b.caption) || 'Sequence diagram', peek: (k) => peekAttr({ type: 'component', key: k }) })); break;
    case 'components': body = levelGroups(b.items.map((k) => m.componentsByKey.get(k)), { render: (c) => componentCard(m, c), noun: 'components', wrap: cards }); break;
    case 'requirements': body = levelGroups(b.items.map((k) => m.reqByKey.get(k)), { render: (r) => requirementEntry(m, r), noun: 'requirements' }); break;
    case 'constraints': body = statementRows(m, 'constraint', b.items.map((k) => m.constraints.find((e) => e.key === k)).filter(Boolean)); break;
    case 'no-gos': body = statementRows(m, 'no-go', b.items.map((k) => m.noGos.find((e) => e.key === k)).filter(Boolean)); break;
    case 'order': body = orderBlock(m, b); break;
    case 'notes': body = notesBlock(m, b.notes, id); break;
    default: body = '';
  }
  const cap = b.caption ? `<p class="caption">${rich(m, b.caption)}</p>` : '';
  const marks = COMMENTED_BLOCKS.includes(b.type) && m.walkAt.has(id) ? `${walkMarkers(m.walkAt.get(id))} data-target-head="row"` : '';
  return `<div class="block block-${esc(b.type)}" id="${esc(id)}"${marks}>${body}${cap}</div>${placedNotes(m, b, id)}`;
}

// ---- Reference -----------------------------------------------------------

function reference(m) {
  const h = (id, title, count) => `<h3 id="${id}">${esc(title)} <small>${count}</small></h3>${marker(m, { type: 'section', key: id.replace('reference-', '') })}`;
  let out = '<section class="reference" id="reference"><h2>Reference</h2>';
  out += `<section class="part">${h('reference-components', 'Components', m.components.length)}`;
  out += levelGroups(m.components, { render: (c) => componentCard(m, c, { entry: true }), noun: 'components', wrap: cards }) + '</section>';

  out += `<section class="part">${h('reference-requirements', 'Requirements', m.requirements.length)}`;
  const groups = new Map();
  for (const r of m.requirements) {
    if (!groups.has(r.activity)) groups.set(r.activity, []);
    groups.get(r.activity).push(r);
  }
  for (const [activity, reqs] of groups) {
    out += `<section class="group"><h4 id="requirements-${esc(activity)}">${esc(activity)}</h4>${marker(m, { type: 'group', key: activity })}${levelGroups(reqs, { render: (r) => requirementEntry(m, r, { entry: true }), noun: 'requirements' })}</section>`;
  }
  out += '</section>';

  out += `<section class="part">${h('reference-connections', 'Connections', m.connections.length)}`;
  out += `<ul class="plain">${m.connections
    .map((c) => {
      const end = (k, raw) => (k ? compLink(m, k) : `<code>${esc(raw)}</code>`);
      return `<li id="connection-${esc(c.key)}" class="ent"${itemMarkers('connection', c.key)}><div class="ent-head" data-target-head="flex"><span class="ent-key"><code>${esc(c.key)}</code></span></div><p class="statement">${end(c.fromKey, c.from)} to ${end(c.toKey, c.to)}<br>uses ${toList(c.uses).map(esc).join('; ') || 'nothing listed'}${c.ownerKey ? `; contract owned by ${compLink(m, c.ownerKey)}` : ''}</p>${marker(m, { type: 'connection', key: c.key })}</li>`;
    })
    .join('')}</ul></section>`;

  const stmts = (kind, pool) => statementRows(m, kind, pool, { entry: true });
  out += `<section class="part">${h('reference-constraints', 'Constraints', m.constraints.length)}${stmts('constraint', m.constraints)}</section>`;
  out += `<section class="part">${h('reference-no-gos', 'No-gos', m.noGos.length)}${stmts('no-go', m.noGos)}</section>`;
  return out + '</section>';
}

// ---- Look at these first ------------------------------------------------------

const firstSentence = (s) => {
  const t = String(s).replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(\s|$)/.exec(t);
  const out = m ? m[1] : t;
  return out.length > 150 ? `${out.slice(0, 147).trimEnd()}...` : out;
};

export function highItems(m) {
  const rows = [];
  // One entry that covers several high items is one row, linked to the group.
  const items = [
    ...m.components.filter((x) => x.lvl === 'high').map((x) => ({ x, tag: 'component', link: compLink(m, x.key) })),
    ...m.requirements.filter((x) => x.lvl === 'high').map((x) => ({ x, tag: 'requirement', link: reqLink(m, x.key) })),
    ...m.constraints.filter((x) => x.lvl === 'high').map((x) => ({ x, tag: 'constraint', link: entryLink('constraint', x.key) })),
    ...m.noGos.filter((x) => x.lvl === 'high').map((x) => ({ x, tag: 'no-go', link: entryLink('no-go', x.key) })),
  ];
  const perEntry = new Map();
  for (const it of items) if (it.x.via) perEntry.set(it.x.via, [...(perEntry.get(it.x.via) ?? []), it]);
  const done = new Set();
  for (const it of items) {
    const group = it.x.via ? perEntry.get(it.x.via) : null;
    if (!group || group.length < 2) {
      rows.push({ tag: it.tag, link: it.link, why: it.x.why, item: it.x });
      continue;
    }
    if (done.has(it.x.via)) continue;
    done.add(it.x.via);
    const tags = new Set(group.map((g) => g.tag));
    const noun = tags.size === 1 ? it.tag : 'item';
    const label = it.x.via.ref.split(/[.:]/).pop();
    rows.push({ tag: tags.size === 1 ? it.tag : 'items', link: `<a class="ref" href="${esc(anchorHref(it.x.via.anchor))}"><code>${esc(label)}</code></a> <span class="first-count">${plural(group.length, noun)}</span>`, why: it.x.why, group: true });
  }
  // Flagged lines sit under their component's row; a component that isn't
  // high gets a row only to hold them (`holder`, not counted).
  for (const c of m.components) {
    if (!hasFlags(c)) continue;
    let row = rows.find((r) => r.item === c);
    if (!row) rows.push((row = { tag: 'component', link: compLink(m, c.key), holder: true }));
    row.lines = c.flaggedLines;
  }
  for (const n of m.notes) {
    if (n.lvl !== 'high') continue;
    const href = m.noteHome.has(n.id) ? `#${n.id}` : '#top';
    rows.push({ tag: (KIND_LABEL[n.kind] ?? n.kind).toLowerCase(), note: true, link: `<a class="ref" href="${esc(href)}" data-peek="${esc(peekId('note', n.id))}">${esc(firstSentence(plain(n.text)))}</a>` });
  }
  return rows;
}

// Every high row, with no cap: the attention check keeps their number down.
function strip(m) {
  const rows = highItems(m);
  if (!rows.length) return '';
  const why = (r) => (r.why ? ` <span class="first-why">${rich(m, r.why)}</span>` : '');
  const line = (f) => `<li><span class="tag">${esc(FIELD_LABEL[f.field].toLowerCase())}</span> <span class="line-text">${esc(f.line)}</span>${why(f)}</li>`;
  const li = (r) => `<li><span class="tag${r.note ? ' tag-note' : ''}">${esc(r.tag)}</span> ${r.link}${why(r)}${r.lines ? `<ul class="first-lines">${r.lines.map(line).join('')}</ul>` : ''}</li>`;
  const count = rows.reduce((n, r) => n + (r.holder ? 0 : 1) + (r.lines?.length ?? 0), 0);
  return `<section class="first" aria-label="Look at these first"><p class="first-title">Look at these first <span class="count">${count}</span></p><ul>${rows.map(li).join('')}</ul></section>`;
}

// ---- Checks --------------------------------------------------------------

export function foldedCounts(m) {
  const n = (items) => items.filter((x) => x.lvl === 'low' && !hasFlags(x)).length;
  return [
    ['component', n(m.components)],
    ['requirement', n(m.requirements)],
    ['constraint', n(m.constraints)],
    ['no-go', n(m.noGos)],
    ['note', n(m.notes)],
  ].filter(([, c]) => c);
}

const foldedTotal = (m) => foldedCounts(m).reduce((n, [, c]) => n + c, 0);

function checks(m) {
  const p = m.problems;
  const group = (title, items) => (items.length ? `<h3>${esc(title)}</h3><ul>${items.map((i) => `<li>${i}</li>`).join('')}</ul>` : '');
  const link = (u) => (u.type === 'component' ? compLink(m, u.key) : u.type === 'requirement' ? reqLink(m, u.key) : entryLink(u.type, u.key));
  const body = [
    group('Never shown in the story', p.unshown.map((u) => `${esc(u.label)} ${link(u)}`)),
    group('Unresolved references', p.unresolved.map((u) => `<code>${esc(u.ref)}</code> in ${esc(u.where)}: ${esc(u.reason)}`)),
    group('Arrows that point upward', p.upward.map((u) => esc(u.text))),
    group('Notes shown nowhere in the story', p.uncollected.map((u) => `${noteCard(m, u.note)}`)),
    group('Attention', p.attention.map(esc)),
    group('Other problems', p.other.map(esc)),
  ].join('');
  const folded = foldedCounts(m);
  const foldedLine = folded.length
    ? `<p class="folded-line" id="folded">Folded as routine: ${folded.map(([k, c]) => plural(c, k)).join(', ')}.</p>`
    : '';
  return `<section class="checks" id="checks"><h2>Check results</h2>${body || '<p>No problems.</p>'}${foldedLine}</section>`;
}

// ---- Page ----------------------------------------------------------------

function countLine(m) {
  const c = countsOf(m);
  const high = [...m.components, ...m.requirements, ...m.constraints, ...m.noGos, ...m.notes].filter((x) => x.lvl === 'high').length;
  return [
    plural(m.components.length, 'component'),
    `${plural(m.requirements.length, 'requirement')}, ${plural(c.cases, 'case')}`,
    plural(m.notes.length, 'note'),
    ...(high ? [`${high} high`] : []),
  ].join(' · ');
}

// The phone menu: a button pinned at the top left and a modal panel the page script fills with the contents nav (see page-script.js). Without the script neither shows.
const MENU_BUTTON = '<button type="button" class="menu-btn" aria-label="Menu" aria-haspopup="dialog" aria-expanded="false"><svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true" focusable="false"><path d="M3 6h16M3 11h16M3 16h16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>';
const MENU_DIALOG = '<dialog class="menu-dialog" aria-label="Menu"><div class="menu-head"><span class="menu-title">Menu</span><button type="button" class="menu-close" aria-label="Close menu">×</button><p class="menu-effect" aria-live="polite"></p></div><div class="menu-body"></div></dialog>';

const VIEW = `<div class="view-ctl" role="radiogroup" aria-label="Detail" hidden><button type="button" role="radio" aria-checked="false" data-view="high">High only</button><button type="button" role="radio" aria-checked="true" data-view="default">Default</button><button type="button" role="radio" aria-checked="false" data-view="all">Everything</button></div>`;

// Leaves the model as it found it, so one model can be rendered any number
// of times. `bodyEnd` is markup put just before </body> (the review server's
// client script); the static export passes nothing.
export function renderPage(model, { bodyEnd = '' } = {}) {
  model.served = Boolean(bodyEnd); // the review server's page has previews and scripts; the export doesn't
  // per-render counters live on a throwaway layer over the model
  const m = Object.create(model);
  m.markerSeq = 0;
  m.walkAt = walkAt(model);

  const sections = m.sections
    .map((s, i) => {
      const n = i + 1;
      return `<section class="story" id="section-${n}"${walkMarkers(m.walkAt.get(`section-${n}`))}><h2 data-target-head><span class="num">${n}.</span> ${esc(s.title)}</h2>${s.text ? `<div class="text prose">${richParagraphs(m, s.text)}</div>` : ''}${s.blocks.map((b, bi) => block(m, b, `s${n}-b${bi + 1}`)).join('')}</section>`;
    })
    .join('\n');

  const toc = `<nav class="toc-nav" aria-label="Contents">${VIEW}<details class="toc" open><summary>Contents</summary><ol>
${m.sections.map((s, i) => `<li><a href="#section-${i + 1}"><span class="num">${i + 1}.</span>${esc(s.title)}</a></li>`).join('\n')}
</ol><p class="group">Reference</p><ul>
<li><a href="#reference-components">Components</a></li><li><a href="#reference-requirements">Requirements</a></li><li><a href="#reference-connections">Connections</a></li><li><a href="#reference-constraints">Constraints</a></li><li><a href="#reference-no-gos">No-gos</a></li>
</ul><p class="group">Checks</p><ul><li><a href="#checks">Check results</a></li></ul></details></nav>`;

  const status = m.isDraft ? '<span class="status draft">Draft</span>' : '<span class="status">Approved</span>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review: ${esc(m.name)}</title>
<style>${CSS}</style>
</head>
<body>
<div class="page" id="top">
${MENU_BUTTON}
<header class="top">
<h1><code>${esc(m.name)}</code> ${status}</h1>
${m.presentationDraft ? '<p class="counts presentation-draft"><strong>Presentation draft</strong> (presentation.draft.yaml)</p>' : ''}
<div class="summary"${walkMarkers('summary')} data-target-head>${richParagraphs(m, m.summary)}</div>
${strip(m)}
<p class="counts" data-progress-after>${esc(countLine(m))}${foldedTotal(m) ? ` · <a href="#folded">${plural(foldedTotal(m), 'routine item')} folded</a>` : ''}</p>
${marker(m, { type: 'spec' }, { about: 'on the whole plan' })}
</header>
<div class="layout">
${toc}
<main>
${sections}
${reference(m)}
${checks(m)}
</main>
</div>
</div>
${MENU_DIALOG}
<div hidden>
${peekTemplates(m)}
</div>
<script>${SCRIPT}</script>${bodyEnd}
</body>
</html>
`;
}
