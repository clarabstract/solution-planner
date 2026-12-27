// Compares two models of a plan (built by resolve.mjs) in the plan's own
// terms: which components, requirements, connections, constraints, no-gos,
// notes and parts of the story were added, removed or changed, and how.
// The result is plain JSON, used by the page (through diff-doc.mjs) and by
// the review server's /api/changes. `explain` holds, for everything that gets
// a tag, the changes the tag stands for (see diff-explain.mjs):
//   <type>:<key>            an item
//   case:<requirement>:<n>  a case, by its place in the row's cases field
//   story:<key>             a story row in the strip
//   section:<dom>, block:<dom>, step:<dom>:<n>
// `gone` holds, per section, what is no longer there. A note removed after it
// was accepted is "settled": nothing to weigh, so it gets no tag.

import { blockContents, blockEntries, caseEntry, excerpt, shortRef, decisionLines, flowChanges, flowSteps, itemNoun, rowEntries, samePlaces, stepText, trimWords } from './diff-explain.mjs';
import { seqDiff, similarity, wordDiff } from 'review-viewer/diff-text.mjs';
import { tradeoffFields } from 'review-viewer/tradeoff.mjs';
import { anchorHref } from './links.mjs';
import { BLOCK_TYPES } from './resolve.mjs';
import { isObject, noteTitle, plain, plural, text, toList } from './util.mjs';

export { seqDiff, similarity, wordDiff };

const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

const RENAME_AT = 0.75;

// ---- Field comparisons -----------------------------------------------------------

const listOf = (v) => toList(v).map((x) => (isObject(x) || Array.isArray(x) ? JSON.stringify(x) : norm(x)));
const valueOf = (v) => (v === undefined || v === null ? '' : isObject(v) || Array.isArray(v) ? JSON.stringify(v) : norm(v));

function textField(field, label, a, b) {
  if (norm(a) === norm(b)) return null;
  return { field, label, kind: 'text', old: norm(a), new: norm(b), words: wordDiff(a, b) };
}
function listField(field, label, a, b) {
  const x = listOf(a);
  const y = listOf(b);
  const added = y.filter((v) => !x.includes(v));
  const removed = x.filter((v) => !y.includes(v));
  if (!added.length && !removed.length) {
    return x.join('\n') === y.join('\n') ? null : { field, label, kind: 'list', added: [], removed: [], reordered: true };
  }
  return { field, label, kind: 'list', added, removed };
}
function valueField(field, label, a, b) {
  return valueOf(a) === valueOf(b) ? null : { field, label, kind: 'value', old: valueOf(a), new: valueOf(b) };
}

// Prose fields compare word by word, lists item by item, the rest as values.
const COMPONENT_FIELDS = [
  ['kind', 'kind', 'value'],
  ['runs-on', 'runs on', 'value'],
  ['action', 'action', 'value'],
  ['purpose', 'purpose', 'text'],
  ['owns', 'owns', 'list'],
  ['does-not', 'does not', 'list'],
  ['why-separate', 'why separate', 'text'],
  ['location', 'location', 'value'],
  ['changes', 'changes', 'list'],
  ['affects', 'affects', 'list'],
  ['breaking', 'breaking', 'value'],
  ['purpose-change', 'purpose change', 'text'],
  ['relied-on-for', 'relied on for', 'list'],
  ['replace-with', 'replace with', 'text'],
];
const FIELD_FN = { text: textField, list: listField, value: valueField };

// ---- Cases ---------------------------------------------------------------------

const stepLine = (s) => `${s.keyword} ${norm(s.text)}`;
const rowLine = (r) => r.map(norm).join(' | ');

// Every case in a requirement file, numbered through the file as the page
// numbers them, with the Rule it sits under.
function flatCases(items, rule = '', counter = { n: 0 }, out = []) {
  for (const it of items ?? []) {
    if (it.kind === 'rule') flatCases(it.items, it.name || 'Rule', counter, out);
    else {
      counter.n += 1;
      const label = it.name ? `${it.keyword}: ${it.name}` : `${it.keyword} ${counter.n}`;
      out.push({ c: it, label, title: norm(it.name), rule });
    }
  }
  return out;
}
const caseText = (c) =>
  [c.keyword, c.name, c.description, ...c.steps.map(stepLine), ...(c.steps.flatMap((s) => (s.table ?? []).map(rowLine))), ...c.examples.flatMap((e) => [e.header.join(' '), ...e.rows.map(rowLine)])].join('\n');

function tablesOf(c) {
  const out = [];
  c.steps.forEach((s, i) => s.table && out.push({ label: `table under step ${i + 1} (${stepLine(s)})`, rows: s.table }));
  c.examples.forEach((e, i) => out.push({ label: e.name ? `Examples: ${e.name}` : c.examples.length > 1 ? `Examples ${i + 1}` : 'Examples', rows: [e.header, ...e.rows] }));
  return out;
}

