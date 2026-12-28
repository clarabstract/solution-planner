// The review page as a ReviewDoc (review-viewer's review-doc.mjs): the plan
// drawn by the viewer's generic renderer, for the planner's adapter
// (review-adapter.mjs).
//
// Every item is written out once with its own id: components, requirements, connections, constraints and
// no-gos in the reference, a note where it first appears in the story
// (model.noteHome), or in the check results when the story never shows it.
// Everywhere else it is an occurrence ({ ref }) that the viewer draws as a
// copy with the same markers and no id.

import { renderDoc } from 'review-viewer/review-doc.mjs';
import { tradeoffFields } from 'review-viewer/tradeoff.mjs';
import { countCases } from './load.mjs';
import { layoutMap } from './diagrams.mjs';
import { anchorHref, noteLabel } from './links.mjs';
import { countLine, foldedCounts, hasFlags } from './plan-counts.mjs';
import { anchorKey, resolveRef } from './resolve.mjs';
import { targetsOf } from './review-targets.mjs';
import { PROSE_TOKENS, noteRefKey, noteRest, noteTitle, plain, plural, text, toList } from './util.mjs';

// ---- Ids and text -------------------------------------------------------------

export const KIND_LABEL = { choice: 'Choice', inferred: 'Inferred', provisional: 'Provisional', unresolved: 'Unresolved', 'left-out': 'Left out' };
// A component's kind as a tag: an app people install says so, and has its own icon.
export const kindTag = (c) => (text(c.kind) === 'ui' && text(c.platform) === 'mobile' ? { icon: 'mobile', text: 'mobile app' } : { icon: text(c.kind), text: text(c.kind) });
export const FIELD_LABEL = { owns: 'Owns', 'does-not': 'Does not' };

// An item's id in the document, which {references} in its prose name. A
// component is named by its key, as maps and flows show it; everything else
// by its type and key, so a requirement may share a component's key.
const ITEM_KINDS = new Set(['component', 'requirement', 'connection', 'constraint', 'no-go']);
const itemId = (type, key) => (type === 'component' ? key : `${type}:${key}`);
const noteId = (n) => `note:${n.id}`;
const anchorId = (a) => (a && ITEM_KINDS.has(a.type) && a.key !== undefined ? itemId(a.type, a.key) : null);

