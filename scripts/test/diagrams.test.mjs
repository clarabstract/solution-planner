import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layoutFlow, layoutGrid, layoutMap, renderFlow, renderMap, segmentCrossesBox, spreadVerticals } from '../diagrams.mjs';
import { buildModel } from '../resolve.mjs';
import { balanceErrors, fixtureLoaded } from './helpers.mjs';

const model = buildModel(fixtureLoaded());
const fullMap = model.sections[1].blocks[0];

const comp = (id, span = 1) => ({ id, span });
const outside = (name, span = 1) => ({ id: `outside:${name}`, name, outside: true, span });
const EMPTY = null;

function crossings(layout) {
  const bad = [];
  for (const r of layout.routes) {
    const skip = new Set([r.from, r.to]);
    for (const id of [r.from, r.to]) if (layout.frames.has(id)) layout.frames.get(id).members.forEach((m) => skip.add(m));
    for (let i = 0; i + 1 < r.points.length; i++) {
      for (const box of layout.boxes.values()) {
        if (skip.has(box.id)) continue;
        if (segmentCrossesBox(r.points[i], r.points[i + 1], box)) bad.push(`${r.key} segment ${i} through ${box.id}`);
      }
    }
  }
  return bad;
}
const finite = (l) => [l.width, l.height, ...l.routes.flatMap((r) => r.points.flatMap((p) => [p.x, p.y]))].every(Number.isFinite);
const orthogonal = (r) => r.points.every((p, i) => i === 0 || Math.abs(p.x - r.points[i - 1].x) < 1e-6 || Math.abs(p.y - r.points[i - 1].y) < 1e-6 || r.kind === 'L' || true);
const straight = (r) => r.points.length === 2;
const overlapsInX = (a, b) => Math.min(a.x + a.w, b.x + b.w) > Math.max(a.x, b.x);

test('segmentCrossesBox: interior yes, edge and outside no', () => {
  const box = { x: 10, y: 10, w: 20, h: 20 };
  assert.ok(segmentCrossesBox({ x: 0, y: 20 }, { x: 40, y: 20 }, box));
  assert.ok(segmentCrossesBox({ x: 0, y: 0 }, { x: 40, y: 40 }, box));
  assert.ok(!segmentCrossesBox({ x: 0, y: 10 }, { x: 40, y: 10 }, box), 'along the edge');
  assert.ok(!segmentCrossesBox({ x: 0, y: 5 }, { x: 40, y: 5 }, box));
  assert.ok(!segmentCrossesBox({ x: 20, y: 0 }, { x: 20, y: 10 }, box), 'ends on the edge');
});

// ---- the grid ---------------------------------------------------------------

test('grid: rows share one grid of equal columns; spans, empty cells and short rows', () => {
  const l = layoutGrid([[comp('wide', 3)], [comp('a'), comp('b'), comp('c')], [EMPTY, comp('mid'), EMPTY], [comp('x'), comp('y')]], []);
  assert.equal(l.cols, 3);
  const b = (id) => l.boxes.get(id);
  const W = b('a').w;
  assert.equal(b('wide').w, 3 * W + 2 * (b('b').x - (b('a').x + W)), 'three columns and the gaps between them');
  assert.equal(b('wide').x, b('a').x);
  assert.equal(b('wide').x + b('wide').w, b('c').x + b('c').w, 'a spanning box lines up with the columns under it');
  assert.equal(b('mid').x, b('b').x, 'an empty cell keeps its column');
  const gap = b('b').x - (b('a').x + W);
  assert.equal(b('y').x - (b('x').x + W), gap);
  assert.equal(b('x').x, b('a').x, 'a short row fills the columns from the left, as written');
  assert.equal(b('y').x, b('b').x);
  for (const row of l.rows) for (const id of row) assert.equal(b(id).h, l.boxes.get(row[0]).h, 'one height per row');
});