function compareCase(o, n) {
  const ch = {};
  const steps = seqDiff(o.c.steps.map(stepLine), n.c.steps.map(stepLine));
  if (steps.some(([op]) => op !== '=')) ch.steps = steps;
  const ta = tablesOf(o.c);
  const tb = tablesOf(n.c);
  const tables = [];
  for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
    const rows = seqDiff((ta[i]?.rows ?? []).map(rowLine), (tb[i]?.rows ?? []).map(rowLine));
    if (rows.some(([op]) => op !== '=')) tables.push({ label: (tb[i] ?? ta[i]).label, rows });
  }
  if (tables.length) ch.tables = tables;
  if (norm(o.c.description) !== norm(n.c.description)) ch.description = wordDiff(o.c.description, n.c.description);
  if (o.label !== n.label) ch.oldLabel = o.label;
  if (o.rule !== n.rule) ch.rule = { old: o.rule, new: n.rule };
  if (listOf(o.c.tags).join() !== listOf(n.c.tags).join()) ch.tags = { old: listOf(o.c.tags), new: listOf(n.c.tags) };
  return Object.keys(ch).length ? ch : null;
}

// Cases are matched by title where both have one, then by content.
export function compareCases(oldReq, newReq) {
  const a = flatCases(oldReq.items);
  const b = flatCases(newReq.items);
  const pairs = [];
  const usedA = new Set();
  const usedB = new Set();
  const titleCount = (list, t) => list.filter((x) => x.title === t).length;
  b.forEach((y, j) => {
    if (!y.title || titleCount(b, y.title) > 1 || titleCount(a, y.title) !== 1) return;
    const i = a.findIndex((x) => x.title === y.title);
    pairs.push({ i, j, by: 'title' });
    usedA.add(i);
    usedB.add(j);
  });
  // then the most similar remaining pairs, best first
  const cands = [];
  a.forEach((x, i) => b.forEach((y, j) => {
    if (usedA.has(i) || usedB.has(j)) return;
    // two titled cases with different titles are different cases
    if (x.title && y.title) return;
    const s = similarity(caseText(x.c), caseText(y.c));
    if (s >= 0.5) cands.push({ i, j, s });
  }));
  cands.sort((p, q) => q.s - p.s || p.j - q.j);
  for (const c of cands) {
    if (usedA.has(c.i) || usedB.has(c.j)) continue;
    usedA.add(c.i);
    usedB.add(c.j);
    pairs.push({ i: c.i, j: c.j, by: 'content' });
  }
  const cases = [];
  const matched = { title: 0, content: 0 };
  for (const p of pairs.sort((x, y) => x.j - y.j)) {
    matched[p.by] += 1;
    const ch = compareCase(a[p.i], b[p.j]);
    if (ch) cases.push({ change: 'changed', label: b[p.j].label, matchedBy: p.by, at: p.j, ...ch });
  }
  b.forEach((y, j) => !usedB.has(j) && cases.push({ change: 'added', label: y.label, at: j, steps: y.c.steps.map((s) => ['+', stepLine(s)]) }));
  a.forEach((x, i) => !usedA.has(i) && cases.push({ change: 'removed', label: x.label, at: i, steps: x.c.steps.map((s) => ['-', stepLine(s)]) }));
  const bg = (r) => [...(r.background ?? []).map(stepLine), ...(r.items ?? []).filter((x) => x.kind === 'rule').flatMap((x) => (x.background ?? []).map((s) => `${x.name || 'Rule'}: ${stepLine(s)}`))];
  const background = seqDiff(bg(oldReq), bg(newReq));
  // a pure reordering of matched cases is one line
  const order = pairs.map((p) => p.i);
  const reordered = order.some((v, k) => k > 0 && v < order[k - 1]);
  if (!cases.length && !background.some(([op]) => op !== '=') && !reordered) return null;
  return {
    field: 'cases',
    label: 'cases',
    kind: 'cases',
    matched,
    cases: cases.sort((x, y) => ({ removed: 0, added: 1, changed: 2 })[x.change] - ({ removed: 0, added: 1, changed: 2 })[y.change] || x.at - y.at).map(({ at, ...c }) => c),
    ...(background.some(([op]) => op !== '=') ? { background } : {}),
    ...(reordered && !cases.some((c) => c.change !== 'changed') ? { reordered: true } : {}),
  };
}

// ---- Items -------------------------------------------------------------------------

// a level as the page says it: the rater's word for it
export const LEVEL_NAME = { high: 'Look', normal: 'Maybe', low: 'Skip' };

const TYPE_ORDER = ['field', 'component', 'requirement', 'connection', 'constraint', 'no-go', 'note', 'attention', 'story'];
const NOUN = { field: 'top-level field', component: 'component', requirement: 'requirement', connection: 'connection', constraint: 'constraint', 'no-go': 'no-go', note: 'note', story: 'story part', attention: 'attention level' };
// 1 added/removed, 2 statement and boundary, 3 cases, 4 presentation only
const GROUPS = { 1: 'Added and removed', 2: 'Statements and boundaries', 3: 'Cases', 4: 'Presentation' };

// a ui that says it's a web page is the same as one that says nothing
const platformOf = (x) => (text(x.platform) === 'mobile' ? { platform: 'mobile' } : {});

