// SVG drawing for the component map and the sequence flow. Where things go
// on the map is decided in map-layout.mjs.

import { NAME_LINE, fmt, layoutGrid, segmentCrossesBox, spreadVerticals } from './map-layout.mjs';
import { esc } from './util.mjs';

export { layoutGrid, segmentCrossesBox, spreadVerticals };

// A diagram scales down with its container until its text would drop below
// about 9px (the smallest text is 11px), and scrolls beyond that.
const MIN_SCALE = 0.82;
const sizeStyle = (w) => `max-width:${fmt(w)}px;min-width:${fmt(Math.min(w, w * MIN_SCALE))}px`;

function arrowHead(tip, from) {
  const dx = tip.x - from.x;
  const dy = tip.y - from.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const bx = tip.x - ux * 9;
  const by = tip.y - uy * 9;
  const pts = [tip, { x: bx - uy * 4.5, y: by + ux * 4.5 }, { x: bx + uy * 4.5, y: by - ux * 4.5 }];
  return `<polygon class="head" points="${pts.map((p) => `${fmt(p.x)},${fmt(p.y)}`).join(' ')}"/>`;
}

function boxShape(b, action, states) {
  const r = (x, y, w, h, rx, cls) => `<rect class="${cls}" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(w)}" height="${fmt(h)}" rx="${rx}"/>`;
  if (b.outside) return r(b.x, b.y, b.w, b.h, Math.min(20, b.h / 2), states ? 'shape shape-plain shape-state' : 'shape shape-plain');
  if (action === 'build') return r(b.x, b.y, b.w, b.h, 12, 'shape shape-build');
  if (action === 'modify') return r(b.x, b.y, b.w, b.h, 3, 'shape shape-modify') + r(b.x + 4, b.y + 4, b.w - 8, b.h - 8, 1, 'shape-inner');
  if (action === 'external') return r(b.x, b.y, b.w, b.h, 3, 'shape shape-external');
  return r(b.x, b.y, b.w, b.h, 3, 'shape shape-reuse');
}

// ctx: {id, componentsByKey, highlight[], noteCount(key), peek(key)}
export function renderMap(layout, ctx) {
  const hl = new Set(ctx.highlight ?? []);
  const dimmed = (...ids) => hl.size > 0 && ids.every((k) => !hl.has(k));
  const members = (id) => (layout.frames.has(id) ? layout.frames.get(id).members : [id]);
  const title = (id) => (layout.frames.has(id) ? layout.frames.get(id).title : layout.boxes.get(id)?.name ?? id);
  const parts = [];
  const titles = [];
  for (const f of layout.frames.values()) {
    const dim = dimmed(...f.members) ? ' dim' : '';
    parts.push(`<g class="frame${dim}"><rect x="${fmt(f.x)}" y="${fmt(f.y)}" width="${fmt(f.w)}" height="${fmt(f.h)}" rx="8"/></g>`);
    titles.push(`<g class="frame${dim}"><text x="${fmt(f.x + 10)}" y="${fmt(f.y + 16)}">${esc(f.title)}</text></g>`);
  }
  const labels = [];
  for (const r of layout.routes) {
    const n = r.points.length;
    const ends = [...members(r.from), ...members(r.to)];
    const cls = `edge${dimmed(...ends) ? ' dim' : ''}`;
    parts.push(
      `<g class="${cls}"><title>${esc(r.keys.join(', '))}: ${esc(title(r.from))} to ${esc(title(r.to))}</title><path d="${r.d}" fill="none"/>${arrowHead(r.points[n - 1], r.points[n - 2])}${r.both ? arrowHead(r.points[0], r.points[1]) : ''}</g>`,
    );
    if (r.label) {
      const s = r.labelAt;
      labels.push(
        `<g class="edge-label-group${dimmed(...ends) ? ' dim' : ''}"><rect class="label-bg" x="${fmt(s.box.x)}" y="${fmt(s.box.y)}" width="${fmt(s.box.w)}" height="${fmt(s.box.h)}" rx="3"/><text class="edge-label" x="${fmt(s.x)}" y="${fmt(s.y)}" text-anchor="middle">${esc(r.label)}</text></g>`,
      );
    }
  }
  const badges = [];
  for (const b of layout.boxes.values()) {
    const cxm = fmt(b.x + b.w / 2);
    const names = b.nameLines ?? [b.name];
    const extra = NAME_LINE * (names.length - 1);
    const nameText = (cls, y) => `<text class="${cls}" x="${cxm}" y="${fmt(y)}" text-anchor="middle">${names.map((l, i) => (i ? `<tspan x="${cxm}" dy="${NAME_LINE}">${esc(l)}</tspan>` : esc(l))).join('')}</text>`;
    const sub = b.lines.map((l, i) => `<text class="box-sub" x="${cxm}" y="${fmt(b.y + 39 + extra + i * 14)}" text-anchor="middle">${esc(l)}</text>`).join('');
    if (b.outside) {
      parts.push(`<g class="outside${dimmed(b.id) ? ' dim' : ''}">${boxShape(b, undefined, ctx.states)}${nameText('plain-name', b.y + 24)}${sub}</g>`);
      continue;
    }
    const c = ctx.componentsByKey.get(b.key) ?? {};
    const action = String(c.action ?? '');
    const peek = ctx.peek ? ctx.peek(b.key) : '';
    const lvl = ctx.level ? ctx.level(b.key) : 'normal';
    parts.push(
      `<a href="#component-${esc(b.key)}" class="box${lvl === 'normal' ? '' : ` lvl-${lvl}`}${dimmed(b.key) ? ' dim' : ''}"${peek}><title>${esc(b.key)}${c.purpose ? ': ' + esc(c.purpose) : ''}</title>` +
        boxShape(b, action) +
        `${nameText('box-key', b.y + 23)}${sub}` +
        `<text class="box-kind" x="${cxm}" y="${fmt(b.y + b.h - 10)}" text-anchor="middle">${esc([c.kind, action].filter(Boolean).join(' · '))}</text></a>`,
    );
    if (lvl === 'high') {
      badges.push(`<g class="high-flag"><title>High attention</title><circle cx="${fmt(b.x)}" cy="${fmt(b.y)}" r="9"/><text x="${fmt(b.x)}" y="${fmt(b.y + 4)}" text-anchor="middle">!</text></g>`);
    }
    const n = ctx.noteCount(b.key);
    if (n) {
      badges.push(
        `<a href="${ctx.noteHref ? esc(ctx.noteHref(b.key)) : `#${esc(ctx.id)}-notes`}" class="badge" data-peek="${esc(ctx.id)}-notes-${esc(b.key)}" aria-label="${n} note${n === 1 ? '' : 's'} on ${esc(b.key)}"><circle cx="${fmt(b.x + b.w)}" cy="${fmt(b.y)}" r="${n > 1 ? 10 : 7}"/>${n > 1 ? `<text x="${fmt(b.x + b.w)}" y="${fmt(b.y + 4)}" text-anchor="middle">${n}</text>` : ''}</a>`,
      );
    }
  }
  return `<svg class="map" role="img" aria-label="${esc(ctx.label ?? 'Component map')}" viewBox="0 0 ${fmt(layout.width)} ${fmt(layout.height)}" style="${sizeStyle(layout.width)}">${parts.join('')}${titles.join('')}${labels.join('')}${badges.join('')}</svg>`;
}