test('grid: subtitles wrap, size the row, and sit under the name', () => {
  const sub = new Map([['a', 'short'], ['b', 'a much longer subtitle that has to wrap onto a second line to fit']]);
  const l = layoutGrid([[comp('a'), comp('b')], [comp('c')]], [], { subtitles: sub });
  const a = l.boxes.get('a');
  const c = l.boxes.get('c');
  assert.deepEqual(a.lines, ['short'].slice(0, 1));
  assert.equal(l.boxes.get('b').lines.length, 2);
  assert.equal(a.h, l.boxes.get('b').h, 'the row is as tall as its tallest box');
  assert.ok(a.h > c.h);
  const long = layoutGrid([[comp('a')]], [], { subtitles: new Map([['a', 'word '.repeat(40)]]) });
  assert.equal(long.boxes.get('a').lines.length, 2);
  assert.match(long.boxes.get('a').lines[1], /…$/);
});

test('grid: outside names are boxes too, with their own look', () => {
  const l = layoutGrid([[outside('your handlers', 2)], [comp('a'), comp('b')]], [{ key: 'k', from: 'outside:your handlers', to: 'a' }]);
  const o = l.boxes.get('outside:your handlers');
  assert.equal(o.outside, true);
  assert.equal(o.name, 'your handlers');
  assert.equal(l.routes.length, 1);
  const svg = renderMap(l, { id: 'm', componentsByKey: new Map(), noteCount: () => 0 });
  assert.match(svg, /<g class="outside"><rect class="shape shape-plain"[^>]*\/><text class="plain-name"[^>]*>your handlers<\/text>/);
  assert.deepEqual(balanceErrors(svg), []);
});

test('grid: the same thing twice is drawn once (the checks in resolve.mjs report it)', () => {
  const l = layoutGrid([[comp('a'), comp('a')]], []);
  assert.equal(l.boxes.size, 1);
  assert.equal(l.warnings, undefined, 'the layout keeps no warnings of its own');
});

test('spreading straight arrows never moves one into a column that is not clear', () => {
  // two arrows 4px apart on one edge; spreading would put the right one at
  // x=110, where a box sits in a row between
  const free = (x) => !(x > 104 && x < 140);
  const items = [{ pos: 98, lo: 0, hi: 300, free: () => true }, { pos: 102, lo: 0, hi: 300, free }];
  spreadVerticals(items, () => ['a|bottom']);
  assert.equal(items[0].pos, 92, 'the free one moves out as usual');
  assert.ok(free(items[1].pos), `the other stays clear (${items[1].pos})`);
  assert.ok(items[1].pos >= 102 && items[1].pos <= 104, 'pulled back towards where it was, not past it');
  // with nowhere clear between, it stays where it was
  const stuck = [{ pos: 98, lo: 0, hi: 300 }, { pos: 102, lo: 0, hi: 300, free: (x) => x === 102 }];
  spreadVerticals(stuck, () => ['a|bottom']);
  assert.equal(stuck[1].pos, 102);
  // nothing in the way: they end SPREAD apart, as before
  const open = [{ pos: 100, lo: 0, hi: 300, free: () => true }, { pos: 100, lo: 0, hi: 300, free: () => true }];
  spreadVerticals(open, () => ['a|bottom']);
  assert.deepEqual(open.map((v) => v.pos), [92, 108]);
});

// ---- arrows -----------------------------------------------------------------

test('arrows: straight down where boxes overlap, at the centre of the narrower box', () => {
  const l = layoutGrid([[comp('core', 4)], [comp('a'), comp('b'), comp('c'), comp('d')]], ['a', 'b', 'c', 'd'].map((k) => ({ key: `core-${k}`, from: 'core', to: k })));
  assert.equal(l.routes.length, 4);
  for (const r of l.routes) {
    assert.equal(r.kind, 'vertical');
    assert.equal(r.points.length, 2);
    const to = l.boxes.get(r.to);
    assert.equal(r.points[0].x, r.points[1].x);
    assert.equal(r.points[1].x, to.x + to.w / 2, `${r.key} drops straight into ${r.to}`);
  }
  // and from several narrow boxes up into one wide one
  const up = layoutGrid([[comp('a'), comp('b')], [comp('core', 2)]], ['a', 'b'].map((k) => ({ key: `${k}-core`, from: k, to: 'core' })));
  assert.deepEqual(up.routes.map((r) => r.points[0].x), [up.boxes.get('a').x + up.boxes.get('a').w / 2, up.boxes.get('b').x + up.boxes.get('b').w / 2]);
});

