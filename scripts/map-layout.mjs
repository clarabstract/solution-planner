// Layout and routing for the component map. Pure geometry: no SVG here.
//
// Rows share one grid of equal columns. A box can span several columns,
// cells can be empty, and arrows run at right angles: straight down where
// two boxes overlap, otherwise through the gaps between rows and columns.
// An arrow never crosses a box.

const COL_GAP = 48;
const ROW_GAP = 84;
const MARGIN = 36;
const TOP_PAD = 46;
const BOTTOM_PAD = 28;
const CHAR_W = 7.8;
export const NAME_LINE = 16; // the second line of a wrapped box name
// The widest a map is drawn before names wrap: the page's main column at a
// 1400px window, so the map shows at full size there and its smallest text is 11px.
const TARGET_W = 1040;
const SUB_CHAR_W = 6.1;
const FRAME_UP = 26;
const FRAME_DOWN = 10;
const FRAME_SIDE = 12;
const GUTTER_IN = MARGIN - FRAME_SIDE - 10; // the outer gutter, 10px outside a frame on the outer column
const CLEAR = 8; // how far a route keeps from a box it does not touch
const LANE_STEP = 10;
const SPREAD = 16; // minimum distance between arrows on one edge
const CORNER = 8;

export function fmt(n) {
  if (!Number.isFinite(n)) throw new Error(`diagram produced a non-finite coordinate (${n})`);
  return String(Math.round(n * 10) / 10);
}

