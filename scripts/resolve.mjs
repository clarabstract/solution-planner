// Turns the loaded files into one model: resolves every reference, resolves
// the presentation into a view the page can draw, and runs the checks.

import { PAGE_LEVEL } from 'review-viewer/attention.mjs';
import { hasTradeoff, readTradeoff, tradeoffProblems } from 'review-viewer/tradeoff.mjs';
import { itemSum } from './item-sums.mjs';
import { LoadError, countCases } from './load.mjs';
import { decisionProblems, layoutMap } from './diagrams.mjs';
import { outsideSystems } from './outside-systems.mjs';
import { PROSE_TOKENS, isObject, noteRefKey, noteTitle, text, toList } from './util.mjs';

export const SECTIONS = {
  components: 'component',
  connections: 'connection',
  constraints: 'constraint',
  'no-gos': 'no-go',
};
const TOP_FIELDS = ['format', 'solution', 'problem', 'budget', 'stakes'];
const TITLE_WORDS = 10;
export const NOTE_KINDS = ['choice', 'inferred', 'provisional', 'unresolved', 'left-out'];
export const ACTIONS = ['build', 'modify', 'reuse', 'external'];
const FACT_FIELDS = ['problem', 'budget', 'stakes'];
export const BLOCK_TYPES = ['facts', 'map', 'flow', 'decision', 'components', 'requirements', 'constraints', 'no-gos', 'order', 'notes'];

const obj = (v) => (isObject(v) ? v : {});

// ---- References ----------------------------------------------------------

export function makeIndex(spec, requirements) {
  return {
    solution: spec.solution,
    requirements,
    sections: Object.fromEntries(Object.keys(SECTIONS).map((s) => [s, obj(spec[s])])),
  };
}

// Resolves a reference to a path and to the nearest thing that has an entry
// on the page (its anchor). `local` also accepts `components.x`, as written
// inside the spec.
export function resolveRef(ref, index, { local = false } = {}) {
  const fail = (reason) => ({ ok: false, reason });
  if (typeof ref !== 'string' || !ref.trim()) return fail('not a reference');
  let r = ref.trim();
  const colon = r.indexOf(':');
  if (colon >= 0) {
    if (r.slice(0, colon) !== index.solution) return fail(`belongs to another solution (${r.slice(0, colon)})`);
    r = r.slice(colon + 1);
    local = false;
  }
  const parts = r.split('.');
  if (parts.some((p) => !p)) return fail('has an empty part');
  let canon;
  if (parts[0] === 'requirements' || parts[0] === 'solution-spec') canon = parts;
  else if (local && Object.hasOwn(SECTIONS, parts[0])) canon = ['solution-spec', ...parts];
  else return fail(`"${parts[0]}" is not a file or folder in spec/`);
  const ok = (anchor) => ({ ok: true, path: canon, anchor, kind: anchor.type });

  if (canon[0] === 'requirements') {
    const [, activity, name, ...extra] = canon;
    if (!activity) return ok({ type: 'section', key: 'requirements' });
    if (![...index.requirements.keys()].some((k) => k.startsWith(`${activity}.`))) {
      return fail(`there is no requirements/${activity} folder`);
    }
    if (!name) return ok({ type: 'group', key: activity });
    const key = `${activity}.${name}`;
    if (!index.requirements.has(key)) return fail(`there is no requirement file ${key}`);
    if (extra.length) return fail('a requirement has nothing under it');
    return ok({ type: 'requirement', key });
  }

  const [, head, key, ...tail] = canon;
  if (!head) return ok({ type: 'spec' });
  // own keys only: `toString` or `constructor` is not a component
  if (Object.hasOwn(SECTIONS, head)) {
    if (!key) return ok({ type: 'section', key: head });
    const entry = Object.hasOwn(index.sections[head], key) ? index.sections[head][key] : undefined;
    if (entry === undefined) return fail(`there is no ${SECTIONS[head]} "${key}"`);
    if (tail.length && !(tail.length === 1 && isObject(entry) && Object.hasOwn(entry, tail[0]))) {
      return fail(`"${tail.join('.')}" is not a field of ${key}`);
    }
    return ok({ type: SECTIONS[head], key });
  }
  // a top-level field is its own anchor, so a note on it sits beside it in a facts block
  if (TOP_FIELDS.includes(head) && !key) return ok({ type: 'field', key: head });
  return fail(`"${head}" is not in the spec`);
}

export const LEVELS = ['high', 'normal', 'low'];
// the lists of a component whose single lines can be flagged
export const LINE_FIELDS = ['owns', 'does-not'];
// the level a note may still carry until the rater rates it
export const NOTE_LEVELS = LEVELS.filter((l) => l !== 'normal');