// Text to show as it is: braces in it must not read as a
// {reference}, so each gets a zero-width no-break space after it (the
// document's prose has no escape). Backticks still read as code.
const lit = (v) => String(v ?? '').replace(/\{/g, '{﻿');

// The planner's prose (`code` and {references} as resolveRef reads them) as
// the document's: each reference to an item becomes {its id}, one to a note
// {note:<id>}; one to something that is not an item (a section, a group, a
// field) is shown as code, and one that doesn't resolve as it was written.
export function docText(m, value) {
  const s = String(value ?? '');
  let out = '';
  let last = 0;
  for (const t of s.matchAll(PROSE_TOKENS)) {
    out += lit(s.slice(last, t.index));
    last = t.index + t[0].length;
    if (t[1] !== undefined) {
      out += t[0];
      continue;
    }
    const ref = t[2].trim();
    const key = noteRefKey(ref);
    if (key !== null) {
      const n = key && m.notes.find((x) => x.key === key);
      out += n ? `{${noteId(n)}}` : lit(t[0]);
      continue;
    }
    const r = resolveRef(ref, m.index);
    if (!r.ok) {
      out += lit(t[0]);
      continue;
    }
    const id = anchorId(r.anchor);
    out += id ? `{${id}}` : `\`${ref.split(/[.:]/).pop()}\``;
  }
  return out + lit(s.slice(last));
}

// A note is named by what it says (as the classic page's links name it).

const levelMark = (x) => (x.lvl === 'high' ? 'Look' : undefined);
const whyOf = (m, x) => (x.lvl === 'high' && x.why ? docText(m, x.why) : undefined);

// ---- The context ---------------------------------------------------------------

// What every builder needs: the model, its targets by item, and the
// walkthrough's address of each part by element id.
function contextOf(model, served) {
  const t = targetsOf(model);
  return {
    m: model,
    served,
    onOf: new Map(t.items.map((i) => [`${i.type}:${i.key}`, i])),
    noteTargets: new Map(t.notes.map((n) => [n.dom, n])),
    walk: new Map(t.walkthrough.map((w) => [w.dom ?? 'summary', w])),
  };
}

const target = (cx, type, key) => {
  const t = cx.onOf.get(`${type}:${key}`);
  return t ? { target: { on: t.on }, accepts: t.accepts } : {};
};

// ---- Notes ----------------------------------------------------------------------

// What a note is on, as a field value.
function onValue(cx, n) {
  if (n.on) {
    const id = anchorId(n.on.anchor);
    if (n.onRef === 'solution-spec') return 'the whole plan';
    return id ? `{${id}}` : `\`${n.onRef.split(/[.:]/).pop()}\``;
  }
  return n.onRef ? `\`${n.onRef}\` (unresolved)` : 'the whole plan';
}

// The note written out, with its classic id.
function noteItem(cx, n) {
  const { m } = cx;
  const t = cx.noteTargets.get(n.id);
  const a = n.on?.anchor;
  const about = a && ITEM_KINDS.has(a.type) && a.key !== undefined ? cx.onOf.get(`${a.type}:${a.key}`)?.on : undefined;
  return {
    id: noteId(n),
    kind: 'note',
    dom: n.id,
    title: noteLabel(n),
    tags: [{ icon: 'note', text: KIND_LABEL[n.kind] ?? n.kind, ...(n.kind === 'unresolved' ? { tone: 'warn' } : {}) }],
    level: n.lvl ?? 'normal',
    levelMark: levelMark(n),
    ...(about ? { about } : {}),
    ...(t ? { target: { note: n.key }, accepts: t.accepts } : {}),
    // one with no title of its own has its first sentence there, so it isn't said twice
    body: docText(m, noteRest(n)),
    // what it trades comes first: that is what the reviewer decides on
    fields: [
      ...tradeoffFields(n.tradeoff, (s) => docText(m, s)),
      ...(n.decidedIn ? [{ label: 'Decided in', value: docText(m, n.decidedIn) }] : []),
      { label: 'On', value: onValue(cx, n) },
    ],
  };
}

// A note where it belongs: written out at its home, an occurrence elsewhere.
const noteEntry = (cx, n, here) => (cx.m.noteHome.get(n.id) === here ? noteItem(cx, n) : { ref: noteId(n) });

// The notes on something, folded under "N notes" (the classic marker).
// `except`: those written out in full close by, which it would only repeat.
function markerBlock(cx, anchor, { about = '', lead = false, except = [] } = {}) {
  const notes = (cx.m.notesByAnchor.get(anchorKey(anchor)) ?? []).filter((n) => !except.includes(n));
  if (!notes.length) return null;
  return { block: 'items', items: notes.map((n) => ({ ref: noteId(n) })), folded: `${plural(notes.length, 'note')}${about ? ` ${about}` : ''}`, ...(lead ? { lead: true } : {}) };
}

const notesGroup = (cx, notes, here, extra = {}) => ({ block: 'items', group: 'level', noun: 'notes', items: notes.map((n) => noteEntry(cx, n, here)), ...extra });

// ---- Items ----------------------------------------------------------------------

// What the compact card says: how much there is behind it.
function counts(c) {
  const n = (v) => toList(v).length;
  const parts = [];
  const one = (k, a, b) => (k === 1 ? a : b);
  if (c.action === 'external') parts.push([n(c['relied-on-for']), (k) => one(k, 'thing relied on', 'things relied on')]);
  else parts.push([n(c.owns), (k) => one(k, 'owned behaviour', 'owned behaviours')], [n(c['does-not']), (k) => one(k, 'exclusion', 'exclusions')]);
  if (c.action === 'modify') parts.push([n(c.changes), (k) => one(k, 'change', 'changes')]);
  parts.push([c.requirementKeys.length, (k) => one(k, 'requirement', 'requirements')]);
  return parts.filter(([k]) => k).map(([k, l]) => `${k} ${l(k)}`).join(' · ');
}

// Owns or does-not: each line marked to check or routine where the presentation rates it.
function lineValues(m, c, name) {
  return toList(c[name]).map((x) => {
    const line = text(x);
    const f = c.flaggedLines.find((l) => l.field === name && l.line === line);
    if (f) return { text: lit(line), mark: 'check', ...(f.why ? { why: docText(m, f.why) } : {}) };
    const l = c.lowLines.find((y) => y.field === name && y.line === line);
    if (l) return { text: lit(line), mark: 'routine', ...(l.why ? { why: plain(l.why) } : {}) };
    return lit(line);
  });
}

const listValue = (v) => toList(v).map((x) => lit(x));
const paras = (v) => lit(v);

function componentItem(cx, c) {
  const { m } = cx;
  const action = text(c.action);
  const fields = [];
  if (c.owns !== undefined || c['does-not'] !== undefined) {
    fields.push({ label: FIELD_LABEL.owns, value: lineValues(m, c, 'owns'), empty: 'none', col: true });
    fields.push({ label: FIELD_LABEL['does-not'], value: lineValues(m, c, 'does-not'), empty: 'none', col: true });
  }
  if (c['runs-on']) fields.push({ label: 'Runs on', value: lit(c['runs-on']) });
  if (c['why-separate']) fields.push({ label: 'Why separate', value: paras(c['why-separate']), heading: true });
  if (action === 'external') {
    fields.push({ label: 'Relied on for', value: listValue(c['relied-on-for']), empty: 'none', col: true });
    fields.push({ label: 'Replace with', value: paras(c['replace-with']), col: true });
  }
  if (action === 'modify') {
    fields.push({ label: 'Changes', value: listValue(c.changes), empty: 'none', col: true });
    fields.push({ label: 'Affects', value: listValue(c.affects), empty: 'none', col: true });
    fields.push({ label: 'Breaking', value: c.breaking === true ? 'Yes' : c.breaking === false ? 'No' : lit(c.breaking ?? 'not stated') });
    if (c['purpose-change']) fields.push({ label: 'Purpose change', value: paras(c['purpose-change']) });
  }
  if (c.location) {
    const loc = String(c.location);
    fields.push({ label: 'Location', value: /^https?:\/\//.test(loc) ? { href: loc } : `\`${loc}\`` });
  }
  const blocks = [];
  const marker = markerBlock(cx, { type: 'component', key: c.key }, { lead: true });
  if (marker) blocks.push(marker);
  const reqs = c.requirementKeys.filter((k) => m.reqByKey.has(k));
  if (reqs.length) blocks.push({ block: 'items', label: 'Requirements', group: 'level', noun: 'requirements', items: reqs.map((k) => ({ ref: itemId('requirement', k) })) });
  const links = linksBlock(cx, c);
  if (links) blocks.push(links);
  const flagged = c.flaggedLines.length;
  // the preview: the purpose, then what it owns and doesn't (what it is relied on for, when external)
  const peekFields = action === 'external'
    ? [{ label: 'Relied on for', value: listValue(c['relied-on-for']), empty: 'none', col: true }]
    : [{ label: FIELD_LABEL.owns, value: lineValues(m, c, 'owns'), empty: 'none', col: true }, { label: FIELD_LABEL['does-not'], value: lineValues(m, c, 'does-not'), empty: 'none', col: true }];
  return {
    id: itemId('component', c.key),
    kind: 'component',
    dom: anchorHref({ type: 'component', key: c.key }).slice(1),
    title: c.key,
    code: true,
    // the kind as its icon and word; what is done with it only where it isn't a plain build (external: its own icon)
    tags: [
      kindTag(c),
      ...(action === 'external' ? [{ icon: 'external', title: 'external' }] : action && action !== 'build' ? [{ text: action }] : []),
    ],
    edge: action,
    level: c.lvl,
    levelMark: levelMark(c),
    why: whyOf(m, c),
    ...target(cx, 'component', c.key),
    brief: { text: lit(c.purpose), counts: counts(c), ...(flagged ? { flag: `${plural(flagged, 'line')} to check` } : {}) },
    fields,
    blocks,
    peek: { text: lit(c.purpose), fields: peekFields },
  };
}

// Calls and Called by, each with the connection it goes through.
function linksBlock(cx, c) {
  const { m } = cx;
  const calls = m.connections.filter((x) => x.fromKey === c.key && x.toKey);
  const calledBy = m.connections.filter((x) => x.toKey === c.key && x.fromKey);
  if (!calls.length && !calledBy.length) return null;
  const row = (x, other) => `{${itemId('component', other)}} uses ${toList(x.uses).map(lit).join('; ') || 'nothing listed'} {${itemId('connection', x.key)}}`;
  return {
    block: 'fields',
    cols: true,
    fields: [
      { label: 'Calls', value: calls.length ? calls.map((x) => row(x, x.toKey)) : 'nothing' },
      { label: 'Called by', value: calledBy.length ? calledBy.map((x) => row(x, x.fromKey)) : 'nothing' },
    ],
  };
}

function requirementItem(cx, r) {
  const { m } = cx;
  const owners = m.reqOwners.get(r.key) ?? [];
  const n = r.error ? 0 : countCases(r.items);
  const casesText = r.error ? 'cases unavailable' : r.awaitsCases ? 'no test cases yet' : plural(n, 'test case');
  const ownedText = owners.length === 0 ? 'owned by no component' : owners.length === 1 ? 'owned by 1 component' : `shared by ${owners.length} components`;
  const marker = markerBlock(cx, { type: 'requirement', key: r.key });
  return {
    id: itemId('requirement', r.key),
    kind: 'requirement',
    dom: anchorHref({ type: 'requirement', key: r.key }).slice(1),
    title: r.key,
    code: true,
    tags: [{ icon: 'requirement', title: 'requirement' }, ...(r.draft ? [{ text: 'draft file' }] : [])],
    level: r.lvl,
    levelMark: levelMark(r),
    why: whyOf(m, r),
    ...target(cx, 'requirement', r.key),
    body: lit(r.statement),
    ...(marker ? { blocks: [marker] } : {}),
    peek: { body: lit(r.statement), lines: [`Owners: ${owners.map((k) => `{${itemId('component', k)}}`).join(', ') || 'none'}`, casesText] },
    cases: {
      count: n,
      summary: `${casesText} · ${ownedText}`,
      // only a high requirement's cases are reviewed up front; the rest say, quietly, that they weren't
      unreviewed: r.lvl !== 'high' && !r.error && n > 0,
      text: `Owners: ${owners.map((k) => `{${itemId('component', k)}}`).join(', ') || 'none'}`,
      body: r.error ? { items: [], error: r.error } : { tags: r.tags ?? [], background: r.background ?? undefined, items: r.items ?? [] },
    },
  };
}

function statementItem(cx, kind, e) {
  const marker = markerBlock(cx, { type: kind, key: e.key });
  return {
    id: itemId(kind, e.key),
    kind,
    dom: anchorHref({ type: kind, key: e.key }).slice(1),
    title: e.key,
    code: true,
    tags: [{ icon: kind, title: kind }],
    level: e.lvl,
    levelMark: levelMark(e),
    why: whyOf(cx.m, e),
    ...target(cx, kind, e.key),
    body: lit(e.statement),
    ...(marker ? { blocks: [marker] } : {}),
    peek: { tags: [{ text: kind }], body: lit(e.statement) },
  };
}

function connectionItem(cx, c) {
  const end = (k, raw) => (k ? `{${itemId('component', k)}}` : `\`${raw}\``);
  const marker = markerBlock(cx, { type: 'connection', key: c.key });
  return {
    id: itemId('connection', c.key),
    kind: 'connection',
    dom: anchorHref({ type: 'connection', key: c.key }).slice(1),
    title: c.key,
    code: true,
    level: c.lvl,
    levelMark: levelMark(c),
    why: whyOf(cx.m, c),
    ...target(cx, 'connection', c.key),
    peek: { body: `${end(c.fromKey, c.from)} calls ${end(c.toKey, c.to)}`, lines: [`Uses ${toList(c.uses).map(lit).join('; ') || 'nothing listed'}`] },
    body: `${end(c.fromKey, c.from)} to ${end(c.toKey, c.to)}\n\nuses ${toList(c.uses).map(lit).join('; ') || 'nothing listed'}${c.ownerKey ? `; contract owned by {${itemId('component', c.ownerKey)}}` : ''}`,
    ...(marker ? { blocks: [marker] } : {}),
  };
}

// ---- Story blocks -------------------------------------------------------------

// The map's key: what each encoding means on a plan's map.
const mapLegend = (states) => ({
  arrows: states ? 'can change to' : 'calls: from the caller to what it calls',
  both: 'can change either way',
  frames: 'group: an arrow to or from the frame goes to or from every box in it',
  build: 'build',
  modify: 'modify',
  reuse: 'reuse',
  external: 'external',
  outside: 'outside the plan',
  states: 'a state',
  high: 'rated Look',
  low: 'rated Skip',
  notes: 'has notes',
  dim: 'not in focus',
});

// Every connection on one map, laid out by the viewer: pointing at an arrow
// shows its connection. Components nothing connects are named under it.
function connectionsMap(cx) {
  const { m } = cx;
  if (!m.drawable.length) return [];
  const joined = new Set(m.drawable.flatMap((c) => [c.fromKey, c.toKey]));
  const [on, off] = [m.components.filter((c) => joined.has(c.key)), m.components.filter((c) => !joined.has(c.key))];
  return [{
    block: 'diagram',
    dom: 'connections-map',
    diagram: {
      kind: 'graph',
      boxes: on.map((c) => ({ id: c.key, shape: text(c.action), kind: kindTag(c).text, title: c.purpose, level: c.lvl ?? 'normal' })),
      conns: m.drawable.map((c) => ({ key: c.key, ref: itemId('connection', c.key), from: c.fromKey, to: c.toKey })),
      peek: true,
      label: 'All connections',
      legend: mapLegend(false),
      caption: `Point at an arrow to see what the connection is for, or at a component to pick out its own arrows.${off.length ? ` Not connected to anything: ${off.map((c) => `{${itemId('component', c.key)}}`).join(', ')}.` : ''}`,
    },
  }];
}

// The map, then (as the classic export does) its components' notes, one
// fold per component, each with the id the note badge previews.
function mapBlocks(cx, b, id, own) {
  const { m } = cx;
  const notesOf = (k) => m.notesByAnchor.get(`component:${k}`) ?? [];
  const href = (k) => {
    if (!cx.served) return `#${id}-notes-${k}`;
    const n = notesOf(k).find((x) => m.noteHome.has(x.id));
    return n ? `#${n.id}` : '#top';
  };
  const layers = b.layers.map((row) =>
    row.map((c) => {
      if (c.empty) return null;
      if (c.outside) return { id: c.id, name: c.name };
      const comp = m.componentsByKey.get(c.key);
      const n = notesOf(c.key).length;
      return { id: c.key, shape: text(comp?.action), kind: comp && kindTag(comp).text, title: comp?.purpose, level: comp?.lvl ?? 'normal', ...(n ? { notes: { count: n, href: href(c.key) } } : {}) };
    }),
  );
  const out = [{
    block: 'diagram',
    ...own,
    ...(b.caption ? { caption: docText(m, b.caption) } : {}),
    diagram: {
      kind: b.states ? 'states' : 'map',
      layout: b.layout ?? layoutMap(m, b),
      layers,
      highlight: b.highlight ?? [],
      peek: true,
      label: plain(b.caption) || 'Component map',
      legend: mapLegend(b.states),
    },
  }];
  const onMap = [...new Set(b.layers.flat().map((c) => c.key).filter(Boolean))];
  for (const k of onMap) {
    const ns = notesOf(k);
    if (ns.length) out.push({ block: 'items', dom: `${id}-notes-${k}`, folded: `${plural(ns.length, 'note')} on ${k}`, items: ns.map((n) => ({ ref: noteId(n) })) });
  }
  return out;
}

const FACT_LABELS = { problem: 'Problem', budget: 'Budget', stakes: 'Stakes' };
// A fact is plain text, or a list or a mapping of it.
const factValue = (v) => (Array.isArray(v) ? v.map(factValue) : v !== null && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, factValue(x)])) : lit(v));