function snapshot(type, x, m) {
  switch (type) {
    case 'component': return { key: x.key, kind: text(x.kind), ...platformOf(x), ...(x['runs-on'] ? { 'runs-on': text(x['runs-on']) } : {}), action: text(x.action), purpose: norm(x.purpose), owns: listOf(x.owns), 'does-not': listOf(x['does-not']), requirements: x.requirementKeys };
    case 'requirement': return { key: x.key, statement: norm(x.statement), owners: m.reqOwners.get(x.key) ?? [], cases: flatCases(x.items).length };
    case 'connection': return { key: x.key, from: x.fromKey ?? text(x.from), to: x.toKey ?? text(x.to), uses: listOf(x.uses) };
    case 'note': return { key: x.key, kind: x.kind, text: norm(x.text), on: x.onRef ?? null, level: x.lvl };
    default: return { key: x.key, statement: norm(x.statement) };
  }
}
const contentOf = (type, x, m) => JSON.stringify({ ...snapshot(type, x, m), key: undefined });

function fieldsOf(type, a, b, mo, mn) {
  const out = [];
  const add = (f, group) => f && out.push({ ...f, group });
  switch (type) {
    case 'component':
      for (const [f, label, kind] of COMPONENT_FIELDS) add(FIELD_FN[kind](f, label, a[f], b[f]), 2);
      add(valueField('platform', 'platform', platformOf(a).platform, platformOf(b).platform), 2);
      add(listField('requirements', 'requirements listed', a.requirementKeys, b.requirementKeys), 2);
      break;
    case 'requirement':
      if (a.error || b.error) {
        if (a.error && !b.error) out.push({ field: 'file', label: 'file', kind: 'value', old: `could not be parsed: ${a.error}`, new: 'parses', group: 2 });
        else if (b.error && !a.error) out.push({ field: 'file', label: 'file', kind: 'value', old: 'parsed', new: `could not be parsed: ${b.error}`, group: 2 });
        break;
      }
      add(textField('statement', 'statement', a.statement, b.statement), 2);
      add(listField('owners', 'owners', mo.reqOwners.get(a.key) ?? [], mn.reqOwners.get(b.key) ?? []), 2);
      add(compareCases(a, b), 3);
      add(listField('tags', 'tags', a.tags, b.tags), 3);
      break;
    case 'connection':
      add(valueField('from', 'from', a.fromKey ?? a.from, b.fromKey ?? b.from), 2);
      add(valueField('to', 'to', a.toKey ?? a.to, b.toKey ?? b.to), 2);
      add(listField('uses', 'uses', a.uses, b.uses), 2);
      add(valueField('contract-owner', 'contract owner', a.ownerKey ?? a['contract-owner'], b.ownerKey ?? b['contract-owner']), 2);
      break;
    case 'note':
      add(valueField('kind', 'kind', a.kind, b.kind), 4);
      add(valueField('on', 'on', a.onRef, b.onRef), 4);
      add(textField('title', 'title', a.title, b.title), 4);
      add(textField('text', 'text', a.text, b.text), 4);
      add(textField('decided-in', 'decided in', a.decidedIn, b.decidedIn), 4);
      add(textField('gets', 'you get', a.tradeoff.gets, b.tradeoff.gets), 4);
      add(textField('costs', 'it costs you', a.tradeoff.costs, b.tradeoff.costs), 4);
      add(textField('alternative', 'closest alternative', a.alternative, b.alternative), 4);
      add(textField('alternative-gets', 'with the alternative, you\u2019d get', a.tradeoff.alternative.gets, b.tradeoff.alternative.gets), 4);
      add(textField('alternative-costs', 'the alternative would cost you', a.tradeoff.alternative.costs, b.tradeoff.alternative.costs), 4);
      if (a.lvl !== b.lvl) out.push({ field: 'attention', label: 'attention', kind: 'value', old: a.lvl, new: b.lvl, group: 4 });
      break;
    default:
      add(textField('statement', 'statement', a.statement, b.statement), 2);
  }
  if (['component', 'requirement', 'connection', 'constraint', 'no-go'].includes(type)) {
    if (a.lvl !== b.lvl) out.push({ field: 'attention', label: 'attention', kind: 'value', old: a.lvl, new: b.lvl, group: 4 });
    // the reason shows only on a high item
    else if (b.lvl === 'high') add(textField('attention-reason', 'attention reason', a.why, b.why), 4);
  }
  if (type === 'component') add(lineFlags(a, b), 4);
  return out;
}

// Single lines of owns and does-not flagged high or low in the presentation.
function lineFlags(a, b) {
  const of = (c) => new Map([
    ...(c.flaggedLines ?? []).map((f) => [`${f.field}\n${f.line}`, { ...f, level: 'high' }]),
    ...(c.lowLines ?? []).map((f) => [`${f.field}\n${f.line}`, { ...f, level: 'low' }]),
  ]);
  const x = of(a);
  const y = of(b);
  const name = (f) => `${f.field === 'does-not' ? 'does not' : f.field} “${norm(f.line)}”`;
  const kind = (f) => (f.level === 'high' ? 'to check' : 'routine');
  const lines = [];
  const counts = { added: 0, removed: 0, changed: 0 };
  const say = (change, line) => { counts[change] += 1; lines.push(line); };
  for (const [k, f] of y) {
    const o = x.get(k);
    if (!o) say('added', `line flag added on ${name(f)}: ${kind(f)}${f.why ? ` (${norm(f.why)})` : ''}`);
    else if (o.level !== f.level) say('changed', `line flag on ${name(f)}: ${kind(o)} → ${kind(f)}`);
    else if (norm(o.why) !== norm(f.why)) say('changed', `line flag reason on ${name(f)}: ${norm(o.why) || 'none'} → ${norm(f.why) || 'none'}`);
  }
  for (const [k, f] of x) if (!y.has(k)) say('removed', `line flag removed from ${name(f)}: was ${kind(f)}`);
  return lines.length ? { field: 'line-flags', label: 'line flags', kind: 'flags', lines, counts } : null;
}