// ---- Flow ----------------------------------------------------------------

const LABEL_W = 6.1;

export function layoutFlow(steps) {
  const key = (p) => (p.component ? `c:${p.component}` : `n:${p.name}`);
  const order = [];
  const index = new Map();
  for (const s of steps) {
    for (const p of [s.from, s.to]) {
      if (!index.has(key(p))) {
        index.set(key(p), order.length);
        order.push(p);
      }
    }
  }
  const title = (p) => p.component ?? p.name;
  // a long head or label goes on two lines, so the flow stays narrow enough to read
  const heads = order.map((p) => (title(p).length * HEAD_W + 24 > HEAD_MAX ? splitInTwo(title(p), true) : [title(p)]));
  const hw = heads.map((ls) => Math.max(110, Math.max(...ls.map((l) => l.length)) * HEAD_W + 24));
  const headH = heads.some((ls) => ls.length > 1) ? 32 + HEAD_LINE : 32;
  const labels = steps.map((s) => wrapLabel(s.label));
  const gaps = order.slice(1).map((_, i) => Math.max(120, hw[i] / 2 + hw[i + 1] / 2 + 20));
  let tail = 40;
  steps.forEach((s, n) => {
    const i = index.get(key(s.from));
    const j = index.get(key(s.to));
    const need = Math.max(...labels[n].map((l) => l.length)) * LABEL_W + 28;
    if (i === j) {
      if (i < gaps.length) gaps[i] = Math.max(gaps[i], need + 40);
      else tail = Math.max(tail, need + 40);
    } else {
      const lo = Math.min(i, j);
      const hi = Math.max(i, j);
      const have = gaps.slice(lo, hi).reduce((a, b) => a + b, 0);
      if (have < need) gaps[lo] += need - have;
    }
  });
  const left = hw[0] / 2 + 16;
  const xs = [left];
  gaps.forEach((g) => xs.push(xs[xs.length - 1] + g));
  const width = xs[xs.length - 1] + Math.max(hw[hw.length - 1] / 2 + 16, tail);
  // each step is 46 high, plus a line for a label on two
  const top = 50 + headH;
  const ys = [];
  let y = top;
  for (const ls of labels) {
    y += LABEL_LINE * (ls.length - 1);
    ys.push(y);
    y += 46;
  }
  const height = y - 46 + 60;
  return { order, xs, hw, heads, headH, labels, ys, width, height, top, index, key, title };
}

const HEAD_W = 7.6;
const HEAD_MAX = 150; // a head wider than this goes on two lines
const HEAD_LINE = 15;
const LABEL_MAX = 20; // characters; a longer step label goes on two lines
const LABEL_LINE = 14;