// `collected`: the notes that the notes blocks of the same section write out.
function storyBlocks(cx, b, id, collected) {
  const { m } = cx;
  const w = cx.walk.get(id);
  // diagrams and build orders take a comment of their own; other blocks are commented on with their section
  const own = { dom: id, ...(w && ['map', 'flow', 'decision', 'order'].includes(b.type) ? { target: w.at, title: w.name } : {}) };
  const caption = b.caption && b.type !== 'map' ? { caption: docText(m, b.caption) } : {};
  const ofLevel = (noun, items) => ({ block: 'items', ...own, ...caption, group: 'level', noun, items });
  let out;
  switch (b.type) {
    case 'facts': {
      const fields = b.fields.filter((f) => m.spec[f] !== undefined);
      out = [{ block: 'fields', ...own, ...caption, fields: fields.map((f) => ({ label: FACT_LABELS[f], value: factValue(m.spec[f]) })) }];
      for (const f of fields) {
        const marker = markerBlock(cx, { type: 'field', key: f }, { about: `on ${FACT_LABELS[f]}`, except: collected });
        if (marker) out.push(marker);
      }
      break;
    }
    case 'map': out = mapBlocks(cx, b, id, own); break;
    case 'flow': {
      const party = (p) => (p.component ? { ref: itemId('component', p.component) } : { name: p.name });
      out = [{ block: 'diagram', ...own, ...caption, diagram: { kind: 'flow', steps: b.steps.map((s) => ({ from: party(s.from), to: party(s.to), label: s.label })), peek: true, label: plain(b.caption) || 'Sequence diagram' } }];
      break;
    }
    case 'decision':
      out = [{ block: 'diagram', ...own, ...caption, diagram: { kind: 'decision', questions: b.questions, outcomes: b.outcomes, label: plain(b.caption) || 'Decision chart' } }];
      break;
    case 'components': out = [ofLevel('components', b.items.map((k) => ({ ref: itemId('component', k), compact: true })))]; break;
    case 'requirements': out = [ofLevel('requirements', b.items.filter((k) => m.reqByKey.has(k)).map((k) => ({ ref: itemId('requirement', k) })))]; break;
    case 'constraints': out = [{ ...ofLevel('constraints', b.items.filter((k) => m.constraints.some((e) => e.key === k)).map((k) => ({ ref: itemId('constraint', k) }))), ruled: true }]; break;
    case 'no-gos': out = [ofLevel('no-gos', b.items.filter((k) => m.noGos.some((e) => e.key === k)).map((k) => ({ ref: itemId('no-go', k) })))]; break;
    case 'order':
      out = [{ block: 'steps', ...own, ...caption, steps: b.steps.map((s) => ({ title: s.title, ...(s.text ? { text: docText(m, s.text) } : {}), line: s.components.map((k) => `{${itemId('component', k)}}`).join(' ') })) }];
      break;
    case 'notes': out = [{ ...notesGroup(cx, b.notes, id), ...own, ...caption, empty: 'Nothing needs your decision' }]; break;
    default: out = [{ block: 'prose', ...own, text: '' }];
  }
  // the notes placed after the block that first shows their item in full
  if (b.placed?.length) out.push(notesGroup(cx, b.placed, `${id}-notes`, { dom: `${id}-notes` }));
  return out;
}