function summaryOf(row) {
  if (row.change === 'added') return row.renamed ? `added; possibly renamed from ${row.renamed.from}` : 'added';
  if (row.change === 'removed') return row.renamed ? `removed; possibly renamed to ${row.renamed.to}` : 'removed';
  const parts = [];
  for (const f of row.fields) {
    if (f.kind === 'cases') {
      const n = (c) => f.cases.filter((x) => x.change === c).length;
      const bits = [n('added') && `${n('added') === 1 ? 'gained' : 'gained'} ${plural(n('added'), 'case')}`, n('removed') && `lost ${plural(n('removed'), 'case')}`, n('changed') && `${plural(n('changed'), 'case')} changed`, f.background && 'background changed', f.reordered && 'cases reordered'].filter(Boolean);
      parts.push(bits.join(', '));
    } else if (f.kind === 'flags') {
      const { added, removed, changed } = f.counts;
      parts.push(`line flags ${[added && `+${added}`, removed && `−${removed}`, changed && `~${changed}`].filter(Boolean).join(' ')}`);
    } else if (f.field === 'blocks' && f.kind === 'list') {
      // "map-1 changed" reads as "map 1 changed", not as a count of additions
      parts.push(f.added.map((x) => x.replace(/^(.*)-(\d+) /, '$1 $2 ')).join(', '));
    } else if (f.kind === 'list' && !f.reordered) {
      const bits = [f.added.length && `+${f.added.length}`, f.removed.length && `−${f.removed.length}`].filter(Boolean).join(' ');
      parts.push(`${f.label} ${bits}`);
    } else if (f.kind === 'value' && f.field === 'attention') parts.push(`attention ${LEVEL_NAME[f.old] ?? f.old} → ${LEVEL_NAME[f.new] ?? f.new}`);
    else if (f.kind === 'value' && f.field === 'on') { const on = (v) => (!v || v === 'solution-spec' ? 'the whole plan' : shortRef(v)); parts.push(`on ${on(f.old)} → ${on(f.new)}`); }
    else if (f.kind === 'value') parts.push(`${f.label} ${f.old || 'none'} → ${f.new || 'none'}`);
    else parts.push(`${f.label} ${f.kind === 'list' ? 'reordered' : 'changed'}`);
  }
  return parts.join('; ');
}

function hrefOf(type, key, newModel) {
  if (type === 'note') {
    const n = newModel.notes.find((x) => x.key === key);
    const home = n && newModel.noteHome?.get(n.id);
    return { href: home ? `#${n.id}` : '#changes' };
  }
  if (type === 'field') return { href: '#top' };
  return { href: anchorHref({ type, key }) };
}

// Compares one kind of item, matched by key; a key that disappears while a
// very similar one appears is flagged as possibly renamed, not paired.
function compareItems(type, oldList, newList, mo, mn, rows) {
  const keyOf = (x) => (type === 'note' ? x.key : x.key);
  const a = new Map(oldList.filter((x) => keyOf(x)).map((x) => [keyOf(x), x]));
  const b = new Map(newList.filter((x) => keyOf(x)).map((x) => [keyOf(x), x]));
  const added = [...b.keys()].filter((k) => !a.has(k));
  const removed = [...a.keys()].filter((k) => !b.has(k));
  const renames = [];
  for (const r of removed) {
    let best = null;
    for (const k of added) {
      const s = similarity(contentOf(type, a.get(r), mo), contentOf(type, b.get(k), mn));
      if (s >= RENAME_AT && (!best || s > best.s)) best = { k, s };
    }
    if (best) renames.push({ from: r, to: best.k, score: Math.round(best.s * 100) / 100 });
  }
  const level = (x) => x.lvl ?? 'normal';
  const presentation = type === 'note';
  for (const k of removed) {
    const ren = renames.find((r) => r.from === k);
    rows.push({ type, key: k, change: 'removed', group: presentation ? 4 : 1, level: level(a.get(k)), why: a.get(k).why || undefined, fields: [], old: snapshot(type, a.get(k), mo), ...(ren ? { renamed: { to: ren.to, score: ren.score } } : {}) });
  }
  for (const k of added) {
    const ren = renames.find((r) => r.to === k);
    rows.push({ type, key: k, change: 'added', group: presentation ? 4 : 1, level: level(b.get(k)), why: b.get(k).why || undefined, fields: [], ...(ren ? { renamed: { from: ren.from, score: ren.score } } : {}) });
  }
  for (const [k, y] of b) {
    if (!a.has(k)) continue;
    const fields = fieldsOf(type, a.get(k), y, mo, mn);
    if (fields.length) rows.push({ type, key: k, change: 'changed', group: Math.min(...fields.map((f) => f.group)), level: level(y), why: y.why || undefined, fields });
  }
}