// The reference path of a reviewable item, for matching attention entries.
export function itemPath(type, key) {
  switch (type) {
    case 'component': return ['solution-spec', 'components', key];
    case 'connection': return ['solution-spec', 'connections', key];
    case 'constraint': return ['solution-spec', 'constraints', key];
    case 'no-go': return ['solution-spec', 'no-gos', key];
    case 'requirement': return ['requirements', ...key.split('.')];
    case 'note': return ['notes', key];
    default: return ['solution-spec', key];
  }
}

export const anchorKey = (a) => (a.key === undefined ? a.type : `${a.type}:${a.key}`);

export const pathStartsWith = (path, prefix) => prefix.length <= path.length && prefix.every((p, i) => p === path[i]);

// ---- The model -----------------------------------------------------------

function entries(section, fields) {
  return Object.entries(obj(section)).map(([key, v]) => ({ key, ...fields(obj(v)) }));
}

// A plan approved before `outside-names` or `relies-on` existed gets what it
// lacks in one line each, so its page isn't filled; a draft gets a line for
// every one.
function outsideProblems(loaded, { names, roles, problems, unsaid }) {
  const without = (field) => !loaded.isDraft && obj(loaded.presentation)[field] === undefined;
  const open = names.filter((n) => !n.how).map((n) => n.name);
  const services = [...new Set(roles.map((r) => r.component))];
  return [
    ...(services.length && without('relies-on')
      ? [`relies-on doesn't say who runs the hosting, data and sign-in of ${services.join(', ')}`]
      : problems.slice(0, unsaid.roles)),
    ...(open.length && without('outside-names')
      ? [`${open.length} names in the plan are not external components, and outside-names doesn't say what they are: ${open.join(', ')}`]
      : problems.slice(unsaid.roles, unsaid.roles + unsaid.names)),
    ...problems.slice(unsaid.roles + unsaid.names),
  ];
}

export function buildModel(loaded) {
  const { spec, requirements } = loaded;
  const index = makeIndex(spec, requirements);
  const problems = { unresolved: [], upward: [], uncollected: [], unshown: [], attention: [], outside: [], other: [...loaded.loadProblems] };

  const tryRef = (ref, where, { local = false, expect } = {}) => {
    const res = resolveRef(ref, index, { local });
    if (!res.ok) {
      problems.unresolved.push({ where, ref: String(ref), reason: res.reason });
      return null;
    }
    if (expect && res.kind !== expect) {
      problems.unresolved.push({ where, ref: String(ref), reason: `is a ${res.kind}, expected a ${expect}` });
      return null;
    }
    return res;
  };

  const components = entries(spec.components, (c) => c);
  const reqOwners = new Map();
  for (const c of components) {
    c.requirementKeys = [];
    for (const ref of toList(c.requirements)) {
      const r = tryRef(ref, `components.${c.key}.requirements`, { local: true, expect: 'requirement' });
      if (!r) continue;
      c.requirementKeys.push(r.anchor.key);
      if (!reqOwners.has(r.anchor.key)) reqOwners.set(r.anchor.key, []);
      reqOwners.get(r.anchor.key).push(c.key);
    }
  }
  const connections = entries(spec.connections, (c) => c);
  const keepConnection = [];
  for (const c of connections) {
    const side = (field) =>
      tryRef(c[field], `connections.${c.key}.${field}`, { local: true, expect: 'component' })?.anchor.key ?? null;
    c.fromKey = side('from');
    c.toKey = side('to');
    c.ownerKey = c['contract-owner'] === undefined ? null : side('contract-owner');
    if (c.fromKey && c.toKey) keepConnection.push(c);
  }
  const constraints = entries(spec.constraints, (c) => c);
  const noGos = entries(spec['no-gos'], (c) => c);

  const outside = outsideSystems(loaded);
  problems.outside = outsideProblems(loaded, outside);

  const model = {
    name: text(spec.solution) || 'unnamed-solution',
    isDraft: loaded.isDraft,
    presentationDraft: Boolean(loaded.presentationDraft),
    causes: loaded.causes ?? new Map(), // the finding each item was last changed because of
    spec,
    index,
    components,
    connections,
    constraints,
    noGos,
    requirements: [...requirements.values()],
    reqByKey: requirements,
    reqOwners,
    problems,
    // who runs each service's hosting, data and sign-in, as the plan says
    reliesOn: outside.roles.filter((r) => r.as),
    notes: [],
    notesByAnchor: new Map(),
    sections: [],
    summary: '',
  };
  model.connectionsByKey = new Map(connections.map((c) => [c.key, c]));
  model.componentsByKey = new Map(components.map((c) => [c.key, c]));
  model.drawable = keepConnection;
  resolvePresentation(model, loaded, tryRef);
  // Each map is laid out once, here, so its checks are known before the page
  // is drawn and the page can be drawn any number of times from it.
  model.sections.forEach((s) => s.blocks.forEach((b) => {
    if (b.type !== 'map') return;
    b.layout = layoutMap(model, b);
    checkMergedLabels(model, b);
  }));
  return model;
}