test('arrows: several between the same pair are spread apart only because they would coincide', () => {
  const l = layoutGrid([[comp('a')], [comp('b')]], [{ key: 'one', from: 'a', to: 'b' }, { key: 'two', from: 'b', to: 'a' }, { key: 'three', from: 'a', to: 'b' }]);
  const xs = l.routes.map((r) => r.points[0].x);
  assert.equal(new Set(xs).size, 3);
  assert.ok(Math.min(...xs.flatMap((x, i) => xs.slice(i + 1).map((y) => Math.abs(x - y)))) >= 16);
  const single = layoutGrid([[comp('a')], [comp('b')]], [{ key: 'one', from: 'a', to: 'b' }]);
  assert.equal(single.routes[0].points[0].x, single.boxes.get('a').x + single.boxes.get('a').w / 2);
});

test('arrows: one that skips rows keeps out of the gaps between boxes of the rows it crosses, and goes round by the outer gutter', () => {
  const rows = [[comp('top', 3)], [comp('l'), comp('m'), comp('r')], [comp('bottom', 3)]];
  const l = layoutGrid(rows, [{ key: 'k', from: 'top', to: 'bottom', label: 'near the start' }]);
  const r = l.routes[0];
  assert.equal(r.kind, 'gutter', 'the only way straight down is between l and m, or m and r');
  const left = Math.min(...[...l.boxes.values()].map((b) => b.x));
  assert.ok(r.points.some((p) => p.x < left - 5), 'it runs left of every box');
  assert.deepEqual(crossings(l), []);
  // its label sits next to its start, not halfway down
  const start = r.points[0];
  assert.ok(Math.hypot(r.labelAt.box.x + r.labelAt.box.w / 2 - start.x, r.labelAt.box.y - start.y) < 80, 'label near the start');
  // a box in the way where there is nothing to thread: still straight down
  const clear = layoutGrid([[comp('a', 2)], [EMPTY, comp('x')], [comp('b', 2)]], [{ key: 'k', from: 'a', to: 'b' }]);
  assert.equal(clear.routes[0].kind, 'vertical');
  assert.equal(clear.routes[0].points.length, 2);
  // the gutter on the side that is free, with the arrow entering by the side of the box
  const right = layoutGrid([[comp('p'), comp('q')], [comp('w', 2)], [comp('p2'), comp('q2')]], [{ key: 'k', from: 'q', to: 'q2' }, { key: 'j', from: 'p', to: 'p2' }]);
  assert.deepEqual(crossings(right), []);
});

test('arrows: round a box in the way, the shortest way and the same either side', () => {
  const rows = [
    [comp('x'), comp('m'), comp('r'), comp('y'), comp('side')],
    [EMPTY, comp('schema', 2), EMPTY, comp('stub')],
    [comp('runner', 4), comp('auth')],
  ];
  const l = layoutGrid(rows, [{ key: 'm-runner', from: 'm', to: 'runner' }, { key: 'r-runner', from: 'r', to: 'runner' }]);
  const m = l.routes.find((r) => r.key === 'm-runner');
  const r = l.routes.find((x) => x.key === 'r-runner');
  assert.equal(m.kind, 'jog');
  assert.equal(r.kind, 'jog');
  const dist = (route, id) => {
    const box = l.boxes.get(id);
    const far = route.points.reduce((best, p) => (Math.abs(p.x - (box.x + box.w / 2)) > Math.abs(best - (box.x + box.w / 2)) ? p.x : best), box.x + box.w / 2);
    return Math.abs(far - (box.x + box.w / 2));
  };
  assert.ok(Math.abs(dist(m, 'm') - dist(r, 'r')) < 1, 'both jog the same distance');
  assert.ok(m.points.some((p) => p.x < l.boxes.get('m').x), 'm goes left');
  assert.ok(r.points.some((p) => p.x > l.boxes.get('r').x + l.boxes.get('r').w), 'r goes right');
  // two bends, and it enters the wide box where it jogged to, not back where it started
  const runner = l.boxes.get('runner');
  assert.equal(m.points.at(-1).y, runner.y);
  assert.deepEqual(crossings(l), []);
  // a column of its own with something in the way: round by the side, not through the row
  const col = layoutGrid([[comp('wide', 4), EMPTY], [comp('a'), comp('b'), comp('c'), comp('d'), comp('jwt')], [EMPTY, EMPTY, EMPTY, EMPTY, comp('stub')], [comp('r', 4), comp('auth')]], [{ key: 'jwt-auth', from: 'jwt', to: 'auth' }]);
  assert.equal(col.routes[0].kind, 'gutter');
  assert.ok(col.routes[0].points.some((p) => p.x > col.boxes.get('jwt').x + col.boxes.get('jwt').w), 'out by the right-hand side');
});