// ---- The story ------------------------------------------------------------------------

const stable = (v) => JSON.stringify(v, (k, x) => (isObject(x) ? Object.fromEntries(Object.keys(x).sort().map((kk) => [kk, x[kk]])) : x));
const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
const readable = (v) => norm(plain(v));
const blockName = (addr) => addr.replace(/-(\d+)$/, ' $1');

// The story as written, each block beside what the model made of it. The model
// leaves out blocks of unknown types, and the page numbers what's left.
function sectionsOf(pres, model) {
  const used = new Map();
  return toList(pres?.story).map((s, si) => {
    const sec = isObject(s) ? s : {};
    let name = text(sec.key) || slug(sec.title);
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    if (n > 1) name = `${name}-${n}`;
    const perType = new Map();
    const views = model.sections[si]?.blocks ?? [];
    const blocks = toList(sec.blocks).filter((b) => BLOCK_TYPES.includes(text(isObject(b) ? b.block : ''))).map((b, bi) => {
      const type = text(b.block);
      const k = (perType.get(type) ?? 0) + 1;
      perType.set(type, k);
      // stable() forgets the order of keys, and a decision chart starts at its first question
      const start = type === 'decision' ? views[bi]?.questions?.[0]?.id : undefined;
      return { addr: `${type}-${k}`, type, raw: b, view: views[bi], content: stable(start === undefined ? b : [start, b]), dom: `s${si + 1}-b${bi + 1}` };
    });
    return { addr: name, title: text(sec.title), text: norm(sec.text), blocks, dom: `section-${si + 1}` };
  });
}

// Blocks are matched by identical content first, so that taking one out
// doesn't make the next of its type look changed; the rest by type, in order.
function matchBlocks(a, b) {
  const match = new Map(); // new block -> old block
  const used = new Set();
  const pass = (same) => {
    for (const x of b) {
      if (match.has(x)) continue;
      const o = a.find((y) => !used.has(y) && same(y, x));
      if (o) {
        match.set(x, o);
        used.add(o);
      }
    }
  };
  pass((y, x) => y.content === x.content && y.addr === x.addr);
  pass((y, x) => y.content === x.content);
  pass((y, x) => y.type === x.type);
  return match;
}

const notesOf = (b) => [...(b.view?.notes ?? []), ...(b.view?.placed ?? [])];
const shownNotes = (section) => section.blocks.flatMap((block) => notesOf(block).map((n) => ({ n, block })));
const noteFull = (n) => [readable(n.text), ...tradeoffFields(n.tradeoff, readable).map((f) => `${f.label}: ${f.value}`), n.onRef && `on ${n.onRef}`].filter(Boolean);
// a notes block that held only settled notes: their line covers its going
const onlySettled = (block, settled) => {
  const notes = block.view?.notes ?? [];
  return block.type === 'notes' && !block.raw.caption && notes.length > 0 && notes.every((n) => settled.has(n.key));
};

// What a matched pair of sections no longer shows, each with the new block it
// comes after (null: at the top of the section).
function goneFrom(o, s, match, { settled, newSections, newModel, rows }) {
  const out = [];
  const newOf = new Map([...match].map(([x, ox]) => [ox, x]));
  const after = (ox) => {
    for (let i = o.blocks.indexOf(ox); i >= 0; i--) {
      const x = newOf.get(o.blocks[i]);
      if (x) return x.dom;
    }
    return null;
  };
  const here = new Set(shownNotes(s).map(({ n }) => n.key));
  const seen = new Set();
  const settledHere = [];
  for (const { n, block } of shownNotes(o)) {
    if (!n.key || here.has(n.key) || seen.has(n.key)) continue;
    seen.add(n.key);
    if (settled.has(n.key)) {
      settledHere.push({ n, block });
      continue;
    }
    const exists = newModel.notes.some((x) => x.key === n.key);
    const home = exists && newSections.find((sec) => shownNotes(sec).some((x) => x.n.key === n.key));
    const what = !exists ? 'removed' : home ? `moved to “${home.title}”` : 'no longer shown';
    out.push({ kind: 'note', key: n.key, after: after(block), label: `${n.kind.replace(/-/g, ' ')} note ${what}: ${noteTitle(n)}`, full: noteFull(n) });
  }
  const pools = { component: newModel.components, requirement: newModel.requirements, constraint: newModel.constraints, 'no-go': newModel.noGos };
  for (const ox of o.blocks) {
    const x = newOf.get(ox);
    if (!x) {
      if (!onlySettled(ox, settled)) out.push({ kind: 'block', key: ox.addr, after: after(ox), label: `${ox.type} block removed${ox.raw.caption ? `: ${excerpt(ox.raw.caption)}` : ''}`, full: blockContents(ox) });
      continue;
    }
    const noun = itemNoun(ox.type);
    if (noun) {
      for (const key of ox.view?.items ?? []) {
        if ((x.view?.items ?? []).includes(key)) continue;
        const row = rows.find((r) => r.type === noun && r.key === key && r.change === 'removed');
        const said = row?.old ?? pools[noun].find((e) => e.key === key);
        out.push({
          kind: 'item', key, after: x.dom, label: `${noun} removed ${row ? 'from the plan' : 'from this list'}: ${key}`,
          full: [readable(said?.statement ?? said?.purpose) || key, ...(row?.renamed ? [`possibly renamed to ${row.renamed.to}`] : [])],
        });
      }
    } else if (ox.type === 'decision') {
      const before = decisionLines(ox.view);
      const same = samePlaces(before, decisionLines(x.view));
      for (const [id, { noun: part, text, line }] of before) {
        if (!same.has(id)) out.push({ kind: part, key: id, after: x.dom, label: `${part} removed: ${excerpt(text, 12)}`, full: [line] });
      }
    } else if (['flow', 'order', 'facts'].includes(ox.type)) {
      let gone;
      if (ox.type === 'flow') {
        // a reworded step is still there
        const { removed, added } = flowChanges(flowSteps(ox.raw), flowSteps(x.raw));
        const reworded = new Set(added.map((s) => s.was).filter(Boolean));
        gone = removed.filter((st) => !reworded.has(st)).map(stepText);
      } else {
        const list = (b) => (b.type === 'facts' ? b.view?.fields ?? [] : toList(b.raw.steps).map((st) => norm(st?.title)));
        const now = list(x);
        gone = list(ox).filter((item) => !now.includes(item));
      }
      const part = ox.type === 'facts' ? 'field' : 'step';
      for (const item of gone) out.push({ kind: part, key: item, after: x.dom, label: `${part} removed: ${excerpt(item, 12)}`, full: [item] });
    }
  }
  if (settledHere.length) {
    out.push({ kind: 'settled', settled: true, after: after(settledHere[0].block), label: `${plural(settledHere.length, 'accepted note')} settled`, full: settledHere.map(({ n }) => `${n.kind.replace(/-/g, ' ')}: ${readable(n.text)}`) });
  }
  return out;
}

