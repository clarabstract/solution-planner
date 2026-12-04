// What a reviewer's answer or question can point at, worked out from a
// model: notes (by key), spec items (by reference) and the walkthrough
// itself (by address). The planner adapter's targets(); see
// review-address.mjs for the shape and how an entry finds one.

import { anchorHref } from './links.mjs';
import { contentHash } from './review-files.mjs';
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
    .map((n) => ({
      note: n.key, kind: n.kind, level: n.lvl, on: n.onRef ?? null, name: short(n.text), dom: n.id,
      accepts: n.kind === 'unresolved' ? ['answer', 'comment'] : ['verdict', 'comment'],
      what: `a ${n.kind} note`,
      info: { kind: n.kind, ...(n.onRef ? { about: n.onRef } : {}) },
      // what a proposal on it was made against: rewording it makes the proposal stale
      wording: [n.kind, n.text, n.alternative ?? ''],
    }));
  const items = [];
  for (const c of m.components) items.push(item('component', c.key));
  for (const r of m.requirements) items.push({ ...item('requirement', r.key), reviewed: reviewedOf(r) });
  for (const c of m.connections) items.push(item('connection', c.key));
  for (const c of m.constraints) items.push(item('constraint', c.key));
  for (const c of m.noGos) items.push(item('no-go', c.key));

  // `dom` is the element's id on the page; the summary has none, so it has a selector
  const walk = (t) => ({ ...t, accepts: ['comment'], what: 'part of the walkthrough', info: { ...(t.section ? { section: t.section } : {}), ...(t.block ? { block: t.block } : {}) } });
  const walkthrough = [walk({ at: 'summary', name: 'Summary', dom: null, sel: '.top > .summary' })];
  const used = new Map();
  m.sections.forEach((s, si) => {
    let name = s.key || slug(s.title);
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    if (n > 1) name = `${name}-${n}`;
    const at = `story.${name}`;
    walkthrough.push(walk({ at, section: s.title, name: s.title, dom: `section-${si + 1}` }));
    const perType = new Map();
    s.blocks.forEach((b, bi) => {
      const k = (perType.get(b.type) ?? 0) + 1;
      perType.set(b.type, k);
      walkthrough.push(walk({ at: `${at}.${b.type}-${k}`, section: s.title, block: b.type, name: b.caption ? short(b.caption) : `${b.type} ${k} in "${s.title}"`, dom: `s${si + 1}-b${bi + 1}` }));
    });
  });
  return { notes, items, walkthrough, resolve: (value) => resolveOn(m, value) };
}

function item(type, key) {
  return {
    on: ITEM_TYPES[type](key), type, key, name: key, dom: anchorHref({ type, key }).slice(1),
    accepts: type === 'requirement' ? ['cases', 'missing', 'comment'] : ['comment'],
    what: `a ${type}`,
    label: `${type} ${key}`,
  };
}

// A reference as a reviewer or an agent may write it, as the canonical `on`
// of the item it names.
function resolveOn(m, value) {
  const r = resolveRef(value, m.index);
  if (!r.ok) return { error: `${value}: ${r.reason}` };
  if (!ITEM_TYPES[r.anchor.type] || r.anchor.key === undefined) {
    return { error: `${value} is not a component, requirement, connection, constraint or no-go` };
  }
  return { on: ITEM_TYPES[r.anchor.type](r.anchor.key) };
}

// ---- What was reviewed ------------------------------------------------------
// A "cases: reviewed" tick is for the requirement as it read then: its title,
// statement, background and cases. Its tags and level are left out: rating it
// differently doesn't change what was read.
const reviewedOf = (r) => [r.title ?? '', r.statement ?? '', r.background ?? null, r.items ?? []];

// The hash a tick on requirement `on` records, or null when the model has no
// such requirement. `m` needs only its requirements.
export function casesHash(m, on) {
  const key = /^requirements\.(.+)$/.exec(String(on ?? ''))?.[1];
  const r = key ? m.requirements.find((x) => x.key === key) : null;
  return r ? contentHash(reviewedOf(r)) : null;
}