// ---- Look at these first ------------------------------------------------------

// Every high item and note, and each component's flagged lines under its
// row (a row only to hold them for a component that isn't high, not counted).
function strip(cx) {
  const { m } = cx;
  const rows = [];
  // a row on something the review takes decisions on names its target, so the page says where it stands
  const on = (type, key) => {
    const t = cx.onOf.get(`${type}:${key}`);
    return t ? `on:${t.on}` : undefined;
  };
  const add = (tag, list, type) => {
    for (const x of list.filter((y) => y.lvl === 'high')) rows.push({ x, tag, text: `{${itemId(type, x.key)}}`, why: x.why, target: on(type, x.key) });
  };
  add('component', m.components, 'component');
  add('requirement', m.requirements, 'requirement');
  add('connection', m.connections, 'connection');
  add('constraint', m.constraints, 'constraint');
  add('no-go', m.noGos, 'no-go');
  for (const c of m.components) {
    if (!hasFlags(c)) continue;
    let row = rows.find((r) => r.x === c);
    if (!row) rows.push((row = { x: c, tag: 'component', text: `{${itemId('component', c.key)}}`, holder: true }));
    row.lines = c.flaggedLines;
  }
  for (const n of m.notes) {
    if (n.lvl !== 'high') continue;
    rows.push({ tag: (KIND_LABEL[n.kind] ?? n.kind).toLowerCase(), icon: 'note', text: `{${noteId(n)}} ${lit(noteTitle(n))}`, ...(cx.noteTargets.has(n.id) ? { target: `note:${n.key}` } : {}) });
  }
  if (!rows.length) return null;
  const count = rows.reduce((k, r) => k + (r.holder ? 0 : 1) + (r.lines?.length ?? 0), 0);
  return {
    block: 'list',
    callout: true,
    title: 'Look at these first',
    count,
    rows: rows.map((r) => ({
      tag: r.tag,
      icon: r.icon ?? (r.tag === 'component' ? r.x && kindTag(r.x).icon : r.tag),
      ...(r.tone ? { tone: r.tone } : {}),
      ...(r.target ? { target: r.target } : {}),
      text: r.text,
      ...(r.why ? { why: docText(m, r.why) } : {}),
      ...(r.lines ? { lines: r.lines.map((f) => ({ tag: FIELD_LABEL[f.field].toLowerCase(), text: lit(f.line), ...(f.why ? { why: docText(m, f.why) } : {}) })) } : {}),
    })),
  };
}

