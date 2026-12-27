// What a tag in the "what changed" view says when it's opened, and the ghost
// lines left where something was taken out. diff-model.mjs decides what
// changed; this only puts it into words.
//
// An entry is { t, words?, sub? }: one stated change, with a word diff of the
// prose it's about, or the entries under it.

import { seqDiff, similarity, wordDiff } from 'review-viewer/diff-text.mjs';
import { noteTitle, plain, plural, shortRef, toList } from './util.mjs';

export { shortRef };

const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const readable = (v) => norm(plain(v));

export const excerpt = (v, max = 7) => {
  const words = readable(v).split(' ').filter(Boolean);
  return words.length > max ? `${words.slice(0, max).join(' ').replace(/[.,;:!?]+$/, '')}…` : words.join(' ');
};

const quoted = (v) => `“${shortRef(v)}”`;

// A word diff with long unchanged stretches cut to their ends.
export function trimWords(words, keep = 6) {
  return words.map(([op, t], i) => {
    if (op !== '=') return [op, t];
    const w = t.split(' ');
    if (w.length <= keep * 2 + 1) return [op, t];
    const head = i === 0 ? [] : w.slice(0, keep);
    const tail = i === words.length - 1 ? [] : w.slice(-keep);
    return [op, [...head, '…', ...tail].join(' ')];
  });
}

function textEntry(label, a, b) {
  if (norm(a) === norm(b)) return null;
  if (!norm(a)) return { t: `${label} added: ${norm(b)}` };
  if (!norm(b)) return { t: `${label} removed: ${norm(a)}` };
  return { t: `${label} reworded`, words: trimWords(wordDiff(a, b)) };
}

// Added, removed and reordered, for two lists of names.
function listEntries(noun, a, b) {
  const out = [];
  for (const x of b.filter((v) => !a.includes(v))) out.push({ t: `${noun} added: ${shortRef(x)}` });
  for (const x of a.filter((v) => !b.includes(v))) out.push({ t: `${noun} removed: ${shortRef(x)}` });
  if (!out.length && a.join('\n') !== b.join('\n')) out.push({ t: `${noun}s reordered` });
  return out;
}

// ---- Items -------------------------------------------------------------------

const NOUN = { field: 'field', component: 'component', requirement: 'requirement', connection: 'connection', constraint: 'constraint', 'no-go': 'no-go', note: 'note' };

export function caseEntry(c) {
  const parts = [];
  if (c.change === 'changed') {
    if (c.oldLabel) parts.push(`was ${c.oldLabel}`);
    const ops = (list, op) => list.filter(([o]) => o === op).length;
    if (c.steps) parts.push([ops(c.steps, '+') && `${plural(ops(c.steps, '+'), 'step line')} added`, ops(c.steps, '-') && `${ops(c.steps, '-')} removed`].filter(Boolean).join(', '));
    if (c.tables) parts.push(`table rows changed (${c.tables.map((t) => t.label).join(', ')})`);
    if (c.description) parts.push('description reworded');
    if (c.rule) parts.push(`moved from ${c.rule.old || 'no rule'} to ${c.rule.new || 'no rule'}`);
    if (c.tags) parts.push(`tags ${c.tags.old.join(' ') || 'none'} → ${c.tags.new.join(' ') || 'none'}`);
  }
  return { t: `case ${c.change}: ${c.label}${parts.length ? ` (${parts.join('; ')})` : ''}` };
}

function fieldEntries(f) {
  switch (f.kind) {
    case 'text': return [{ t: `${f.label} ${f.old ? (f.new ? 'reworded' : 'removed') : 'added'}`, words: trimWords(f.words) }];
    case 'list':
      if (f.reordered) return [{ t: `${f.label}: reordered` }];
      return [...f.added.map((x) => ({ t: `${f.label}: added ${quoted(x)}` })), ...f.removed.map((x) => ({ t: `${f.label}: removed ${quoted(x)}` }))];
    case 'flags': return f.lines.map((t) => ({ t }));
    case 'cases': {
      const out = f.cases.map(caseEntry);
      if (f.background) out.push({ t: 'background steps changed' });
      if (f.reordered) out.push({ t: 'cases reordered' });
      return out;
    }
    default: return [{ t: `${f.label}: ${shortRef(f.old) || 'none'} → ${shortRef(f.new) || 'none'}` }];
  }
}