// True if the segment passes through the inside of the box (touching the
// edge does not count).
export function segmentCrossesBox(p, q, box, eps = 0.5) {
  const xmin = box.x + eps;
  const xmax = box.x + box.w - eps;
  const ymin = box.y + eps;
  const ymax = box.y + box.h - eps;
  let t0 = 0;
  let t1 = 1;
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  for (const [pp, qq] of [
    [-dx, p.x - xmin],
    [dx, xmax - p.x],
    [-dy, p.y - ymin],
    [dy, ymax - p.y],
  ]) {
    if (pp === 0) {
      if (qq <= 0) return false;
    } else {
      const r = qq / pp;
      if (pp < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t1 - t0 > 1e-9;
}

const inflate = (b, pad) => ({ x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// A polyline, rendered with small rounded corners. `points` is what the
// tests (and the label placer) look at; `d` is the SVG path.
function toPath(raw) {
  const pts = raw.filter((p, i) => i === 0 || Math.hypot(p.x - raw[i - 1].x, p.y - raw[i - 1].y) > 0.5);
  let d = `M${fmt(pts[0].x)} ${fmt(pts[0].y)}`;
  const points = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const prev = pts[i - 1];
    const p = pts[i];
    const next = pts[i + 1];
    const l1 = Math.hypot(prev.x - p.x, prev.y - p.y);
    const l2 = Math.hypot(next.x - p.x, next.y - p.y);
    const r = Math.min(CORNER, l1 / 2, l2 / 2);
    const a = { x: p.x + ((prev.x - p.x) / l1) * r, y: p.y + ((prev.y - p.y) / l1) * r };
    const b = { x: p.x + ((next.x - p.x) / l2) * r, y: p.y + ((next.y - p.y) / l2) * r };
    d += ` L${fmt(a.x)} ${fmt(a.y)} Q${fmt(p.x)} ${fmt(p.y)} ${fmt(b.x)} ${fmt(b.y)}`;
    points.push(a);
    for (let k = 1; k <= 4; k++) {
      const t = k / 4;
      const u = 1 - t;
      points.push({ x: u * u * a.x + 2 * u * t * p.x + t * t * b.x, y: u * u * a.y + 2 * u * t * p.y + t * t * b.y });
    }
  }
  const last = pts[pts.length - 1];
  d += ` L${fmt(last.x)} ${fmt(last.y)}`;
  points.push(last);
  return { d, points };
}

function wrap(text, maxChars, maxLines = 2) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const w of words) {
    if (line && (line + ' ' + w).length > maxChars) {
      lines.push(line);
      line = w;
    } else line = line ? `${line} ${w}` : w;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = kept[maxLines - 1].slice(0, Math.max(1, maxChars - 1)).trimEnd() + '…';
    return kept;
  }
  return lines;
}

// A box's name on one line, or on two split at the hyphen or space nearest
// its middle, so one long name doesn't widen every column of the map.
const NAME_PAD = 32;
export function nameLines(name, width) {
  const s = String(name);
  if (s.length * CHAR_W + NAME_PAD <= width) return [s];
  let best = null;
  for (let i = 1; i < s.length - 1; i++) {
    if (s[i] !== '-' && s[i] !== ' ') continue;
    const a = s[i] === '-' ? s.slice(0, i + 1) : s.slice(0, i);
    const b = s.slice(i + 1);
    const longest = Math.max(a.length, b.length);
    if (!best || longest < best.longest) best = { lines: [a, b], longest };
  }
  return best ? best.lines : [s];
}
// The narrowest a box can be and still show its name, on two lines if need be.
const nameWidth = (name) => Math.max(...nameLines(name, 0).map((l) => l.length)) * CHAR_W + NAME_PAD;

// Cells: null is an empty cell; objects are {id, span, outside?, name?} or
// {empty: true}.
const normalizeRows = (rowsIn) => rowsIn.map((row) => row.map((c) => (c === null || c === undefined ? { empty: true, span: 1 } : c)));

// Spreads straight arrows that share a box edge and would sit closer than
// SPREAD. Each item is { pos, lo, hi, free(x) }: its x, the range it must
// stay in, and whether a column is clear of boxes. A spread position that
// isn't clear is pulled back towards where the arrow was until it is, or the
// arrow stays where it was: closer than SPREAD is better than through a box.
// `edgesOf(item)` names the box edges it uses.
export function spreadVerticals(items, edgesOf) {
  for (const v of items) v.start = v.pos;
  const clusters = new Map();
  for (const v of items) for (const k of edgesOf(v)) clusters.set(k, [...(clusters.get(k) ?? []), v]);
  for (const list of clusters.values()) {
    if (list.length < 2) continue;
    list.sort((p, q) => p.pos - q.pos);
    let i = 0;
    while (i < list.length) {
      let j = i;
      while (j + 1 < list.length && list[j + 1].pos - list[j].pos < SPREAD) j++;
      const n = j - i + 1;
      if (n > 1) {
        const mean = list.slice(i, j + 1).reduce((s, m) => s + m.pos, 0) / n;
        list.slice(i, j + 1).forEach((m, k) => {
          m.pos = clamp(mean + (k - (n - 1) / 2) * SPREAD, m.lo ?? -Infinity, m.hi ?? Infinity);
        });
      }
      i = j + 1;
    }
  }
  for (const v of items) {
    if (!v.free || v.free(v.pos)) continue;
    const step = Math.sign(v.start - v.pos);
    let x = v.pos;
    while (step && Math.abs(v.start - x) > 1 && !v.free(x)) x += step;
    v.pos = v.free(x) ? x : v.start;
  }
  return items;
}

// connsIn: {key, from, to, label?} between box ids.
// options: {groups: [{title, items}], subtitles: Map id -> text, boxW}
export function layoutGrid(rowsIn, connsIn, { groups: groupsIn = [], subtitles = new Map(), boxW } = {}) {
  // what's wrong with a map's cells or groups is reported by resolve.mjs's
  // checks; here it is only drawn as well as it can be
  const seen = new Set();
  const rows = normalizeRows(rowsIn)
    .map((row) =>
      row.map((c) => {
        if (c.empty || c.id === undefined || c.id === null) return { empty: true, span: c.span || 1 };
        if (seen.has(c.id)) return { empty: true, span: c.span || 1 };
        seen.add(c.id);
        return { ...c, span: Math.max(1, Math.floor(c.span || 1)) };
      }),
    )
    .filter((row) => row.some((c) => !c.empty));
  const L = rows.length;
  const cols = Math.max(1, ...rows.map((r) => r.reduce((n, c) => n + c.span, 0)));

  // ---- Sizes
  const display = (c) => (c.outside ? c.name ?? c.id : c.id);
  // Columns are wide enough for every name on one line if the map still fits
  // TARGET_W; else as wide as fits, down to what names on two lines need.
  let W = boxW ?? 130;
  if (!boxW) {
    const need = (width) => Math.max(130, ...rows.flat().filter((c) => !c.empty).map((c) => Math.ceil((width(display(c)) - (c.span - 1) * COL_GAP) / c.span)));
    const oneLine = need((s) => s.length * CHAR_W + NAME_PAD);
    const twoLines = need(nameWidth);
    const room = Math.floor((TARGET_W - 2 * MARGIN - (cols - 1) * COL_GAP) / cols);
    W = Math.max(twoLines, Math.min(oneLine, room));
  }
  const boxWidth = (span) => span * W + (span - 1) * COL_GAP;
  const colX = (c) => MARGIN + c * (W + COL_GAP);
  let width = cols * W + (cols - 1) * COL_GAP + 2 * MARGIN;

  const info = rows.map((row, r) => {
    // cells fill the shared columns from the left, as written
    let col = 0;
    return row.map((c) => {
      const p = { ...c, row: r, col };
      col += c.span;
      if (!c.empty) {
        const w = boxWidth(c.span);
        p.lines = wrap(subtitles.get(c.id), Math.floor((w - 20) / SUB_CHAR_W));
        p.nameLines = nameLines(display(c), w);
      }
      return p;
    });
  });
  const rowH = info.map((row) => Math.max(...row.filter((c) => !c.empty).map((c) => (c.outside ? 40 : 56) + 14 * c.lines.length + NAME_LINE * (c.nameLines.length - 1))));
  const rowY = [];
  let yy = TOP_PAD;
  for (let r = 0; r < L; r++) {
    rowY.push(yy);
    yy += rowH[r] + ROW_GAP;
  }
  const height = (L ? yy - ROW_GAP : TOP_PAD) + BOTTOM_PAD;

  const boxes = new Map();
  for (const row of info) {
    for (const c of row) {
      if (c.empty) continue;
      boxes.set(c.id, { id: c.id, key: c.id, name: display(c), outside: Boolean(c.outside), row: c.row, col: c.col, span: c.span, lines: c.lines, nameLines: c.nameLines, x: colX(c.col), y: rowY[c.row], w: boxWidth(c.span), h: rowH[c.row] });
    }
  }

  // ---- Frames
  const frames = new Map();
  const groups = [];
  for (const g of groupsIn) {
    const members = [...new Set(g.items)].filter((k) => boxes.has(k));
    if (!members.length) continue;
    const ms = members.map((k) => boxes.get(k)).sort((a, b) => a.x - b.x);
    if (new Set(ms.map((m) => m.row)).size > 1) continue; // no frame can hold them
    const id = `group:${groups.length}`;
    const x = ms[0].x - FRAME_SIDE;
    frames.set(id, { id, title: g.title, members, row: ms[0].row, x, y: ms[0].y - FRAME_UP, w: ms.at(-1).x + ms.at(-1).w + FRAME_SIDE - x, h: ms[0].h + FRAME_UP + FRAME_DOWN });
    groups.push({ id, members });
  }
  const rects = new Map([...boxes, ...frames]);
  const frameOf = (id) => groups.find((g) => g.members.includes(id))?.id;
  const cx = (r) => r.x + r.w / 2;
  const cy = (r) => r.y + r.h / 2;
  const overlapX = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);

  // ---- Edges: one per connection, except where a group's members all share
  // a connection that would not be straight anyway.
  const live = connsIn.filter((c) => boxes.has(c.from) && boxes.has(c.to) && c.from !== c.to);
  const used = new Set();
  const edges = [];
  for (const g of groups) {
    if (g.members.length < 2) continue;
    const others = new Set(live.flatMap((c) => [c.from, c.to]).filter((k) => !g.members.includes(k)));
    for (const x of others) {
      for (const dir of ['out', 'in']) {
        const per = g.members.map((m) => live.find((c) => !used.has(c) && (dir === 'out' ? c.from === m && c.to === x : c.from === x && c.to === m)));
        if (per.some((c) => !c)) continue;
        if (g.members.every((m) => overlapX(boxes.get(m), boxes.get(x)) >= 24)) continue; // each can drop straight in
        per.forEach((c) => used.add(c));
        edges.push({ keys: per.map((c) => c.key), key: per[0].key, from: dir === 'out' ? g.id : x, to: dir === 'out' ? x : g.id, label: per.map((c) => c.label).find(Boolean) ?? '' });
      }
    }
  }
  for (const c of live) if (!used.has(c)) edges.push({ keys: [c.key], key: c.key, from: c.from, to: c.to, label: c.label ?? '' });

  // ---- Where the column gaps are, and which boxes a vertical run would hit
  const gapXs = [GUTTER_IN];
  for (let k = 1; k < cols; k++) gapXs.push(colX(k) - COL_GAP / 2);
  gapXs.push(width - GUTTER_IN);
  const obstaclesFor = (e) => {
    const skip = new Set([e.from, e.to]);
    for (const id of [e.from, e.to]) {
      if (frames.has(id)) frames.get(id).members.forEach((k) => skip.add(k));
      else if (frameOf(id)) skip.add(frameOf(id));
    }
    return [...boxes.values()].filter((o) => !skip.has(o.id));
  };
  const hitsBox = (points, obstacles) => obstacles.some((o) => points.some((p, i) => i + 1 < points.length && segmentCrossesBox(p, points[i + 1], inflate(o, CLEAR))));
  // the gaps between boxes that sit side by side: an arrow that skips rows keeps out of them
  const threaded = [];
  for (let r = 0; r < L; r++) {
    const inRow = [...boxes.values()].filter((b) => b.row === r).sort((p, q) => p.x - q.x);
    for (let i = 0; i + 1 < inRow.length; i++) {
      if (inRow[i + 1].x - (inRow[i].x + inRow[i].w) <= COL_GAP + 2) threaded.push({ row: r, x0: inRow[i].x + inRow[i].w, x1: inRow[i + 1].x });
    }
  }
  const freeColumn = (x, obstacles, rowLo, rowHi) =>
    obstacles.every((o) => o.row < rowLo || o.row > rowHi || !(x > o.x - CLEAR && x < o.x + o.w + CLEAR)) &&
    !threaded.some((t) => t.row >= rowLo && t.row <= rowHi && x > t.x0 - 1 && x < t.x1 + 1);
  const midY = (r) => (frames.has(r.id) ? cy(boxes.get(r.members[0])) : cy(r));

  // ---- Planning: pick the shape of each arrow
  const usedGap = new Map();
  const usedGutter = new Map();
  for (const e of edges) {
    const a = rects.get(e.from);
    const b = rects.get(e.to);
    const dir = Math.sign(b.row - a.row);
    const obs = obstaclesFor(e);
    const lo = Math.max(a.x, b.x) + 10;
    const hi = Math.min(a.x + a.w, b.x + b.w) - 10;
    const rowLo = Math.min(a.row, b.row) + 1;
    const rowHi = Math.max(a.row, b.row) - 1;
    e.a = a;
    e.b = b;
    e.dir = dir;

    if (dir === 0) {
      const left = a.x < b.x ? a : b;
      const right = left === a ? b : a;
      const inner = (r) => (frames.has(r.id) ? r.members : []);
      const between = [...boxes.values()].some((o) => o.row === a.row && o.x >= left.x + left.w - 1 && o.x + o.w <= right.x + 1 && !inner(left).includes(o.id) && !inner(right).includes(o.id));
      e.kind = between ? 'arch' : 'horizontal';
      continue;
    }

    // Straight down, at a free x where the two boxes overlap
    if (hi >= lo) {
      const narrow = a.w <= b.w ? a : b;
      const desired = clamp(cx(narrow), lo, hi);
      const candidates = [desired];
      for (let x = lo; x <= hi; x += 4) candidates.push(x);
      candidates.sort((p, q) => Math.abs(p - desired) - Math.abs(q - desired));
      const x = candidates.find((v) => freeColumn(v, obs, rowLo, rowHi));
      if (x !== undefined) {
        Object.assign(e, { kind: 'vertical', x, lo, hi });
        continue;
      }
    }

    // One bend: out of A's side then down into B's top, or down out of A
    // and into B's side
    const bEdge = dir > 0 ? { y: b.y, side: 'top' } : { y: b.y + b.h, side: 'bottom' };
    const aEdge = dir > 0 ? 'bottom' : 'top';
    const sideOfB = b.x > a.x + a.w - 1 ? 'left' : b.x + b.w < a.x + 1 ? 'right' : null;
    const sideOfA = sideOfB === 'left' ? 'right' : sideOfB === 'right' ? 'left' : null;
    if (sideOfA) {
      const sx = sideOfA === 'right' ? a.x + a.w : a.x;
      const xb = clamp(cx(b), b.x + 12, b.x + b.w - 12);
      const l1 = [{ x: sx, y: cy(a) }, { x: xb, y: cy(a) }, { x: xb, y: bEdge.y }];
      if (Math.abs(xb - sx) >= 16 && !hitsBox(l1, obs)) {
        Object.assign(e, { kind: 'L', variant: 1, aSide: sideOfA, bSide: bEdge.side });
        continue;
      }
      const xa = clamp(cx(a), a.x + 12, a.x + a.w - 12);
      const bx = sideOfB === 'left' ? b.x : b.x + b.w;
      const l2 = [{ x: xa, y: dir > 0 ? a.y + a.h : a.y }, { x: xa, y: cy(b) }, { x: bx, y: cy(b) }];
      if (Math.abs(xa - bx) >= 16 && !hitsBox(l2, obs)) {
        Object.assign(e, { kind: 'L', variant: 2, aSide: aEdge, bSide: sideOfB });
        continue;
      }
    }

    // Two bends through the gap between adjacent rows, or four through a
    // free column gap
    if (Math.abs(b.row - a.row) === 1) {
      e.kind = 'Z';
    } else {
      const xa = cx(a);
      const xb = cx(b);
      // two bends: jog sideways into a free gap beside a box in a row between, then straight down it
      const inRange = (r, x) => x >= r.x + 12 && x <= r.x + r.w - 12;
      const narrow = a.w <= b.w ? a : b;
      const jogs = gapXs
        .slice(1, -1)
        .filter((x) => freeColumn(x, obs, rowLo, rowHi))
        .flatMap((x) => [inRange(b, x) && { x, at: 'end' }, inRange(a, x) && { x, at: 'start' }].filter(Boolean))
        .map((j) => ({ ...j, cost: Math.abs(j.x - cx(narrow)) + (usedGap.get(j.x) ?? 0) * 60 }))
        .sort((p, q) => p.cost - q.cost);
      if (jogs.length) {
        usedGap.set(jogs[0].x, (usedGap.get(jogs[0].x) ?? 0) + 1);
        Object.assign(e, { kind: 'jog', gapX: jogs[0].x, at: jogs[0].at });
        continue;
      }
      // otherwise out of one side of both boxes and along the outer gutter
      let gutter = null;
      for (const side of ['left', 'right']) {
        const k = usedGutter.get(side) ?? 0;
        // outside where a group's frame could be, so it never runs along a frame's border
        const gx = side === 'left' ? GUTTER_IN - 6 * k : width - GUTTER_IN + 6 * k;
        const sx = (r) => (side === 'left' ? r.x : r.x + r.w);
        const pts = [{ x: sx(a), y: midY(a) }, { x: gx, y: midY(a) }, { x: gx, y: midY(b) }, { x: sx(b), y: midY(b) }];
        if (hitsBox(pts, obs)) continue;
        const cost = Math.abs(sx(a) - gx) + Math.abs(sx(b) - gx) + k * 40;
        if (!gutter || cost < gutter.cost) gutter = { side, gx, cost, k };
      }
      if (gutter) {
        usedGutter.set(gutter.side, gutter.k + 1);
        Object.assign(e, { kind: 'gutter', side: gutter.side, gx: gutter.gx });
        continue;
      }
      // the outer margins are the last resort: a label beside a run out there would widen the picture
      const best = gapXs.filter((x) => freeColumn(x, obs, rowLo, rowHi)).map((x) => ({ x, cost: Math.abs(x - xa) + Math.abs(x - xb) + (usedGap.get(x) ?? 0) * 60 + (x < MARGIN || x > width - MARGIN ? 160 : 0) })).sort((p, q) => p.cost - q.cost)[0];
      usedGap.set(best.x, (usedGap.get(best.x) ?? 0) + 1);
      Object.assign(e, { kind: 'detour', gapX: best.x });
    }
  }

  // ---- Which edge of which box each end of each arrow sits on
  for (const e of edges) {
    const { a, b, dir } = e;
    const downSide = dir > 0 ? ['bottom', 'top'] : ['top', 'bottom'];
    if (e.kind === 'vertical' || e.kind === 'Z' || e.kind === 'detour' || e.kind === 'jog') {
      e.ends = [{ side: downSide[0], axis: 'x' }, { side: downSide[1], axis: 'x' }];
      if (e.kind === 'jog') e.ends[e.at === 'end' ? 1 : 0].fixed = e.gapX;
    } else if (e.kind === 'gutter') {
      e.ends = [{ side: e.side, axis: 'y' }, { side: e.side, axis: 'y' }];
    } else if (e.kind === 'L') {
      e.ends = e.variant === 1 ? [{ side: e.aSide, axis: 'y' }, { side: e.bSide, axis: 'x' }] : [{ side: e.aSide, axis: 'x' }, { side: e.bSide, axis: 'y' }];
    } else if (e.kind === 'horizontal') {
      const toRight = b.x > a.x;
      e.ends = [{ side: toRight ? 'right' : 'left', axis: 'y' }, { side: toRight ? 'left' : 'right', axis: 'y' }];
    } else e.ends = [{ side: 'top', axis: 'x' }, { side: 'top', axis: 'x' }];
    if (e.kind === 'vertical') {
      e.ends[0].fixed = e.x;
      e.ends[1].fixed = e.x;
    }
  }

  // Arrows that would sit on top of each other are spread apart
  const verticals = edges.filter((e) => e.kind === 'vertical').map((e) => ({ e, pos: e.x, lo: e.lo, hi: e.hi, free: (x) => freeColumn(x, obstaclesFor(e), Math.min(e.a.row, e.b.row) + 1, Math.max(e.a.row, e.b.row) - 1) }));
  spreadVerticals(verticals, (v) => [`${v.e.from}|${v.e.ends[0].side}`, `${v.e.to}|${v.e.ends[1].side}`]);
  for (const v of verticals) {
    v.e.x = v.pos;
    v.e.ends[0].fixed = v.pos;
    v.e.ends[1].fixed = v.pos;
  }

  // Free ends are spread along their edge in the order of where the arrow
  // goes, so arrows leaving one box fan out without crossing.
  edges.forEach((e, i) => {
    e.index = i;
    e.ends.forEach((end, k) => {
      if (end.fixed !== undefined) return;
      const o = k === 0 ? e.b : e.a;
      end.key = e.kind === 'detour' ? e.gapX : end.axis === 'x' ? cx(o) : cy(o);
    });
  });
  const byEdge = new Map();
  for (const e of edges) {
    e.ends.forEach((end, k) => {
      const id = k === 0 ? e.from : e.to;
      const g = `${id}|${end.side}`;
      if (!byEdge.has(g)) byEdge.set(g, []);
      byEdge.get(g).push({ e, end, id });
    });
  }
  const rowBox = (r) => (frames.has(r.id) ? boxes.get(r.members[0]) : r);
  for (const members of byEdge.values()) {
    const r = rects.get(members[0].id);
    const side = members[0].end.side;
    const horizontalEdge = side === 'top' || side === 'bottom';
    const lo = horizontalEdge ? r.x + 12 : rowBox(r).y + 10;
    const hi = horizontalEdge ? r.x + r.w - 12 : rowBox(r).y + rowBox(r).h - 10;
    members.sort((p, q) => (p.end.fixed ?? p.end.key) - (q.end.fixed ?? q.end.key) || p.e.index - q.e.index);
    const n = members.length;
    members.forEach((m, i) => {
      m.end.pos = m.end.fixed ?? lo + ((hi - lo) * (i + 1)) / (n + 1);
    });
    for (const m of members) {
      if (m.end.fixed !== undefined) continue;
      for (const f of members) if (f.end.fixed !== undefined && Math.abs(f.end.pos - m.end.pos) < SPREAD) m.end.pos = f.end.pos + (m.end.pos >= f.end.pos ? SPREAD : -SPREAD);
    }
  }

  // ---- Lanes and final shapes
  const gapTop = (g) => (g === 0 ? 0 : rowY[g - 1] + rowH[g - 1]);
  const gapBottom = (g) => (g === L ? height : rowY[g]);
  const laneUse = new Map();
  const laneY = (g) => {
    const top = gapTop(g) + (g === 0 ? 10 : FRAME_DOWN + 12);
    const bottom = gapBottom(g) - FRAME_UP - 8;
    const slots = Math.max(1, Math.floor((bottom - top) / LANE_STEP) + 1);
    const k = laneUse.get(g) ?? 0;
    laneUse.set(g, k + 1);
    return top + (k % slots) * LANE_STEP;
  };
  const edgeY = (r, side) => (side === 'top' ? r.y : r.y + r.h);

  // arrows on a horizontal run share one y; spread them when they coincide
  const horizontals = edges.filter((e) => e.kind === 'horizontal');
  const hClusters = new Map();
  for (const e of horizontals) {
    const item = { e, pos: cy(rowBox(e.a)) };
    for (const k of [`${e.from}|${e.ends[0].side}`, `${e.to}|${e.ends[1].side}`]) hClusters.set(k, [...(hClusters.get(k) ?? []), item]);
  }
  for (const list of hClusters.values()) if (list.length > 1) spreadFixed(list);
  for (const e of horizontals) {
    const own = [...hClusters.values()].flat().find((m) => m.e === e);
    e.ends[0].pos = e.ends[1].pos = own.pos;
  }

  const shape = (e) => {
    const { a, b, dir } = e;
    const [p0, p1] = e.ends.map((end) => end.pos);
    const aY = edgeY(a, e.ends[0].side);
    const bY = edgeY(b, e.ends[1].side);
    switch (e.kind) {
      case 'vertical':
        return [{ x: p0, y: aY }, { x: p1, y: bY }];
      case 'horizontal': {
        const x0 = e.ends[0].side === 'right' ? a.x + a.w : a.x;
        const x1 = e.ends[1].side === 'left' ? b.x : b.x + b.w;
        return [{ x: x0, y: p0 }, { x: x1, y: p0 }];
      }
      case 'L':
        if (e.variant === 1) {
          const sx = e.ends[0].side === 'right' ? a.x + a.w : a.x;
          return [{ x: sx, y: p0 }, { x: p1, y: p0 }, { x: p1, y: bY }];
        }
        return [{ x: p0, y: aY }, { x: p0, y: p1 }, { x: e.ends[1].side === 'left' ? b.x : b.x + b.w, y: p1 }];
      case 'Z': {
        const y = laneY(dir > 0 ? b.row : a.row);
        return [{ x: p0, y: aY }, { x: p0, y }, { x: p1, y }, { x: p1, y: bY }];
      }
      case 'jog': {
        if (e.at === 'end') {
          const y1 = laneY(dir > 0 ? a.row + 1 : a.row);
          return [{ x: p0, y: aY }, { x: p0, y: y1 }, { x: e.gapX, y: y1 }, { x: e.gapX, y: bY }];
        }
        const y2 = laneY(dir > 0 ? b.row : b.row + 1);
        return [{ x: e.gapX, y: aY }, { x: e.gapX, y: y2 }, { x: p1, y: y2 }, { x: p1, y: bY }];
      }
      case 'gutter': {
        const x0 = e.side === 'left' ? a.x : a.x + a.w;
        const x1 = e.side === 'left' ? b.x : b.x + b.w;
        return [{ x: x0, y: p0 }, { x: e.gx, y: p0 }, { x: e.gx, y: p1 }, { x: x1, y: p1 }];
      }
      case 'detour': {
        const y1 = laneY(dir > 0 ? a.row + 1 : a.row);
        const y2 = laneY(dir > 0 ? b.row : b.row + 1);
        return [{ x: p0, y: aY }, { x: p0, y: y1 }, { x: e.gapX, y: y1 }, { x: e.gapX, y: y2 }, { x: p1, y: y2 }, { x: p1, y: bY }];
      }
      default: {
        const y = laneY(a.row);
        return [{ x: p0, y: a.y }, { x: p0, y }, { x: p1, y }, { x: p1, y: b.y }];
      }
    }
  };

  const routes = edges.map((e) => {
    const p = toPath(shape(e));
    return { key: e.key, keys: e.keys, from: e.from, to: e.to, label: e.label, kind: e.kind, d: p.d, points: p.points };
  });

  // ---- Labels sit beside their arrow on a small opaque background, never
  // on a box and never on each other.
  const placed = [];
  const hit = (r, o, pad = 3) => r.x < o.x + o.w + pad && r.x + r.w > o.x - pad && r.y < o.y + o.h + pad && r.y + r.h > o.y - pad;
  const frameTitles = [...frames.values()].map((f) => ({ x: f.x + 4, y: f.y, w: f.title.length * 7 + 14, h: 20 }));
  const allBoxes = [...boxes.values()];
  for (const r of routes) {
    if (!r.label) continue;
    const tw = r.label.length * 6.2 + 10;
    const th = 18;
    // straight runs in order from the start; a label sits near the start of the arrow
    const runs = [];
    for (let i = 0; i + 1 < r.points.length; i++) {
      const p = r.points[i];
      const q = r.points[i + 1];
      const vertical = Math.abs(p.x - q.x) < 0.01;
      const horizontal = Math.abs(p.y - q.y) < 0.01;
      const last = runs[runs.length - 1];
      if (last && last.vertical === vertical && last.horizontal === horizontal && (vertical || horizontal)) last.q = q;
      else runs.push({ p, q, vertical, horizontal });
    }
    const cands = [];
    const far = [];
    for (const run of runs) {
      const len = Math.hypot(run.q.x - run.p.x, run.q.y - run.p.y);
      if (len < 30 || (!run.vertical && !run.horizontal)) continue;
      for (let d = 14; d <= len - 14; d += 14) {
        const x = run.p.x + ((run.q.x - run.p.x) * d) / len;
        const y = run.p.y + ((run.q.y - run.p.y) * d) / len;
        if (run.vertical) {
          cands.push({ x: x + 7, y: y - th / 2, w: tw, h: th }, { x: x - 7 - tw, y: y - th / 2, w: tw, h: th });
        } else {
          cands.push({ x: x - tw / 2, y: y - 6 - th, w: tw, h: th }, { x: x - tw / 2, y: y + 6, w: tw, h: th });
          // further off, for narrow gaps: still along the arrow, clear of the boxes either side
          // (far enough to clear a box with a wrapped name and a subtitle)
          for (const k of [1, 2, 3, 4]) far.push({ x: x - tw / 2, y: y - 6 - th - k * 16, w: tw, h: th }, { x: x - tw / 2, y: y + 6 + k * 16, w: tw, h: th });
        }
      }
    }
    cands.push(...far);
    if (!cands.length) cands.push({ x: r.points[0].x + 7, y: r.points[0].y + 6, w: tw, h: th });
    const clearOfBoxes = (c) => c.x >= 2 && c.x + c.w <= width - 2 && !allBoxes.some((b) => hit(c, b));
    const clearOfLabels = (c) => !placed.some((q) => hit(c, q, 2)) && !frameTitles.some((q) => hit(c, q, 1));
    const frameRects = [...frames.values()];
    // best: clear of boxes, labels and frame borders; then without the frames; then just off the boxes
    const chosen =
      cands.find((c) => clearOfBoxes(c) && clearOfLabels(c) && !frameRects.some((f) => hit(c, f, 0) && !(c.x > f.x + 6 && c.x + c.w < f.x + f.w - 6 && c.y > f.y + 6 && c.y + c.h < f.y + f.h - 6))) ??
      cands.find((c) => clearOfBoxes(c) && clearOfLabels(c)) ??
      cands.find(clearOfBoxes) ??
      cands[0];
    placed.push(chosen);
    r.labelAt = { x: chosen.x + chosen.w / 2, y: chosen.y + th - 5, anchor: 'middle', box: chosen };
  }
  for (const q of placed) width = Math.max(width, q.x + q.w + 8);

  return { width, height, boxes, frames, routes, rows: info.map((row) => row.filter((c) => !c.empty).map((c) => c.id)), cols };
}