// Where a group's arrows to or from one component are drawn as one, the
// arrow shows one label; say so if the members' labels differ.
function checkMergedLabels(model, b) {
  for (const r of b.layout.routes) {
    if ((r.keys ?? []).length < 2) continue;
    const labels = r.keys.map((k) => b.labels[k] ?? '');
    if (new Set(labels).size < 2) continue;
    const frame = b.layout.frames.get(r.from) ?? b.layout.frames.get(r.to);
    const other = b.layout.frames.has(r.from) ? r.to : r.from;
    const shown = r.label ? `"${r.label}"` : 'no label';
    model.problems.other.push(`${b.ctx.where}: the arrows between group "${frame?.title ?? '?'}" and ${other} are drawn as one, but their labels differ (${r.keys.map((k, i) => `${k}: ${labels[i] ? `"${labels[i]}"` : 'none'}`).join(', ')}); it shows ${shown}`);
  }
}

// ---- The presentation ----------------------------------------------------

// The sum a rating of the item has to carry, or null when it can't be read.
function sumOf(loaded, type, key) {
  try {
    return itemSum(loaded, type, key);
  } catch (e) {
    if (e instanceof LoadError) return null;
    throw e;
  }
}

function resolvePresentation(model, loaded, tryRef) {
  const { presentation: pres, ratings } = loaded;
  const { problems } = model;
  const shown = { component: new Set(), requirement: new Set(), constraint: new Set(), 'no-gos': new Set() };
  const other = (msg) => problems.other.push(msg);
  // On a map or a flow, a name is a reference when it starts at a root of
  // spec/ or with this solution's name, or when it resolves; anything else,
  // dots and colons included ("Node.js"), names something outside the plan.
  const roots = ['solution-spec', 'requirements'];
  const isRefLike = (s) =>
    roots.some((r) => s === r || s.startsWith(`${r}.`)) ||
    (model.index.solution && s.startsWith(`${model.index.solution}:`)) ||
    resolveRef(s, model.index).ok;

  // {references} inside prose must resolve; backtick code is left alone.
  // Keys are gathered up front: prose may name a note that comes later.
  const noteKeys = new Set(toList(pres.notes).map((n) => text(obj(n).key)).filter(Boolean));
  const prose = (value, where) => {
    for (const t of String(value ?? '').matchAll(PROSE_TOKENS)) {
      if (t[2] === undefined) continue;
      const ref = t[2].trim();
      const key = noteRefKey(ref);
      if (key === null) tryRef(ref, where);
      else if (!noteKeys.has(key)) problems.unresolved.push({ where, ref, reason: `there is no note "${key}"` });
    }
  };
  model.summary = text(pres.summary);
  prose(pres.summary, 'summary');
  if (!model.summary) other('presentation: summary is missing');

  // Notes first, so blocks and entries can refer to them.
  const untraded = [];
  const untitled = [];
  toList(pres.notes).forEach((n, i) => {
    const where = `notes[${i}]`;
    if (!isObject(n)) return other(`${where} is not a mapping`);
    prose(n.text, `${where}.text`);
    const tradeoff = readTradeoff(n);
    if (isObject(n.alternative)) for (const part of ['text', 'gets', 'costs']) prose(n.alternative[part], `${where}.alternative.${part}`);
    else prose(n.alternative, `${where}.alternative`);
    prose(n['decided-in'], `${where}.decided-in`);
    for (const part of ['gets', 'costs']) prose(n[part], `${where}.${part}`);
    const note = { id: `note-${i + 1}`, key: text(n.key), kind: text(n.kind), title: text(n.title), text: text(n.text), decidedIn: text(n['decided-in']), tradeoff, alternative: tradeoff.alternative.text, level: n.level === undefined ? undefined : text(n.level), on: null, onRef: null };
    if (!note.key) other(`${where}: key is missing`);
    else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(note.key)) other(`${where}: key "${note.key}" is not kebab-case`);
    else if (model.notes.some((x) => x.key === note.key)) other(`${where}: key "${note.key}" is used by another note`);
    if (!NOTE_KINDS.includes(note.kind)) other(`${where}: unknown kind "${note.kind}"`);
    if (!note.text) other(`${where}: text is missing`);
    if (note.decidedIn && note.kind !== 'unresolved') other(`note "${note.key || where}": only an unresolved note is decided somewhere else (decided-in)`);
    const titleWords = note.title.split(/\s+/).filter(Boolean).length;
    if (!titleWords) untitled.push(note.key || where);
    else if (titleWords > TITLE_WORDS) other(`note "${note.key || where}": its title has ${titleWords} words, over ${TITLE_WORDS}`);
    else if (/(?:…|\.\.\.)$/.test(note.title)) other(`note "${note.key || where}": its title is cut off: write one that is whole`);
    if (note.kind === 'choice' && !note.alternative) other(`${where}: a choice needs an alternative`);
    // one written before choices said what they trade: named together below, once
    if (note.kind === 'choice' && note.alternative && !hasTradeoff(tradeoff)) untraded.push(note.key || where);
    else if (note.kind === 'choice' || hasTradeoff(tradeoff)) for (const p of tradeoffProblems(note.text, tradeoff)) if (p !== 'alternative is missing') other(`note "${note.key || where}": ${p}`);
    if (n.on !== undefined && n.on !== null) {
      note.onRef = String(n.on);
      note.on = tryRef(n.on, `${where}.on`);
    }
    model.notes.push(note);
    if (note.on) {
      const k = anchorKey(note.on.anchor);
      if (!model.notesByAnchor.has(k)) model.notesByAnchor.set(k, []);
      model.notesByAnchor.get(k).push(note);
    }
  });

  if (untitled.length) other(`notes without a title: ${untitled.join(', ')}. Adding one to a note already accepted doesn't ask the person again`);
  if (untraded.length) other(`choices that don't say what the person gets and what it costs them (gets, costs, and the same for the alternative): ${untraded.join(', ')}. Rewrite those still undecided`);

  // Attention: item levels come from the ratings file (review/attention.json).
  // An entry with `item` rates one line of a component's owns or does-not
  // instead, and nothing else: high flags it, low marks it routine.
  for (const c of model.components) {
    c.flaggedLines = [];
    c.lowLines = [];
  }
  const flagLine = (a, where) => {
    const wrong = (msg) => problems.attention.push(`${where} (${a.on}): ${msg}`);
    const level = text(a.level);
    const why = text(a.why);
    const line = text(a.item);
    prose(a.why, `${where}.why`);
    const res = tryRef(a.on, `${where}.on`);
    if (!res) return;
    const [, section, key, field, ...rest] = res.path;
    if (section !== 'components' || !LINE_FIELDS.includes(field) || rest.length) return wrong('item only goes with an on that ends in owns or does-not');
    if (level !== 'high' && level !== 'low') return wrong(`a single line can only be rated high or low, not "${level}"`);
    if (level === 'high' && !why) wrong('a high entry needs a why');
    const c = model.componentsByKey.get(key);
    if (!toList(c[field]).some((x) => text(x) === line)) return wrong(`no line of ${field} reads "${line}"; the line was probably reworded`);
    const same = (f) => f.field === field && f.line === line;
    const [list, opposite] = level === 'high' ? [c.flaggedLines, c.lowLines] : [c.lowLines, c.flaggedLines];
    if (list.some(same)) return wrong(`the line "${line}" is flagged twice`);
    const clash = opposite.findIndex(same);
    if (clash >= 0) {
      wrong(`the line "${line}" is rated both high and low; it is shown as high`);
      // high wins whichever comes first, so a mistake never plays a line down
      if (level === 'low') return;
      opposite.splice(clash, 1);
    }
    list.push({ field, line, why });
  };
  toList(pres.attention).forEach((a, i) => {
    const where = `attention[${i}]`;
    if (!isObject(a)) return other(`${where} is not a mapping`);
    if (a.item !== undefined) return flagLine(a, where);
    problems.attention.push(`${where} (${a.on}): item levels come from review/attention.json, not the presentation; remove this entry`);
  });
  // Item levels come from the ratings file; an unrated item is normal. A Skip
  // made of another text counts for nothing. A higher level stays, so that
  // rewording an item never takes it, or its cases, off the reviewer.
  let outdated = 0;
  const ratedLevel = (type, key) => {
    const rated = ratings?.items?.[itemPath(type, key).join('.')];
    const lvl = PAGE_LEVEL[rated?.level];
    if (!lvl || rated.of === sumOf(loaded, type, key)) return lvl;
    outdated += 1;
    return lvl === 'low' ? 'normal' : lvl;
  };
  const levelOf = (type, key) => {
    const lvl = ratedLevel(type, key);
    return lvl ? { lvl, why: '' } : { lvl: 'normal', why: '' };
  };
  for (const c of model.components) Object.assign(c, levelOf('component', c.key));
  for (const r of model.requirements) Object.assign(r, levelOf('requirement', r.key));
  for (const c of model.connections) Object.assign(c, levelOf('connection', c.key));
  for (const c of model.constraints) Object.assign(c, levelOf('constraint', c.key));
  for (const c of model.noGos) Object.assign(c, levelOf('no-go', c.key));
  for (const n of model.notes) {
    // a note takes the rater's level like any item; one the presentation
    // gives is used only until the rater has rated it
    const rated = n.key && ratings?.items?.[itemPath('note', n.key).join('.')];
    n.lvl = (n.key && ratedLevel('note', n.key)) || (NOTE_LEVELS.includes(n.level) ? n.level : 'normal');
    if (n.level !== undefined) problems.attention.push(`notes: ${n.key || n.id}'s level comes from review/attention.json (${itemPath('note', n.key).join('.')}), not the presentation; ${rated ? 'remove it' : 'have the rater rate it, then remove it'}`);
    // nothing on this page to weigh or answer, so nothing to look at
    if (n.decidedIn && ['maybe', 'review'].includes(rated?.level)) problems.attention.push(`notes: ${n.key || n.id} is decided somewhere else (decided-in) but rated ${rated.level}; have the rater rate it again`);
    if (n.level !== undefined && !NOTE_LEVELS.includes(n.level)) other(`notes: ${n.id} has level "${n.level}" (high or low)`);
  }
  if (outdated) problems.attention.push(`${outdated === 1 ? 'one rating was' : `${outdated} ratings were`} made of another text than the plan has now, so a Skip among them doesn't count: run unrated-items.mjs, and have what it lists rated`);
  {
    const all = [...model.components, ...model.requirements, ...model.connections, ...model.constraints, ...model.noGos, ...model.notes];
    // a flagged line costs the reader attention like any other high item
    const lines = model.components.reduce((n, c) => n + c.flaggedLines.length, 0);
    const high = all.filter((x) => x.lvl === 'high').length + lines;
    if (all.length && high > all.length / 5) {
      const counted = lines ? ` (counting ${lines} flagged ${lines === 1 ? 'line' : 'lines'})` : '';
      problems.attention.push(`${high} of ${all.length} items are rated Look, more than one in five; aim for about one in seven${counted}`);
    }
  }

  const story = Array.isArray(pres.story) ? pres.story : [];
  if (!Array.isArray(pres.story)) other('presentation: story is missing or not a list');

  story.forEach((sec, si) => {
    const section = obj(sec);
    const view = { title: text(section.title) || `Section ${si + 1}`, key: text(section.key), text: text(section.text), blocks: [] };
    if (!text(section.title)) other(`story[${si}] has no title`);
    if (view.key && !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(view.key)) other(`story[${si}]: key "${view.key}" is not kebab-case`);
    else if (view.key && model.sections.some((x) => x.key === view.key)) other(`story[${si}]: key "${view.key}" is used by another section`);
    prose(section.text, `story[${si}] "${view.title}", text`);
    toList(section.blocks).forEach((b, bi) => {
      const block = obj(b);
      const type = text(block.block);
      const where = `story[${si}] "${view.title}", block ${bi + 1} (${type || 'no type'})`;
      if (!BLOCK_TYPES.includes(type)) return other(`${where}: unknown block type`);
      const one = (ref, w, expect) => tryRef(ref, `${where}, ${w}`, { expect });
      const keys = (refs, w, expect) =>
        toList(refs).map((r) => one(r, w, expect)).filter(Boolean).map((r) => r.anchor.key);
      prose(block.caption, `${where}, caption`);
      const rb = { type, caption: text(block.caption), ctx: { si, bi, where } };
      switch (type) {
        case 'facts':
          rb.fields = toList(block.fields).map(String).filter((f) => {
            if (FACT_FIELDS.includes(f)) return true;
            other(`${where}: unknown fact field "${f}"`);
            return false;
          });
          break;
        case 'map': {
          // A thing on the map is a component reference or a plain name for
          // something outside the plan. Both get an id the layout can use.
          const thing = (v, w) => {
            const s = text(v);
            if (!s) return null;
            if (isRefLike(s)) {
              const r = one(s, w, 'component');
              return r ? { id: r.anchor.key, key: r.anchor.key } : null;
            }
            return { id: `outside:${s}`, name: s, outside: true };
          };
          const seenIds = new Set();
          rb.layers = toList(block.layers).map((row, ri) =>
            toList(row).map((c, ci) => {
              if (c === null || c === undefined || c === '~') return { empty: true, span: 1 };
              const cell = isObject(c) ? c : { item: c };
              let span = cell.span === undefined ? 1 : cell.span;
              if (!Number.isInteger(span) || span < 1) {
                other(`${where}: row ${ri + 1}, cell ${ci + 1} has an invalid span (${JSON.stringify(cell.span)})`);
                span = 1;
              }
              const t = thing(cell.item, `layers row ${ri + 1}`);
              if (!t) return { empty: true, span };
              if (seenIds.has(t.id)) {
                other(`${where}: ${t.name ?? t.key} is on the map more than once, so its boxes would overlap`);
                return { empty: true, span };
              }
              seenIds.add(t.id);
              return { ...t, span };
            }),
          );
          if (block.kind !== undefined && text(block.kind) !== 'states') other(`${where}: kind "${text(block.kind)}" is not known; the only one is states`);
          rb.states = text(block.kind) === 'states';
          rb.highlight = keys(block.highlight, 'highlight', 'component');
          rb.subtitles = new Map();
          for (const [ref, sub] of Object.entries(obj(block.subtitles))) {
            const t = thing(ref, 'subtitles');
            if (t) rb.subtitles.set(t.id, text(sub));
          }
          rb.arrows = toList(block.arrows).map((a, i) => {
            const aa = obj(a);
            for (const k of Object.keys(aa)) if (!['from', 'to', 'label', 'both'].includes(k)) other(`${where}: arrows[${i}] has an unknown field "${k}" (a comma inside a flow mapping splits it)`);
            const from = thing(aa.from, `arrows[${i}].from`);
            const to = thing(aa.to, `arrows[${i}].to`);
            if (from && !seenIds.has(from.id)) other(`${where}: arrows[${i}] starts at something that is not on the map`);
            if (to && !seenIds.has(to.id)) other(`${where}: arrows[${i}] ends at something that is not on the map`);
            // drawing it would show a connection the spec does not have
            if (from?.key && to?.key) {
              other(`${where}: arrows[${i}] joins two components (${from.key} to ${to.key}); connections between components come from the spec, so it is not drawn`);
              return null;
            }
            return from && to ? { key: `arrow-${i + 1}`, from: from.id, to: to.id, label: text(aa.label), ...(aa.both === true ? { both: true } : {}) } : null;
          }).filter(Boolean);
          rb.groups = toList(block.groups).map((g, i) => {
            const gg = obj(g);
            if (!text(gg.title)) other(`${where}: group ${i + 1} has no title`);
            return { title: text(gg.title) || `Group ${i + 1}`, items: keys(gg.items, `groups[${i}].items`, 'component') };
          });
          const rowOf = new Map();
          rb.layers.forEach((row, r) => row.forEach((c) => c.id && rowOf.set(c.id, r)));
          for (const g of rb.groups) {
            const rowsOf = g.items.map((k) => rowOf.get(k));
            if (rowsOf.some((r) => r === undefined) || new Set(rowsOf).size > 1) {
              other(`${where}: group "${g.title}" needs all its items in layers, in one row`);
            } else if (g.items.length) {
              // the frame spans first to last member, so anything between looks like a member
              const row = rb.layers[rowsOf[0]];
              const at = g.items.map((k) => row.findIndex((c) => c.id === k));
              const inside = row.slice(Math.min(...at), Math.max(...at) + 1).filter((c) => c.id && !g.items.includes(c.id));
              if (inside.length) other(`${where}: group "${g.title}" has ${inside.map((c) => c.name ?? c.key).join(', ')} between its members, inside its frame`);
            }
          }
          rb.labels = {};
          for (const [ref, label] of Object.entries(obj(block.labels))) {
            const r = one(ref, 'labels', 'connection');
            if (r) rb.labels[r.anchor.key] = text(label);
          }
          rb.layers.flat().forEach((c) => c.key && shown.component.add(c.key));
          checkUpward(model, rb, view.title);
          break;
        }
        case 'flow': {
          const party = (v, w) => {
            const s = text(v);
            if (isRefLike(s)) {
              const r = one(s, w, 'component');
              return r ? { component: r.anchor.key } : { name: s };
            }
            return { name: s };
          };
          rb.steps = toList(block.steps).map((s) => {
            const st = obj(s);
            const step = { from: party(st.from, 'from'), to: party(st.to, 'to'), label: text(st.label) };
            for (const p of [step.from, step.to]) if (p.component) shown.component.add(p.component);
            return step;
          });
          break;
        }
        case 'decision':
          // a list or a mapping where words belong is reported, not drawn as what it converts to
          const words = (v, what) => {
            if (v !== null && typeof v === 'object') return other(`${where}: ${what} is not plain text; put it in quotes`), '';
            return text(v);
          };
          rb.questions = Object.entries(obj(block.questions)).map(([id, x]) => {
            const q = obj(x);
            for (const k of Object.keys(q)) if (!['ask', 'yes', 'no'].includes(k)) other(`${where}: "${id}" has an unknown field "${k}" (a comma inside a flow mapping splits it; put the text in quotes)`);
            return { id, ask: words(q.ask, `the ask of "${id}"`), yes: words(q.yes, `the yes of "${id}"`), no: words(q.no, `the no of "${id}"`) };
          });
          rb.outcomes = Object.entries(obj(block.outcomes)).map(([id, x]) => ({ id, text: words(x, `outcome "${id}"`) }));
          for (const x of rb.questions) if (!x.ask) other(`${where}: "${x.id}" has no ask`);
          for (const x of rb.outcomes) if (!x.text) other(`${where}: outcome "${x.id}" says nothing`);
          // a key that is a number would be read before the others, whatever the order in the file
          for (const { id } of [...rb.questions, ...rb.outcomes]) if (/^\d+$/.test(id)) other(`${where}: the key "${id}" is only digits; give it a name`);
          for (const p of decisionProblems(rb)) other(`${where}: ${p.text}`);
          break;
        case 'components':
          rb.items = keys(block.items, 'items', 'component');
          rb.items.forEach((k) => {
            shown.component.add(k);
            model.componentsByKey.get(k).requirementKeys.forEach((r) => shown.requirement.add(r));
          });
          break;
        case 'requirements':
          rb.items = keys(block.items, 'items', 'requirement');
          rb.items.forEach((k) => shown.requirement.add(k));
          break;
        case 'constraints':
        case 'no-gos': {
          const all = type === 'constraints' ? model.constraints : model.noGos;
          rb.items = block.items === undefined ? all.map((e) => e.key) : keys(block.items, 'items', SECTIONS[type === 'constraints' ? 'constraints' : 'no-gos']);
          rb.items.forEach((k) => shown[type === 'constraints' ? 'constraint' : 'no-gos'].add(k));
          break;
        }
        case 'order':
          rb.steps = toList(block.steps).map((s, i) => {
            const st = obj(s);
            const comps = keys(st.components, `steps[${i}].components`, 'component');
            comps.forEach((k) => shown.component.add(k));
            prose(st.text, `${where}, steps[${i}].text`); // the page renders it as prose
            return { title: text(st.title), text: text(st.text), components: comps };
          });
          break;
        case 'notes': {
          const kinds = toList(block.kinds).map(String);
          for (const k of kinds) if (!NOTE_KINDS.includes(k)) other(`${where}: unknown note kind "${k}"`);
          const on = block.on === undefined ? [] : toList(block.on).map((r) => one(r, 'on')).filter(Boolean);
          const anyOn = block.on !== undefined;
          if (block.remaining !== undefined && typeof block.remaining !== 'boolean') other(`${where}: remaining must be true or false`);
          rb.kinds = kinds;
          rb.onRefs = toList(block.on).map(String);
          rb.remaining = block.remaining === true;
          rb.onPaths = on.map((o) => o.path);
          // which notes this block shows is settled below, once every note's place is known
          rb.matches = model.notes.filter(
            (n) =>
              (!kinds.length || kinds.includes(n.kind)) &&
              (!anyOn || (n.on && on.some((o) => pathStartsWith(n.on.path, o.path)))),
          );
          break;
        }
      }
      view.blocks.push(rb);
    });
    model.sections.push(view);
  });

  placeNotes(model);
  for (const n of model.notes) {
    if (!n.placedAt && !model.sections.some((s) => s.blocks.some((b) => b.type === 'notes' && b.notes.includes(n)))) {
      problems.uncollected.push({ note: n });
    }
  }
  const miss = (items, type, label, set) => {
    for (const e of items) if (!set.has(e.key)) problems.unshown.push({ type, key: e.key, label });
  };
  miss(model.components, 'component', 'component', shown.component);
  miss(model.requirements, 'requirement', 'requirement', shown.requirement);
  miss(model.constraints, 'constraint', 'constraint', shown.constraint);
  miss(model.noGos, 'no-go', 'no-go', shown['no-gos']);
}