// ---- Reference and checks ------------------------------------------------------

function referenceSections(cx) {
  const { m } = cx;
  const part = (key, title, count, blocks) => {
    const marker = markerBlock(cx, { type: 'section', key });
    return { key: `reference-${key}`, dom: `reference-${key}`, target: null, group: 'Reference', title, count, blocks: [...(marker ? [marker] : []), ...blocks] };
  };
  const levelled = (noun, items) => ({ block: 'items', group: 'level', noun, items });
  const groups = new Map();
  for (const r of m.requirements) {
    if (!groups.has(r.activity)) groups.set(r.activity, []);
    groups.get(r.activity).push(r);
  }
  const reqBlocks = [];
  for (const [activity, reqs] of groups) {
    reqBlocks.push({ ...levelled('requirements', reqs.map((r) => requirementItem(cx, r))), dom: `requirements-${activity}`, heading: String(activity) });
    const marker = markerBlock(cx, { type: 'group', key: activity });
    if (marker) reqBlocks.push(marker);
  }
  return [
    part('components', 'Components', m.components.length, [levelled('components', m.components.map((c) => componentItem(cx, c)))]),
    part('requirements', 'Requirements', m.requirements.length, reqBlocks),
    part('connections', 'Connections', m.connections.length, [...connectionsMap(cx), levelled('connections', m.connections.map((c) => connectionItem(cx, c)))]),
    part('constraints', 'Constraints', m.constraints.length, [{ ...levelled('constraints', m.constraints.map((e) => statementItem(cx, 'constraint', e))), ruled: true }]),
    part('no-gos', 'No-gos', m.noGos.length, [levelled('no-gos', m.noGos.map((e) => statementItem(cx, 'no-go', e)))]),
  ];
}