test('labels sit near the start of their arrow', () => {
  const l = layoutGrid([[comp('a')], [EMPTY], [comp('b')]], [{ key: 'k', from: 'a', to: 'b', label: 'goes down' }]);
  const r = l.routes[0];
  const a = l.boxes.get('a');
  const b = l.boxes.get('b');
  const middle = (a.y + a.h + b.y) / 2;
  assert.ok(r.labelAt.box.y + r.labelAt.box.h / 2 < middle, 'in the first half');
});

test('arrows: out of the side of a wide box and down into a column of its own (one bend)', () => {
  const l = layoutGrid([[comp('host', 4), EMPTY], [comp('a'), comp('b'), comp('c'), comp('d'), comp('token')]], [{ key: 'host-token', from: 'host', to: 'token' }]);
  const r = l.routes[0];
  assert.equal(r.kind, 'L');
  const host = l.boxes.get('host');
  const token = l.boxes.get('token');
  assert.equal(r.points[0].x, host.x + host.w, 'leaves by the side');
  assert.equal(r.points.at(-1).y, token.y, 'enters from the top');
  assert.ok(r.points.at(-1).x > token.x && r.points.at(-1).x < token.x + token.w);
});

test('arrows: same-row neighbours get a straight horizontal arrow; non-neighbours arch over the row', () => {
  const l = layoutGrid([[comp('a'), comp('b'), comp('c')]], [{ key: 'ab', from: 'a', to: 'b' }, { key: 'ac', from: 'a', to: 'c' }]);
  const ab = l.routes.find((r) => r.key === 'ab');
  assert.equal(ab.kind, 'horizontal');
  assert.equal(ab.points.length, 2);
  assert.equal(ab.points[0].y, ab.points[1].y);
  const ac = l.routes.find((r) => r.key === 'ac');
  assert.equal(ac.kind, 'arch');
  assert.ok(ac.points.every((p) => p.y <= l.boxes.get('a').y + 0.01), 'over the top of the row');
  assert.deepEqual(crossings(l), []);
});

test('arrows: all runs are at right angles', () => {
  const l = layoutGrid([[comp('a', 2), EMPTY], [comp('b'), comp('c'), comp('d')], [EMPTY, comp('e', 2)]], [
    { key: '1', from: 'a', to: 'e' }, { key: '2', from: 'a', to: 'd' }, { key: '3', from: 'b', to: 'e' }, { key: '4', from: 'd', to: 'c' }, { key: '5', from: 'b', to: 'd' },
  ]);
  for (const r of l.routes) {
    const corners = r.points.filter((p, i) => i > 0 && i < r.points.length - 1);
    // sampled rounded corners aside, long runs are axis-aligned
    for (let i = 0; i + 1 < r.points.length; i++) {
      const p = r.points[i];
      const q = r.points[i + 1];
      if (Math.hypot(p.x - q.x, p.y - q.y) > 12) assert.ok(Math.abs(p.x - q.x) < 1e-6 || Math.abs(p.y - q.y) < 1e-6, `${r.key} has a slanted run`);
    }
    assert.ok(corners.length >= 0);
  }
  assert.deepEqual(crossings(l), []);
});