const saidBy = (o) => o?.statement ?? o?.purpose ?? o?.text ?? (o?.from ? `${o.from} to ${o.to}` : '');

// `now` is the item as it is, for an added one.
export function rowEntries(row, now) {
  if (row.change === 'changed') return row.fields.flatMap(fieldEntries);
  const noun = row.type === 'note' ? `${(row.old ?? now)?.kind ?? ''} note`.trim() : NOUN[row.type] ?? row.type;
  const was = saidBy(row.change === 'removed' ? row.old : now);
  const out = [{ t: row.change === 'added' ? `new ${noun}, not in the old version` : `${noun} removed` }];
  if (was) out.push({ t: `${row.change === 'added' ? 'it says' : 'it said'}: ${readable(was)}` });
  if (row.renamed) out.push({ t: row.renamed.from ? `possibly renamed from ${row.renamed.from}` : `possibly renamed to ${row.renamed.to}` });
  return out;
}

// ---- Story blocks ----------------------------------------------------------------

const cellName = (c) => c.key ?? c.name;
const partyName = (p) => shortRef(p);

export const flowSteps = (raw) => toList(raw?.steps).map((s) => (s && typeof s === 'object'
  ? { from: partyName(s.from), to: partyName(s.to), label: norm(s.label) }
  : { from: '', to: '', label: String(s) }));
export const stepText = (s) => `${s.from} → ${s.to}: ${s.label}`;

// What a decision chart says, by key: each question with where its answers
// go, and each outcome, both ends named by what they say.
export function decisionLines(v) {
  const questions = v?.questions ?? [];
  const outcomes = v?.outcomes ?? [];
  const said = new Map([...questions.map((q) => [q.id, q.ask]), ...outcomes.map((o) => [o.id, o.text])]);
  const to = (id) => said.get(id) || id || 'nowhere';
  return new Map([
    ...questions.map((q) => [q.id, { noun: 'question', text: q.ask, yes: q.yes, no: q.no, line: `${q.ask} yes: ${to(q.yes)}; no: ${to(q.no)}` }]),
    ...outcomes.map((o) => [o.id, { noun: 'outcome', text: o.text, line: o.text }]),
  ]);
}

// Which question or outcome of the old chart each one of the new is, by key:
// the same key, else one that says exactly the same under another.
export function samePlaces(p, q) {
  const same = new Map();
  for (const [id, x] of p) if (q.get(id)?.noun === x.noun) same.set(id, id);
  const taken = new Set(same.values());
  for (const [id, x] of p) {
    if (same.has(id)) continue;
    const now = [...q].find(([k, y]) => !taken.has(k) && y.noun === x.noun && y.text === x.text)?.[0];
    if (now === undefined) continue;
    same.set(id, now);
    taken.add(now);
  }
  return same;
}

// Which steps of a flow are new and which gone, and which of the new ones are
// a gone one reworded: between the same two, and enough alike. Each gone step
// is paired at most once, with the new one most like it.
const REWORDED_AT = 0.3;
export function flowChanges(before, now) {
  const added = [];
  const removed = [];
  let i = 0;
  let k = 0;
  for (const [op] of seqDiff(before.map(stepText), now.map(stepText))) {
    if (op === '-') removed.push(before[i]);
    if (op === '+') added.push({ at: k, step: now[k], was: null });
    if (op !== '+') i += 1;
    if (op !== '-') k += 1;
  }
  const pairs = [];
  for (const a of added) {
    for (const r of removed) {
      const s = r.from === a.step.from && r.to === a.step.to ? similarity(r.label, a.step.label) : 0;
      if (s >= REWORDED_AT) pairs.push({ a, r, s });
    }
  }
  const used = new Set();
  for (const { a, r } of pairs.sort((x, y) => y.s - x.s)) {
    if (a.was || used.has(r)) continue;
    a.was = r;
    used.add(r);
  }
  return { added, removed };
}

const ITEM_NOUN = { components: 'component', requirements: 'requirement', constraints: 'constraint', 'no-gos': 'no-go' };
export const itemNoun = (type) => ITEM_NOUN[type];

const notesShown = (b) => (b?.notes ?? []).map((n) => n.key || n.text);
const noteName = (b, key) => {
  const n = b.notes.find((x) => (x.key || x.text) === key);
  return n ? `${n.kind} note “${noteTitle(n)}”` : key;
};