function checksSection(cx) {
  const { m } = cx;
  const p = m.problems;
  const blocks = [];
  const group = (title, rows) => rows.length && blocks.push({ block: 'list', title, rows: rows.map((t) => ({ text: t })) });
  const link = (u) => `{${itemId(u.type, u.key)}}`;
  group('Systems someone else runs', p.outside.map(lit));
  group('Never shown in the story', p.unshown.map((u) => `${lit(u.label)} ${link(u)}`));
  group('Unresolved references', p.unresolved.map((u) => `\`${u.ref}\` in ${lit(u.where)}: ${lit(u.reason)}`));
  group('Arrows that point upward', p.upward.map((u) => lit(u.text)));
  if (p.uncollected.length) {
    // the notes the story never shows are written out here, the only place they appear in full
    blocks.push({ block: 'list', title: 'Notes shown nowhere in the story', rows: [] });
    blocks.push({ block: 'items', items: p.uncollected.map((u) => noteItem(cx, u.note)) });
  }
  group('Attention', p.attention.map(lit));
  group('Other problems', p.other.map(lit));
  if (!blocks.length) blocks.push({ block: 'prose', text: 'No problems.' });
  // not a problem: answers nobody but the person can overrule, so they're shown
  const runBy = (as) => as.split(', ').map((a) => (a.includes('.') ? `{${a}}` : lit(a))).join(' and ');
  group('Who runs what each service needs', [...new Set(m.reliesOn.map((r) => r.component))].map((k) =>
    `{${itemId('component', k)}}: ${m.reliesOn.filter((r) => r.component === k).map((r) => `${lit(r.role)} ${runBy(r.as)}`).join('; ')}`));
  const folded = foldedCounts(m);
  if (folded.length) blocks.push({ block: 'prose', dom: 'folded', text: `Folded because they’re rated Skip: ${folded.map(([k, c]) => plural(c, k)).join(', ')}.` });
  return { key: 'checks', dom: 'checks', target: null, group: 'Checks', title: 'Check results', blocks };
}