// Whether a block shows a note's item in full, so the note can follow it.
// Notes on a section, a group, a top-level field or the whole spec have no
// one block that shows them, and are left to notes blocks.
function showsInFull(model, b, anchor) {
  const has = (k) => (b.items ?? []).includes(k);
  switch (anchor.type) {
    case 'component': return b.type === 'components' && has(anchor.key);
    case 'requirement': return b.type === 'requirements' && has(anchor.key);
    case 'constraint': return b.type === 'constraints' && has(anchor.key);
    case 'no-go': return b.type === 'no-gos' && has(anchor.key);
    case 'connection': {
      const c = model.connectionsByKey.get(anchor.key);
      return b.type === 'components' && Boolean(c) && (has(c.fromKey) || has(c.toKey));
    }
    default: return false;
  }
}

const samePath = (a, b) => a.length === b.length && pathStartsWith(a, b);

// Puts each note after the first block that shows its item in full
// (`b.placed`, `n.placedAt`), then settles what each notes block shows: its
// matches, less any note placed earlier unless the block names that note's
// own target; with `remaining`, only notes placed nowhere and not shown by
// an earlier notes block. `model.noteHome` is where each note first appears.
function placeNotes(model) {
  const blocks = model.sections.flatMap((s, si) => s.blocks.map((b, bi) => ({ b, id: `s${si + 1}-b${bi + 1}` })));
  for (const { b } of blocks) if (b.type !== 'notes') b.placed = [];
  for (const n of model.notes) {
    if (!n.on) continue;
    const hit = blocks.find(({ b }) => b.type !== 'notes' && showsInFull(model, b, n.on.anchor));
    if (!hit) continue;
    hit.b.placed.push(n);
    n.placedAt = `${hit.id}-notes`;
  }
  model.noteHome = new Map();
  const home = (n, id) => { if (!model.noteHome.has(n.id)) model.noteHome.set(n.id, id); };
  const shown = new Set();
  const placedSoFar = new Set();
  for (const { b, id } of blocks) {
    if (b.type !== 'notes') {
      for (const n of b.placed) { shown.add(n.id); placedSoFar.add(n.id); home(n, `${id}-notes`); }
      continue;
    }
    const named = (n) => n.on && b.onPaths.some((p) => samePath(p, n.on.path));
    b.notes = b.remaining
      ? b.matches.filter((n) => !n.placedAt && !shown.has(n.id))
      : b.matches.filter((n) => !placedSoFar.has(n.id) || named(n));
    for (const n of b.notes) { shown.add(n.id); home(n, id); }
  }
}