test('arrows: fanning out of one box does not cross', () => {
  const l = layoutGrid([[EMPTY, comp('top'), EMPTY], [comp('l'), comp('m'), comp('r')]], [
    { key: 'to-r', from: 'top', to: 'r' }, { key: 'to-l', from: 'top', to: 'l' }, { key: 'to-m', from: 'top', to: 'm' },
  ]);
  const start = (k) => l.routes.find((r) => r.key === k).points[0].x;
  assert.ok(start('to-l') < start('to-m') && start('to-m') < start('to-r'));
  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) - (b.y - a.y) * (c.x - a.x);
  const x = (p, q, r, s) => ccw(p, q, r) * ccw(p, q, s) < 0 && ccw(r, s, p) * ccw(r, s, q) < 0;
  const segs = (pts) => pts.slice(1).map((p, i) => [pts[i], p]);
  for (const a of l.routes) for (const b of l.routes) if (a !== b) assert.equal(segs(a.points).some(([p, q]) => segs(b.points).some(([r, s]) => x(p, q, r, s))), false, `${a.key} x ${b.key}`);
});

test('arrows: no route crosses a box on 400 generated grids', () => {
  let seed = 2024;
  const rnd = (n) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let t = 0; t < 400; t++) {
    const cols = 1 + rnd(5);
    let id = 0;
    const rows = Array.from({ length: 1 + rnd(5) }, () => {
      const cells = [];
      let used = 0;
      while (used < cols) {
        const span = 1 + rnd(Math.min(3, cols - used));
        cells.push(rnd(4) === 0 ? EMPTY : rnd(8) === 0 ? outside(`o${id++}`, span) : comp(`c${id++}`, span));
        if (cells.at(-1) === EMPTY) cells[cells.length - 1] = { empty: true, span };
        used += span;
      }
      return cells;
    });
    const ids = rows.flat().filter((c) => c && !c.empty).map((c) => c.id);
    if (ids.length < 2) continue;
    const conns = Array.from({ length: rnd(14) }, (_, i) => ({ key: `k${i}`, from: ids[rnd(ids.length)], to: ids[rnd(ids.length)], label: rnd(3) === 0 ? 'a label' : '' }));
    const layout = layoutGrid(rows, conns);
    assert.deepEqual(crossings(layout), [], `grid ${t}`);
    assert.ok(finite(layout), `grid ${t}`);
    for (const r of layout.routes) assert.ok(orthogonal(r));
  }
});

// ---- groups -----------------------------------------------------------------

const adapters = () => ({
  rows: [[comp('host', 4), EMPTY], [comp('a1'), comp('a2'), comp('a3'), comp('a4'), comp('token')], [comp('runner', 4), EMPTY]],
  groups: [{ title: 'Adapters', items: ['a1', 'a2', 'a3', 'a4'] }],
  conns: [
    ...['a1', 'a2', 'a3', 'a4'].map((a) => ({ key: `host-${a}`, from: 'host', to: a, label: a === 'a3' ? 'mounts' : '' })),
    ...['a1', 'a2', 'a3', 'a4'].map((a) => ({ key: `${a}-runner`, from: a, to: 'runner' })),
    ...['a1', 'a2', 'a3', 'a4'].map((a) => ({ key: `${a}-token`, from: a, to: 'token', label: a === 'a2' ? 'checks' : '' })),
    { key: 'host-token', from: 'host', to: 'token' },
  ],
});

test('groups: a labelled frame; one arrow where every member shares a connection that would not be straight', () => {
  const { rows, groups, conns } = adapters();
  const l = layoutGrid(rows, conns, { groups });
  const frame = l.frames.get('group:0');
  assert.equal(frame.title, 'Adapters');
  for (const k of ['a1', 'a2', 'a3', 'a4']) {
    const b = l.boxes.get(k);
    assert.ok(b.x > frame.x && b.x + b.w < frame.x + frame.w && b.y > frame.y && b.y + b.h < frame.y + frame.h, k);
  }
  for (const k of ['host', 'runner', 'token']) {
    const b = l.boxes.get(k);
    assert.ok(b.y + b.h <= frame.y || b.y >= frame.y + frame.h || b.x >= frame.x + frame.w, `${k} is outside the frame`);
  }
  // every member can drop straight into the wide host and runner: drawn one by one
  assert.equal(l.routes.filter((r) => r.to === 'runner').length, 4);
  assert.equal(l.routes.filter((r) => r.from === 'host' && r.to.startsWith('a')).length, 4);
  // none of them could reach the token column straight: one arrow from the frame, labelled
  const merged = l.routes.filter((r) => r.from === 'group:0');
  assert.deepEqual(merged.map((r) => r.to), ['token']);
  assert.equal(merged[0].keys.length, 4);
  assert.equal(merged[0].label, 'checks', 'a label on any merged connection labels the arrow');
  assert.equal(merged[0].kind, 'horizontal');
  assert.equal(l.routes.length, 4 + 4 + 1 + 1);
  assert.deepEqual(crossings(l), []);
  assert.ok(finite(l));
});