// A step label on one line up to LABEL_MAX characters, else on two or three
// lines of about even length, broken at spaces.
function wrapLabel(s) {
  if (s.length <= LABEL_MAX) return [s];
  const n = Math.min(3, Math.ceil(s.length / LABEL_MAX));
  const target = Math.ceil(s.length / n);
  const lines = [];
  let line = '';
  for (const w of s.split(/\s+/)) {
    if (line && (line + ' ' + w).length > target + 3 && lines.length < n - 1) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  lines.push(line);
  return lines;
}

// Splits at the space (or, for a name, the hyphen) nearest the middle.
function splitInTwo(s, isName) {
  let best = null;
  for (let i = 1; i < s.length - 1; i++) {
    if (s[i] !== ' ' && !(isName && s[i] === '-')) continue;
    const a = s[i] === '-' ? s.slice(0, i + 1) : s.slice(0, i);
    const b = s.slice(i + 1);
    const longest = Math.max(a.length, b.length);
    if (!best || longest < best.longest) best = { lines: [a, b], longest };
  }
  return best ? best.lines : [s];
}

export function renderFlow(steps, ctx) {
  if (!steps.length) return '<p class="empty">This flow has no steps.</p>';
  const lay = layoutFlow(steps);
  const out = [];
  lay.order.forEach((p, i) => {
    const x = lay.xs[i];
    const w = lay.hw[i];
    const lines = lay.heads[i];
    const h = 32 + HEAD_LINE * (lines.length - 1);
    const y0 = 8 + (lay.headH - h) / 2;
    out.push(`<line class="lifeline" x1="${fmt(x)}" y1="${fmt(8 + lay.headH)}" x2="${fmt(x)}" y2="${fmt(lay.height - 8)}"/>`);
    const text = lines.map((l, k) => (k ? `<tspan x="${fmt(x)}" dy="${HEAD_LINE}">${esc(l)}</tspan>` : esc(l))).join('');
    const inner = `<rect class="${p.component ? 'shape shape-head' : 'shape shape-plain'}" x="${fmt(x - w / 2)}" y="${fmt(y0)}" width="${fmt(w)}" height="${fmt(h)}" rx="${p.component ? 4 : 16}"/><text class="${p.component ? 'box-key' : 'plain-name'}" x="${fmt(x)}" y="${fmt(y0 + 21)}" text-anchor="middle">${text}</text>`;
    out.push(p.component ? `<a href="#component-${esc(p.component)}" class="box"${ctx.peek ? ctx.peek(p.component) : ''}><title>${esc(p.component)}</title>${inner}</a>` : `<g>${inner}</g>`);
  });
  steps.forEach((s, n) => {
    const y = lay.ys[n];
    const i = lay.index.get(lay.key(s.from));
    const j = lay.index.get(lay.key(s.to));
    const num = `<text class="step-no" x="4" y="${fmt(y + 4)}">${n + 1}</text>`;
    const ls = lay.labels[n];
    if (i === j) {
      const x = lay.xs[i];
      const pts = [{ x, y }, { x: x + 30, y }, { x: x + 30, y: y + 18 }, { x, y: y + 18 }];
      const label = ls.map((l, k) => (k ? `<tspan x="${fmt(x + 38)}" dy="${LABEL_LINE}">${esc(l)}</tspan>` : esc(l))).join('');
      out.push(
        `<g class="edge">${num}<path d="M${fmt(x)} ${fmt(y)} L${fmt(x + 30)} ${fmt(y)} L${fmt(x + 30)} ${fmt(y + 18)} L${fmt(x)} ${fmt(y + 18)}" fill="none"/>${arrowHead(pts[3], { x: x + 30, y: y + 18 })}<text class="edge-label" x="${fmt(x + 38)}" y="${fmt(y + 13 - LABEL_LINE * (ls.length - 1))}">${label}</text></g>`,
      );
    } else {
      const a = { x: lay.xs[i], y };
      const b = { x: lay.xs[j], y };
      const mid = fmt((a.x + b.x) / 2);
      const label = ls.map((l, k) => (k ? `<tspan x="${mid}" dy="${LABEL_LINE}">${esc(l)}</tspan>` : esc(l))).join('');
      out.push(
        `<g class="edge">${num}<path d="M${fmt(a.x)} ${fmt(y)} L${fmt(b.x)} ${fmt(y)}" fill="none"/>${arrowHead(b, a)}<text class="edge-label" x="${mid}" y="${fmt(y - 6 - LABEL_LINE * (ls.length - 1))}" text-anchor="middle">${label}</text></g>`,
      );
    }
  });
  return `<svg class="flow" role="img" aria-label="${esc(ctx.label ?? 'Sequence diagram')}" viewBox="0 0 ${fmt(lay.width)} ${fmt(lay.height)}" style="${sizeStyle(lay.width)}">${out.join('')}</svg>`;
}

export function layoutMap(model, block) {
  const conns = model.drawable.map((c) => ({ key: c.key, from: c.fromKey, to: c.toKey, label: block.labels[c.key] ?? '' }));
  for (const a of block.arrows ?? []) conns.push({ key: a.key, from: a.from, to: a.to, label: a.label, both: a.both });
  return layoutGrid(block.layers, conns, { groups: block.groups ?? [], subtitles: block.subtitles ?? new Map() });
}
