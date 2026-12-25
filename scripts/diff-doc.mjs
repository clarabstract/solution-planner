// The "what changed" view of the doc page (doc-page.mjs): the planner's own
// comparison (diff-page.mjs's, compareModels and diff-explain.mjs) put in the
// shape review-viewer's view draws (src/ui/Changes.jsx, "A comparison" in its
// README), so the doc page needs no client script of its own.
//
// The tag stands for the same changes as on the classic page: each tagged
// thing's explain entries become the fields of its row ({ label: t, words,
// sub }). Items are tagged on their own entry (the classic id); what is gone
// is listed at the top; story sections, blocks, the summary and the facts are
// rows of their own; maps that would have shown a removed box or arrow are
// drawn again (cmp.maps). A note settled by the reviewer's verdict gets no row.

import { compareSources } from './diff-page.mjs';
import { anchorHref } from './links.mjs';
import { KIND_LABEL, kindTag } from './doc-page.mjs';
import { targetsOf } from './review-targets.mjs';
import { plain } from './util.mjs';

const ITEM_TYPES = ['component', 'requirement', 'connection', 'constraint', 'no-go', 'note'];
const REFERENCE = { component: 'reference-components', requirement: 'reference-requirements', connection: 'reference-connections', constraint: 'reference-constraints', 'no-go': 'reference-no-gos' };

// what the strip says of a row: its kind before it, its reason after it (the classic row's summary)
const said = (r, kind) => ({ kind, ...(r.summary && r.summary !== r.change ? { summary: r.summary } : {}) });

// the changed cases of a requirement row (diff-model.mjs's cases field), as the view draws them
function casesOf(r) {
  const f = (r.fields ?? []).find((x) => x.kind === 'cases');
  return (f?.cases ?? []).map((c) => ({
    change: c.change,
    label: c.label,
    ...(c.oldLabel ? { oldLabel: c.oldLabel } : {}),
    ...(c.description ? { description: c.description } : {}),
    ...(c.steps ? { steps: c.steps } : {}),
    ...(c.tables?.length ? { tables: c.tables } : {}),
  }));
}