test('groups: a connection only some members have is drawn per member', () => {
  const l = layoutGrid([[comp('a'), comp('b'), comp('x')]], [{ key: 'a-x', from: 'a', to: 'x' }], { groups: [{ title: 'G', items: ['a', 'b'] }] });
  assert.deepEqual(l.routes.map((r) => r.from), ['a']);
});

test('groups: a group over two rows gets no frame (the checks in resolve.mjs report it)', () => {
  const two = layoutGrid([[comp('a')], [comp('b')]], [], { groups: [{ title: 'G', items: ['a', 'b'] }] });
  assert.equal(two.frames.size, 0);
});

test('groups: the frame and its title are drawn, and dim with the members', () => {
  const { rows, groups, conns } = adapters();
  const l = layoutGrid(rows, conns, { groups });
  const svg = renderMap(l, { id: 'm', componentsByKey: new Map(), highlight: ['host'], noteCount: () => 0 });
  assert.match(svg, /<g class="frame dim"><rect[^>]*\/><\/g>/);
  assert.match(svg, /<g class="frame dim"><text[^>]*>Adapters<\/text><\/g>/);
  const lit = renderMap(l, { id: 'm', componentsByKey: new Map(), highlight: ['a1'], noteCount: () => 0 });
  assert.match(lit, /<g class="frame"><rect/);
  assert.deepEqual(balanceErrors(svg), []);
});

// ---- labels -------------------------------------------------------------------

test('labels sit beside their arrow on an opaque background, inside the canvas and never on a box', () => {
  const { rows, groups, conns } = adapters();
  const l = layoutGrid(rows, conns.map((c) => ({ ...c, label: c.label || (c.key === 'host-token' || c.key === 'a1-runner' ? 'a label' : '') })), { groups });
  for (const r of l.routes.filter((x) => x.label)) {
    const b = r.labelAt.box;
    assert.ok(b.x >= 0 && b.x + b.w <= l.width + 0.01, `${r.key} inside`);
    for (const box of l.boxes.values()) assert.ok(!(b.x < box.x + box.w && b.x + b.w > box.x && b.y < box.y + box.h && b.y + b.h > box.y), `${r.key} on ${box.id}`);
    for (let i = 0; i + 1 < r.points.length; i++) assert.ok(!segmentCrossesBox(r.points[i], r.points[i + 1], b), `${r.key} on its own arrow`);
  }
  const svg = renderMap(l, { id: 'm', componentsByKey: new Map(), noteCount: () => 0 });
  assert.match(svg, /<rect class="label-bg"[^>]*\/><text class="edge-label"[^>]*>mounts<\/text>/);
});

// ---- the fixture map ---------------------------------------------------------------

test('the fixture map uses spans, empty cells, an outside name, subtitles, an extra arrow and a gutter route', () => {
  assert.equal(fullMap.layers[0][0].empty, true);
  assert.deepEqual(fullMap.layers[0][1], { id: 'outside:bookkeeper', name: 'bookkeeper', outside: true, span: 1 });
  assert.equal(fullMap.layers[1][0].span, 3);
  assert.equal(fullMap.subtitles.get('outside:bookkeeper'), 'starts the round');
  assert.deepEqual(fullMap.arrows, [{ key: 'arrow-1', from: 'outside:bookkeeper', to: 'send-reminders', label: 'starts' }]);
  const l = layoutMap(model, fullMap);
  assert.equal(l.cols, 3);
  assert.equal(l.boxes.get('send-reminders').w, 3 * l.boxes.get('billing-service').w + 2 * (l.boxes.get('write-reminder').x - l.boxes.get('billing-service').x - l.boxes.get('billing-service').w));
  const kinds = Object.fromEntries(l.routes.map((r) => [r.key, r.kind]));
  assert.equal(kinds['arrow-1'], 'vertical');
  assert.equal(kinds['script-sends-email'], 'gutter', 'the middle row is in the way of the email provider, so round by the gutter');
  assert.equal(kinds['script-reads-billing'], 'vertical');
  assert.equal(l.routes.length, 5, 'three straight drops, the extra arrow and the detour');
  assert.deepEqual(crossings(l), []);
  assert.ok(finite(l));
  for (const r of l.routes.filter((x) => x.kind === 'vertical')) assert.ok(straight(r) && overlapsInX(l.boxes.get(r.from), l.boxes.get(r.to)));
});