// The flow steps that are new or reworded, by position, each with what it says.
function flowMarks(ox, x, explain) {
  const { added, removed } = flowChanges(flowSteps(ox.raw), flowSteps(x.raw));
  for (const { at, step, was } of added) {
    explain[`step:${x.dom}:${at}`] = was
      ? [{ t: 'step reworded', words: trimWords(wordDiff(was.label, step.label)) }]
      : [{ t: `new step: ${stepText(step)}` }];
  }
  return { stepsAdded: added.map((s) => s.at), stepsRemoved: removed.map(stepText) };
}

function compareStory(oldModel, newModel, oldPres, newPres, rows, marks, settled) {
  const a = sectionsOf(oldPres, oldModel);
  const b = sectionsOf(newPres, newModel);
  const { explain } = marks;
  const storyRow = (key, label, change, href, fields, entries, extra = {}) => {
    rows.push({ type: 'story', key, label, change, group: 4, level: 'normal', href, fields, ...extra });
    explain[`story:${key}`] = entries;
  };
  const contents = (block) => blockContents(block).map((t) => ({ t }));
  if (norm(oldPres?.summary) !== norm(newPres?.summary)) {
    const f = textField('summary', 'summary', oldPres?.summary, newPres?.summary);
    storyRow('summary', 'Summary', 'changed', '#top', [f], [{ t: 'summary reworded', words: trimWords(f.words) }]);
  }
  const byAddr = new Map(a.map((s) => [s.addr, s]));
  const matchedOld = [];
  for (const s of b) {
    const o = byAddr.get(s.addr);
    if (!o) {
      const entries = [{ t: 'new section' }, ...(s.text ? [{ t: `it says: ${readable(s.text)}` }] : []), ...s.blocks.map((x) => ({ t: blockName(x.addr), sub: contents(x) }))];
      storyRow(s.addr, `Section “${s.title}”`, 'added', `#${s.dom}`, [], entries);
      marks.sections[s.dom] = 'added';
      explain[`section:${s.dom}`] = entries;
      continue;
    }
    matchedOld.push(a.indexOf(o));
    const fields = [];
    const entries = [];
    if (o.title !== s.title) {
      fields.push({ field: 'title', label: 'title', kind: 'value', old: o.title, new: s.title });
      entries.push({ t: `title: ${o.title} → ${s.title}` });
    }
    if (o.text !== s.text) {
      const f = textField('text', 'text', o.text, s.text);
      fields.push(f);
      entries.push({ t: `section text ${!o.text ? 'added' : s.text ? 'reworded' : 'removed'}`, words: trimWords(f.words) });
    }
    const match = matchBlocks(o.blocks, s.blocks);
    const kept = new Set(match.values());
    const changedBlocks = [];
    for (const x of s.blocks) {
      const ox = match.get(x);
      if (!ox) {
        const list = [{ t: `new ${x.type} block` }, ...contents(x)];
        changedBlocks.push(`${x.addr} added`);
        marks.blocks[x.dom] = { change: 'added' };
        explain[`block:${x.dom}`] = list;
        entries.push({ t: `${blockName(x.addr)} added`, sub: list.slice(1) });
      } else if (ox.content !== x.content) {
        const list = blockEntries(ox, x, { skip: settled });
        // all that differs is that settled notes are gone
        if (!list.length) continue;
        changedBlocks.push(`${x.addr} changed`);
        marks.blocks[x.dom] = { change: 'changed', ...(x.type === 'flow' ? flowMarks(ox, x, explain) : {}) };
        explain[`block:${x.dom}`] = list;
        entries.push({ t: `${blockName(x.addr)} changed`, sub: list });
      }
    }
    for (const ox of o.blocks) {
      if (kept.has(ox) || onlySettled(ox, settled)) continue;
      changedBlocks.push(`${ox.addr} removed`);
      entries.push({ t: `${blockName(ox.addr)} removed`, sub: contents(ox) });
    }
    const order = s.blocks.map((x) => o.blocks.indexOf(match.get(x))).filter((i) => i >= 0);
    if (order.some((v, k) => k > 0 && v < order[k - 1])) {
      fields.push({ field: 'blocks', label: 'blocks', kind: 'value', old: '', new: 'reordered', reordered: true });
      entries.push({ t: 'blocks reordered' });
    }
    if (changedBlocks.length) fields.push({ field: 'blocks', label: 'blocks', kind: 'list', added: changedBlocks, removed: [] });
    if (fields.length) {
      storyRow(s.addr, `Section “${s.title}”`, 'changed', `#${s.dom}`, fields, entries);
      marks.sections[s.dom] = 'changed';
      explain[`section:${s.dom}`] = entries;
    }
    const gone = goneFrom(o, s, match, { settled, newSections: b, newModel, rows });
    if (gone.length) marks.gone[s.dom] = gone;
  }
  for (const o of a) {
    if (b.some((s) => s.addr === o.addr)) continue;
    const entries = [{ t: 'section removed' }, ...(o.text ? [{ t: `it said: ${readable(o.text)}` }] : []), ...o.blocks.map((x) => ({ t: blockName(x.addr), sub: contents(x) }))];
    storyRow(o.addr, `Section “${o.title}”`, 'removed', '#changes', [], entries, { old: { title: o.title } });
  }
  if (matchedOld.some((v, k) => k > 0 && v < matchedOld[k - 1])) {
    storyRow('order', 'Story', 'changed', '#section-1', [{ field: 'order', label: 'sections', kind: 'value', old: '', new: 'reordered', reordered: true }], [{ t: `sections reordered; now: ${b.map((s) => s.title).join(', ')}` }], { summary: 'sections reordered' });
  }
}