function checkUpward(model, mapBlock, sectionTitle) {
  const pos = new Map();
  mapBlock.layers.forEach((row, r) => row.forEach((c) => c.key && !pos.has(c.key) && pos.set(c.key, r)));
  for (const c of model.drawable) {
    if (pos.has(c.fromKey) && pos.has(c.toKey) && pos.get(c.fromKey) > pos.get(c.toKey)) {
      model.problems.upward.push({
        where: mapBlock.ctx.where,
        connection: c.key,
        from: c.fromKey,
        to: c.toKey,
        text: `connection ${c.key} (${c.fromKey} to ${c.toKey}) points upward on the map in "${sectionTitle}": ${c.fromKey} is in row ${pos.get(c.fromKey) + 1}, ${c.toKey} in row ${pos.get(c.toKey) + 1}`,
      });
    }
  }
}

// ---- Report --------------------------------------------------------------

export function problemLines(model) {
  const p = model.problems;
  const out = [];
  for (const u of p.unresolved) out.push(`Unresolved reference in ${u.where}: ${u.ref} (${u.reason})`);
  for (const u of p.upward) out.push(`Upward arrow: ${u.text}`);
  for (const u of p.uncollected) {
    out.push(`Note shown nowhere in the story (not after its item, not in a notes block): [${u.note.kind}] ${u.note.on ? `on ${u.note.onRef}: ` : ''}${noteTitle(u.note)}`);
  }
  for (const u of p.unshown) out.push(`Never shown in the story: ${u.label} ${u.key}`);
  for (const u of p.outside) out.push(`Outside system: ${u}`);
  for (const u of p.attention) out.push(`Attention: ${u}`);
  for (const o of p.other) out.push(`Problem: ${o}`);
  return out;
}

export const countsOf = (model) => {
  const byAction = Object.fromEntries(ACTIONS.map((a) => [a, model.components.filter((c) => c.action === a).length]));
  const byKind = Object.fromEntries(NOTE_KINDS.map((k) => [k, model.notes.filter((n) => n.kind === k).length]));
  const cases = model.requirements.reduce((n, r) => n + countCases(r.items), 0);
  return { byAction, byKind, cases };
};