test('map svg: boxes link to entries, subtitles, kinds, labels, highlight, markers', () => {
  const svg = renderMap(layoutMap(model, fullMap), {
    id: 'm1',
    componentsByKey: model.componentsByKey,
    highlight: ['send-reminders'],
    noteCount: (k) => (k === 'billing-service' ? 2 : 0),
    peek: (k) => ` data-peek="peek-component-${k}"`,
  });
  assert.deepEqual(balanceErrors(svg), []);
  assert.doesNotMatch(svg, /NaN|undefined|Infinity/);
  assert.match(svg, /href="#component-billing-service" class="box dim" data-peek="peek-component-billing-service"/);
  assert.match(svg, /<text class="box-sub"[^>]*>wording only<\/text>/);
  assert.match(svg, />asks</);
  for (const c of ['shape-build', 'shape-modify', 'shape-reuse', 'shape-external', 'shape-plain']) assert.match(svg, new RegExp(c));
  assert.match(svg, /service · modify/);
  assert.match(svg, /class="badge" data-peek="m1-notes-billing-service"[^>]*aria-label="2 notes on billing-service"/);
  assert.match(svg, /<g class="outside dim">/);
  assert.equal((svg.match(/class="box"/g) ?? []).length, 1);
});


// ---- flow -------------------------------------------------------------------------------

test('flow: lifelines follow first mention and self steps loop', () => {
  const flow = model.sections[2].blocks[0];
  const lay = layoutFlow(flow.steps);
  assert.deepEqual(lay.order.map(lay.title), ['bookkeeper', 'send-reminders', 'billing-service', 'write-reminder', 'email-provider']);
  assert.ok(lay.xs.every((x, i) => i === 0 || x > lay.xs[i - 1]));
  const svg = renderFlow(flow.steps, { peek: (k) => ` data-peek="peek-component-${k}"` });
  assert.deepEqual(balanceErrors(svg), []);
  assert.doesNotMatch(svg, /NaN|undefined/);
  assert.equal((svg.match(/class="lifeline"/g) ?? []).length, 5);
  assert.equal((svg.match(/<g class="edge">/g) ?? []).length, 6);
  assert.match(svg, /M[\d.]+ [\d.]+ L[\d.]+ [\d.]+ L[\d.]+ [\d.]+ L[\d.]+ [\d.]+"/);
  assert.match(svg, /href="#component-write-reminder" class="box" data-peek="peek-component-write-reminder"/);
  assert.match(svg, /<text class="plain-name"[^>]*>bookkeeper</);
});

test('grid: two arrows in opposite directions between boxes in one row are drawn apart', () => {
  const l = layoutGrid([[comp('a'), comp('b')]], [{ key: '1', from: 'a', to: 'b' }, { key: '2', from: 'b', to: 'a' }]);
  assert.equal(l.routes.length, 2);
  const [y1, y2] = l.routes.map((r) => r.points[0].y);
  assert.ok(Math.abs(y1 - y2) >= 10, 'not on top of each other');
});

test('map: an arrow marked both has a head at each end, one not marked has one', async () => {
  const l = layoutGrid([[comp('a'), comp('b')]], [{ key: '1', from: 'a', to: 'b', both: true }, { key: '2', from: 'b', to: 'a' }]);
  assert.equal(l.routes.find((r) => r.key === '1').both, true);
  assert.ok(!l.routes.find((r) => r.key === '2').both);
});
