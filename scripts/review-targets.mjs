// What a reviewer's answer or question can point at, worked out from a
// model: notes (by key), spec items (by reference) and the walkthrough
// itself (by address). Used by the review server and its file formats.

import { anchorHref } from './links.mjs';
import { resolveRef } from './resolve.mjs';
import { plain } from './util.mjs';

// The spec items an entry can name with `on`, and their canonical reference.
const ITEM_TYPES = {
  component: (k) => `solution-spec.components.${k}`,
  connection: (k) => `solution-spec.connections.${k}`,
  constraint: (k) => `solution-spec.constraints.${k}`,
  'no-go': (k) => `solution-spec.no-gos.${k}`,
  requirement: (k) => `requirements.${k}`,
};

const slug = (s) =>
  String(s ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';

const short = (s, n = 80) => {
  const t = plain(s).replace(/\s+/g, ' ').trim();
  const first = /^(.+?[.!?])(\s|$)/.exec(t)?.[1] ?? t;
  return first.length > n ? `${first.slice(0, n - 3).trimEnd()}...` : first;
};

// Every target on the page. Section addresses use the section's key, else a
// slug of its title (a repeated slug gets -2, -3); a block's address is its
// section's plus its type and its position among blocks of that type, such
// as story.whole-shape.map-1.
export function targetsOf(m) {
  const notes = m.notes
    .filter((n) => n.key)
    .map((n) => ({ note: n.key, kind: n.kind, level: n.lvl, on: n.onRef ?? null, name: short(n.text), dom: n.id }));
  const items = [];
  for (const c of m.components) items.push(item('component', c.key));
  for (const r of m.requirements) items.push(item('requirement', r.key));
  for (const c of m.connections) items.push(item('connection', c.key));
  for (const c of m.constraints) items.push(item('constraint', c.key));
  for (const c of m.noGos) items.push(item('no-go', c.key));

  // `dom` is the element's id on the page; the summary has none, so it has a selector
  const walkthrough = [{ at: 'summary', name: 'Summary', dom: null, sel: '.top > .summary' }];
  const used = new Map();
  m.sections.forEach((s, si) => {
    let name = s.key || slug(s.title);
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    if (n > 1) name = `${name}-${n}`;
    const at = `story.${name}`;
    walkthrough.push({ at, section: s.title, name: s.title, dom: `section-${si + 1}` });
    const perType = new Map();
    s.blocks.forEach((b, bi) => {
      const k = (perType.get(b.type) ?? 0) + 1;
      perType.set(b.type, k);
      walkthrough.push({ at: `${at}.${b.type}-${k}`, section: s.title, block: b.type, name: b.caption ? short(b.caption) : `${b.type} ${k} in "${s.title}"`, dom: `s${si + 1}-b${bi + 1}` });
    });
  });
  return { notes, items, walkthrough };
}

function item(type, key) {
  return { on: ITEM_TYPES[type](key), type, key, name: key, dom: anchorHref({ type, key }).slice(1) };
}

// Finds what an entry points at. Returns { kind: 'note' | 'item' |
// 'walkthrough', target } or { error }. An entry names exactly one of
// note, on and at.
export function findTarget(m, targets, entry) {
  const named = ['note', 'on', 'at'].filter((f) => entry[f] !== undefined && entry[f] !== null);
  if (named.length !== 1) return { error: 'name exactly one of note, on and at' };
  const [field] = named;
  const value = entry[field];
  if (typeof value !== 'string' || !value.trim()) return { error: `${field} must be text` };
  if (field === 'note') {
    const t = targets.notes.find((n) => n.note === value);
    return t ? { kind: 'note', target: t } : { error: `there is no note "${value}"` };
  }
  if (field === 'at') {
    const t = targets.walkthrough.find((w) => w.at === value);
    return t ? { kind: 'walkthrough', target: t } : { error: `there is no part of the walkthrough at "${value}"` };
  }
  const r = resolveRef(value, m.index);
  if (!r.ok) return { error: `${value}: ${r.reason}` };
  if (!ITEM_TYPES[r.anchor.type] || r.anchor.key === undefined) {
    return { error: `${value} is not a component, requirement, connection, constraint or no-go` };
  }
  const t = targets.items.find((x) => x.type === r.anchor.type && x.key === r.anchor.key);
  return t ? { kind: 'item', target: t } : { error: `${value} is not on the page` };
}

// The address an entry is stored under, for matching entries to each other.
export const targetId = (e) => (e.note != null ? `note:${e.note}` : e.at != null ? `at:${e.at}` : `on:${e.on}`);