// What a removed item was, for the page's preview of it. Its references are
// words: what they named may be gone too.
const lit = (v) => plain(v).replace(/\{/g, '{\uFEFF');
function whatWas({ type, old }) {
  const list = (label, values) => (values?.length ? [{ label, value: values.map(lit) }] : []);
  const note = type === 'note';
  const component = type === 'component' && old.kind ? kindTag(old) : null;
  const icon = note ? 'note' : type === 'component' ? component?.icon : type;
  const body = old.statement ?? old.purpose ?? old.text;
  return {
    kindSlug: type,
    ...(icon ? { tags: [{ icon, text: note ? KIND_LABEL[old.kind] ?? old.kind : component?.text, title: type }] } : {}),
    ...(body ? { body: lit(body) } : {}),
    fields: [
      ...(old.from ? [{ label: 'From', value: lit(old.from) }, { label: 'To', value: lit(old.to) }] : []),
      ...list('Uses', old.uses),
      ...list('Owns', old.owns),
      ...list('Does not', old['does-not']),
    ],
  };
}

// explain entries [{ t, words?, sub? }] as the fields of a row
const fieldsOf = (entries) => (entries ?? []).map((e) => ({ label: e.t, ...(e.words ? { words: e.words } : {}), ...(e.sub?.length ? { sub: e.sub } : {}) }));

// The section an item's entry is in: the reference part, or a note's home.
function sectionOf(model, type, key) {
  if (type !== 'note') return REFERENCE[type];
  const n = model.notes.find((x) => x.key === key);
  const home = n && model.noteHome.get(n.id);
  const si = home ? /^s(\d+)-/.exec(home)?.[1] : null;
  return si ? targetsOf(model).walkthrough.find((w) => w.dom === `section-${si}`)?.at ?? null : 'checks';
}

function domOf(model, type, key) {
  if (type !== 'note') return anchorHref({ type, key }).slice(1);
  return model.notes.find((x) => x.key === key)?.id ?? null;
}

// The comparison `cmp` (diff-page.mjs's buildComparison) against `model`, the
// plan as it is now, in review-viewer's shape.
export function toDocComparison(cmp, model) {
  const explain = cmp.explain ?? {};
  const items = [];
  const gone = [];
  const sections = [];
  const blocks = [];
  const walk = new Map(targetsOf(model).walkthrough.map((w) => [w.dom ?? 'summary', w]));
  for (const r of cmp.rows) {
    if (r.settled) continue;
    if (ITEM_TYPES.includes(r.type)) {
      const row = { key: `${r.type}:${r.key}`, section: sectionOf(model, r.type, r.key), title: r.type === 'note' ? r.label : r.key, code: r.type !== 'note', ...said(r, r.type) };
      if (r.change === 'removed') gone.push({ ...row, ...(r.old ? { was: whatWas(r) } : {}) });
      else {
        const cases = r.change === 'changed' ? casesOf(r) : [];
        items.push({ ...row, dom: domOf(model, r.type, r.key), change: r.change, fields: fieldsOf(explain[`${r.type}:${r.key}`]), ...(cases.length ? { cases } : {}) });
      }
    } else if (r.type === 'field') {
      // a fact: on the first facts block that shows it
      let dom = null;
      model.sections.forEach((s, si) => s.blocks.forEach((b, bi) => { if (!dom && b.type === 'facts' && b.fields.includes(r.key)) dom = `s${si + 1}-b${bi + 1}`; }));
      blocks.push({ key: `field:${r.key}`, dom, title: r.key[0].toUpperCase() + r.key.slice(1), change: r.change, fields: fieldsOf(explain[`field:${r.key}`]), ...said(r, 'field') });
    } else if (r.type === 'story') {
      const fields = fieldsOf(explain[`story:${r.key}`]);
      if (r.key === 'summary') blocks.push({ key: 'summary', dom: 'top', title: 'Summary', change: r.change, fields, ...said(r, 'story') });
      else if (r.key === 'order' && r.label === 'Story') blocks.push({ key: 'story-order', dom: null, title: 'The order of the sections', change: r.change, fields, ...said(r, 'story') });
      else {
        const dom = r.change === 'removed' ? null : r.href.slice(1);
        const title = r.change === 'removed' ? r.old?.title : model.sections[Number(/^section-(\d+)$/.exec(dom)?.[1]) - 1]?.title;
        sections.push({ key: r.key, dom, title: title ?? r.label, change: r.change, fields, ...said(r, 'story') });
      }
    }
  }
  for (const [dom, mark] of Object.entries(cmp.blocks ?? {})) {
    // a block that only shows a changed item is left to the item's tag
    if (mark.change !== 'added' && mark.change !== 'changed') continue;
    const steps = Object.keys(explain).filter((k) => k.startsWith(`step:${dom}:`)).sort((a, b) => Number(a.split(':')[2]) - Number(b.split(':')[2]));
    const fields = fieldsOf(explain[`block:${dom}`]);
    if (steps.length) fields.push({ label: 'steps', sub: steps.map((k) => ({ t: `step ${Number(k.split(':')[2]) + 1}`, sub: explain[k] })) });
    blocks.push({ key: dom, dom, title: walk.get(dom)?.name ?? null, change: mark.change, fields, kind: 'story' });
  }
  const n = (c) => items.filter((r) => r.change === c).length;
  const notice = [cmp.notice, ...(cmp.problems ?? [])].filter(Boolean).join(' ');
  return {
    items,
    gone,
    sections,
    blocks,
    maps: cmp.maps ?? {},
    // the tally in words, as the planner counts it (story changes too)
    counts: { added: n('added'), changed: n('changed'), removed: gone.length, ...(typeof cmp.counts === 'string' && cmp.counts ? { text: cmp.counts } : {}) },
    ...(cmp.source ? { source: cmp.source } : {}),
    ...(notice ? { notice } : {}),
  };
}

// The doc page's comparison for a source (the adapter's compare).
export async function buildDocComparison(dir, sourceId, reader = undefined) {
  const { cmp, newModel } = await compareSources(dir, sourceId, reader);
  return toDocComparison(cmp, newModel);
}