// On each item a finding made the planner change, which one: under its head,
// where the reader sees it whether or not the rest is folded.
function withCauses(sections, causes) {
  const inBlock = (b) => (b.block !== 'items' ? b : { ...b, items: b.items.map((item) => {
    const cause = item.target?.on != null && causes?.get(item.target.on);
    const blocks = item.blocks?.map(inBlock);
    if (!cause) return blocks ? { ...item, blocks } : item;
    return { ...item, blocks: [{ block: 'prose', lead: true, text: `Changed because of the finding ${lit(`\`${cause.finding}\``)} in ${lit(`\`${cause.package}\``)}.` }, ...(blocks ?? [])] };
  }) });
  return causes?.size ? sections.map((s) => ({ ...s, blocks: s.blocks.map(inBlock) })) : sections;
}

// ---- The document ----------------------------------------------------------------

// The ReviewDoc for a model. `served`: the review server's page (map note
// badges go to the notes' own cards), else the static export (they go to
// the folds under the map). Leaves the model as it found it.
export function toDoc(model, { served = false } = {}) {
  const cx = contextOf(model, served);
  const m = model;
  const sections = m.sections.map((s, i) => {
    const n = i + 1;
    const w = cx.walk.get(`section-${n}`);
    const collected = s.blocks.flatMap((b) => (b.type === 'notes' ? b.notes : []));
    return {
      key: w?.at ?? `section-${n}`,
      dom: `section-${n}`,
      target: w?.at ?? null,
      title: s.title,
      ...(s.text ? { text: docText(m, s.text) } : {}),
      blocks: s.blocks.flatMap((b, bi) => storyBlocks(cx, b, `s${n}-b${bi + 1}`, collected)),
    };
  });
  const top = [strip(cx), markerBlock(cx, { type: 'spec' }, { about: 'on the whole plan' })].filter(Boolean);
  const folded = foldedCounts(m).reduce((k, [, c]) => k + c, 0);
  return {
    title: m.name,
    pageTitle: `Review: ${m.name}`,
    titleCode: true,
    // levels act through the level folds only: an item outside them is never folded to its head
    collapse: false,
    groupHeads: { Reference: 'reference' },
    kicker: 'Solution plan',
    kindIcon: 'workflow',
    status: m.isDraft ? { text: 'Draft', draft: true } : { text: 'Approved' },
    ...(m.presentationDraft ? { lines: [{ label: 'Presentation draft', text: '(presentation.draft.yaml)' }] } : {}),
    summary: docText(m, m.summary),
    summaryTarget: 'summary',
    topBlocks: top,
    counts: countLine(m),
    ...(folded ? { countsLink: { text: `${plural(folded, 'item')} rated Skip, folded`, dom: 'folded' } } : {}),
    numbered: true,
    sections: withCauses([...sections, ...referenceSections(cx), checksSection(cx)], m.causes),
  };
}

// The page: the document drawn by the review viewer. `bodyEnd` goes before
// </body> (the review server's part); the static export passes nothing.
// `bundle`: the browser bundle's text, or the server's mark for it.
export const renderDocPage = (model, { bodyEnd = '', bundle } = {}) => renderDoc(toDoc(model, { served: Boolean(bodyEnd) }), { bodyEnd, bundle });