// A removed note that was accepted: answers.yaml says so, or (the file is
// deleted once applied) it was of a kind that only waits to be accepted. One
// that was overruled, or looks renamed, is still a change to weigh.
const SETTLING_KINDS = ['inferred', 'provisional'];
function isSettled(row, verdicts) {
  if (row.type !== 'note' || row.change !== 'removed') return false;
  const verdict = verdicts[row.key];
  if (verdict) return verdict === 'accept';
  return !row.renamed && SETTLING_KINDS.includes(row.old.kind);
}

// ---- The comparison ----------------------------------------------------------------------

// `skip` names parts of the old state that couldn't be loaded ({spec, presentation}):
// those parts aren't compared, and `problems` says so.
// `verdicts` is the reviewer's accept or overrule by note key.
export function compareModels(oldModel, newModel, { oldPresentation, newPresentation, skip = {}, problems = [], verdicts = {} } = {}) {
  const rows = [];
  const marks = { blocks: {}, sections: {}, gone: {}, explain: {} };
  const out = { problems: [...problems], rows };
  if (skip.spec) out.problems.push(`The old spec could not be compared (${skip.spec}); components, connections, constraints, no-gos and owners are left out.`);
  if (skip.presentation) out.problems.push(`The old presentation could not be compared (${skip.presentation}); notes, attention and the story are left out.`);
  if (!skip.spec) {
    for (const f of ['problem', 'budget', 'stakes']) {
      const d = isObject(oldModel.spec[f]) || Array.isArray(oldModel.spec[f]) ? valueField(f, f, oldModel.spec[f], newModel.spec[f]) : textField(f, f, oldModel.spec[f], newModel.spec[f]);
      if (d) rows.push({ type: 'field', key: f, change: 'changed', group: 2, level: 'normal', fields: [{ ...d, group: 2 }] });
    }
    compareItems('component', oldModel.components, newModel.components, oldModel, newModel, rows);
    compareItems('connection', oldModel.connections, newModel.connections, oldModel, newModel, rows);
    compareItems('constraint', oldModel.constraints, newModel.constraints, oldModel, newModel, rows);
    compareItems('no-go', oldModel.noGos, newModel.noGos, oldModel, newModel, rows);
  }
  compareItems('requirement', oldModel.requirements, newModel.requirements, oldModel, newModel, rows);
  if (skip.spec) {
    // owners come from the spec, so they can't be compared either
    for (const r of rows) if (r.type === 'requirement') r.fields = r.fields.filter((f) => f.field !== 'owners');
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].change === 'changed' && !rows[i].fields.length) rows.splice(i, 1);
    for (const r of rows) if (r.change === 'changed') r.group = Math.min(...r.fields.map((f) => f.group));
  }
  if (!skip.presentation) {
    compareItems('note', oldModel.notes, newModel.notes, oldModel, newModel, rows);
    for (const r of rows) if (isSettled(r, verdicts)) r.settled = true;
    compareStory(oldModel, newModel, oldPresentation, newPresentation, rows, marks, new Set(rows.filter((r) => r.settled).map((r) => r.key)));
  } else {
    // attention comes from the presentation
    for (const r of rows) r.fields = r.fields.filter((f) => !['attention', 'attention-reason', 'line-flags'].includes(f.field));
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i].change === 'changed' && !rows[i].fields.length) rows.splice(i, 1);
  }
  for (const r of rows) {
    r.fields = r.fields.map(({ group, ...f }) => f);
    // a note's key means nothing to the reader: it's named by what it says
    const note = r.type === 'note' && !r.label && (newModel.notes.find((x) => x.key === r.key) ?? oldModel.notes.find((x) => x.key === r.key));
    if (note) r.label = noteTitle(note);
    if (!r.label) r.label = r.key;
    Object.assign(r, r.href ? {} : hrefOf(r.type, r.key, newModel));
    if (r.change === 'removed' && r.type !== 'story') r.href = `#${r.type === 'note' ? 'changes' : anchorHref({ type: r.type, key: r.key }).slice(1)}`;
    if (!r.summary) r.summary = summaryOf(r);
  }
  const lvlRank = { high: 0, normal: 1, low: 2 };
  rows.sort((x, y) => x.group - y.group || lvlRank[x.level] - lvlRank[y.level] || TYPE_ORDER.indexOf(x.type) - TYPE_ORDER.indexOf(y.type) || String(x.key).localeCompare(String(y.key)));

  // what the page marks, by anchor: component:x, requirement:x, note:<key>, ...
  out.items = {};
  const pools = { component: newModel.components, requirement: newModel.requirements, connection: newModel.connections, constraint: newModel.constraints, 'no-go': newModel.noGos, note: newModel.notes };
  for (const r of rows) {
    if (r.type === 'story' || r.settled) continue;
    const id = `${r.type}:${r.key}`;
    out.items[id] = r.change;
    const now = pools[r.type]?.find((x) => x.key === r.key);
    marks.explain[id] = rowEntries(r, now && snapshot(r.type, now, newModel));
    r.fields.find((f) => f.kind === 'cases')?.cases.forEach((c, i) => { marks.explain[`case:${r.key}:${i}`] = [caseEntry(c)]; });
  }
  out.blocks = marks.blocks;
  out.sections = marks.sections;
  out.gone = marks.gone;
  out.explain = marks.explain;
  // blocks that show a changed item are marked too, so "changed only" keeps them
  newModel.sections.forEach((s, si) => s.blocks.forEach((b, bi) => {
    const dom = `s${si + 1}-b${bi + 1}`;
    if (out.blocks[dom]) return;
    const keys = blockItems(b);
    if (keys.some((k) => out.items[k])) out.blocks[dom] = { change: 'shows' };
  }));
  out.ghosts = {};
  for (const r of rows) if (r.change === 'removed' && r.old && !r.settled) (out.ghosts[r.type] ??= []).push(r.old);
  out.groups = GROUPS;
  out.counts = countLine(rows);
  out.total = rows.filter((r) => !r.settled).length;
  return out;
}