// The stated differences between two blocks of one type. `old` and `now` are
// { raw, view }: as written in the presentation, and as resolved by the model.
// `skip` holds the keys of settled notes, which aren't differences to weigh.
export function blockEntries(old, now, { skip = new Set() } = {}) {
  const out = [];
  const a = old.view ?? {};
  const b = now.view ?? {};
  const covered = new Set(['block']);
  const add = (keys, entries) => {
    const list = entries.filter(Boolean);
    if (!list.length) return;
    out.push(...list);
    for (const k of keys) covered.add(k);
  };
  add(['caption'], [textEntry('caption', old.raw.caption, now.raw.caption)]);
  const type = b.type ?? a.type;
  if (ITEM_NOUN[type]) add(['items'], listEntries(ITEM_NOUN[type], a.items ?? [], b.items ?? []));
  else if (type === 'facts') add(['fields'], listEntries('field', a.fields ?? [], b.fields ?? []));
  else if (type === 'map') {
    const cells = (v) => (v.layers ?? []).flat().filter((c) => !c.empty).map(cellName);
    const x = cells(a);
    const y = cells(b);
    const boxes = [
      ...y.filter((k) => !x.includes(k)).map((k) => ({ t: `box added: ${k}` })),
      ...x.filter((k) => !y.includes(k)).map((k) => ({ t: `box removed: ${k}` })),
    ];
    const grid = (v) => JSON.stringify((v.layers ?? []).map((r) => r.map((c) => (c.empty ? ['', c.span] : [cellName(c), c.span]))));
    if (!boxes.length && grid(a) !== grid(b)) boxes.push({ t: 'boxes rearranged' });
    add(['layers'], boxes);
    const pairs = (key, noun, mapOf) => {
      const p = mapOf(a);
      const q = mapOf(b);
      const list = [];
      for (const k of new Set([...p.keys(), ...q.keys()])) {
        if (p.get(k) === q.get(k)) continue;
        const name = shortRef(k).replace(/^outside:/, '');
        list.push({ t: !p.has(k) ? `${noun} added on ${name}: ${q.get(k)}` : !q.has(k) ? `${noun} removed from ${name}: ${p.get(k)}` : `${noun} on ${name}: ${p.get(k)} → ${q.get(k)}` });
      }
      add([key], list);
    };
    pairs('labels', 'arrow label', (v) => new Map(Object.entries(v.labels ?? {})));
    pairs('subtitles', 'subtitle', (v) => v.subtitles ?? new Map());
    add(['highlight'], listEntries('highlighted box', a.highlight ?? [], b.highlight ?? []));
    const end = (s) => shortRef(s).replace(/^outside:/, '');
    const arrows = (v) => (v.arrows ?? []).map((r) => `${end(r.from)} → ${end(r.to)}${r.label ? `: ${r.label}` : ''}`);
    add(['arrows'], listEntries('arrow', arrows(a), arrows(b)));
    const groups = (v) => new Map((v.groups ?? []).map((g) => [g.title, g.items]));
    const p = groups(a);
    const q = groups(b);
    const list = [];
    for (const t of new Set([...p.keys(), ...q.keys()])) {
      if (!p.has(t)) list.push({ t: `group added: ${t} (${q.get(t).join(', ')})` });
      else if (!q.has(t)) list.push({ t: `group removed: ${t} (${p.get(t).join(', ')})` });
      else list.push(...listEntries(`group “${t}” member`, p.get(t), q.get(t)));
    }
    add(['groups'], list);
  } else if (type === 'flow') {
    const x = flowSteps(old.raw);
    const y = flowSteps(now.raw);
    const { added, removed } = flowChanges(x, y);
    const reworded = new Set(added.map((s) => s.was).filter(Boolean));
    const list = [
      ...added.map(({ step, was }) => (was ? { t: `step reworded, ${step.from} → ${step.to}`, words: trimWords(wordDiff(was.label, step.label)) } : { t: `step added: ${stepText(step)}` })),
      ...removed.filter((st) => !reworded.has(st)).map((st) => ({ t: `step removed: ${stepText(st)}` })),
    ];
    if (!list.length && x.map(stepText).join('\n') !== y.map(stepText).join('\n')) list.push({ t: 'steps reordered' });
    add(['steps'], list);
  } else if (type === 'decision') {
    const p = decisionLines(a);
    const q = decisionLines(b);
    const to = (all, id) => all.get(id)?.text || id || 'nowhere';
    const list = [];
    const same = samePlaces(p, q);
    const was = new Map([...same].map(([o, n]) => [n, o]));
    for (const [id, x] of p) if (!same.has(id)) list.push({ t: `${x.noun} removed: ${x.line}` });
    for (const [id, y] of q) {
      const x = p.get(was.get(id));
      if (!x) {
        list.push({ t: `${y.noun} added: ${y.line}` });
        continue;
      }
      if (x.text !== y.text) list.push({ t: `${y.noun} reworded`, words: trimWords(wordDiff(x.text, y.text)) });
      for (const k of ['yes', 'no']) if ((same.get(x[k]) ?? x[k]) !== y[k]) list.push({ t: `“${y.text}” ${k}: ${to(p, x[k])} → ${to(q, y[k])}${to(p, x[k]) === to(q, y[k]) ? ' (another one that says the same)' : ''}` });
    }
    // the first question is where the chart starts
    const start = (v) => v.questions?.[0]?.id;
    if (start(b) && (same.get(start(a)) ?? start(a)) !== start(b)) list.push({ t: `now starts at “${to(q, start(b))}”` });
    if (!list.length && JSON.stringify([old.raw.questions, old.raw.outcomes]) !== JSON.stringify([now.raw.questions, now.raw.outcomes])) list.push({ t: 'only the keys or the order in the file changed; the chart says the same' });
    add(['questions', 'outcomes'], list);
  } else if (type === 'order') {
    const steps = (raw) => new Map(toList(raw.steps).map((s, i) => [norm(s?.title) || `step ${i + 1}`, s ?? {}]));
    const p = steps(old.raw);
    const q = steps(now.raw);
    const list = listEntries('step', [...p.keys()], [...q.keys()]);
    for (const [t, s] of q) {
      if (!p.has(t)) continue;
      const comps = (v) => toList(v.components).map(shortRef);
      const inner = [textEntry('text', p.get(t).text, s.text), ...listEntries('component', comps(p.get(t)), comps(s))].filter(Boolean);
      if (inner.length) list.push({ t: `step “${t}” changed`, sub: inner });
    }
    add(['steps'], list);
  } else if (type === 'notes') {
    const x = notesShown(a).filter((k) => !skip.has(k));
    const y = notesShown(b);
    add(['kinds', 'on', 'remaining'], [
      ...y.filter((k) => !x.includes(k)).map((k) => ({ t: `now shows ${noteName(b, k)}` })),
      ...x.filter((k) => !y.includes(k)).map((k) => ({ t: `no longer shows ${noteName(a, k)}` })),
    ]);
  }
  // whatever else differs in what was written is at least named
  const stable = (v) => JSON.stringify(v ?? null);
  for (const k of new Set([...Object.keys(old.raw), ...Object.keys(now.raw)])) {
    if (!covered.has(k) && stable(old.raw[k]) !== stable(now.raw[k])) out.push({ t: `“${k}” as written changed: ${shortRef(stable(old.raw[k]))} → ${shortRef(stable(now.raw[k]))}` });
  }
  return out;
}

// What a block held, for one that was added or removed. Plain lines.
export function blockContents({ raw, view }) {
  const v = view ?? {};
  const out = [];
  if (raw.caption) out.push(`caption: ${readable(raw.caption)}`);
  if (ITEM_NOUN[v.type]) out.push(...(v.items ?? []).map((k) => `${ITEM_NOUN[v.type]}: ${k}`));
  else if (v.type === 'facts') out.push(`fields: ${(v.fields ?? []).join(', ')}`);
  else if (v.type === 'map') out.push(`boxes: ${(v.layers ?? []).flat().filter((c) => !c.empty).map(cellName).join(', ')}`);
  else if (v.type === 'flow') out.push(...flowSteps(raw).map(stepText));
  else if (v.type === 'decision') out.push(...[...decisionLines(v).values()].map((x) => `${x.noun}: ${x.line}`));
  else if (v.type === 'order') out.push(...toList(raw.steps).map((s) => `${norm(s?.title)}: ${toList(s?.components).map(shortRef).join(', ')}`));
  else if (v.type === 'notes') out.push(...(v.notes ?? []).map((n) => `${n.kind} note: ${readable(n.text)}`));
  return out.length ? out : ['it was empty'];
}