// The anchors a story block shows.
function blockItems(b) {
  switch (b.type) {
    case 'components': return b.items.map((k) => `component:${k}`);
    case 'requirements': return b.items.map((k) => `requirement:${k}`);
    case 'constraints': return b.items.map((k) => `constraint:${k}`);
    case 'no-gos': return b.items.map((k) => `no-go:${k}`);
    case 'facts': return b.fields.map((f) => `field:${f}`);
    case 'map': return b.layers.flat().filter((c) => c.key).map((c) => `component:${c.key}`);
    case 'flow': return b.steps.flatMap((s) => [s.from, s.to]).filter((p) => p.component).map((p) => `component:${p.component}`);
    case 'order': return b.steps.flatMap((s) => s.components.map((k) => `component:${k}`));
    case 'notes': return b.notes.filter((n) => n.key).map((n) => `note:${n.key}`);
    default: return [];
  }
}

// "3 requirements changed, 1 added, 1 component removed, 2 notes added"
export function countLine(rows) {
  const byType = new Map();
  for (const r of rows) {
    if (r.type === 'story' || r.type === 'field' || r.settled) continue;
    if (!byType.has(r.type)) byType.set(r.type, { changed: 0, added: 0, removed: 0 });
    byType.get(r.type)[r.change] += 1;
  }
  const parts = [];
  for (const t of TYPE_ORDER) {
    const c = byType.get(t);
    if (!c) continue;
    const bits = ['changed', 'added', 'removed'].filter((k) => c[k]);
    bits.forEach((k, i) => parts.push(i === 0 ? `${c[k]} ${c[k] === 1 ? NOUN[t] : `${NOUN[t]}s`} ${k}` : `${c[k]} ${k}`));
  }
  const fields = rows.filter((r) => r.type === 'field').length;
  if (fields) parts.push(`${plural(fields, 'top-level field')} changed`);
  const story = rows.filter((r) => r.type === 'story').length;
  if (story) parts.push(`${plural(story, 'story change')}`);
  return parts.join(', ') || 'No changes';
}
