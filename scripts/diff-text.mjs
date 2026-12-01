// Small diffs of text and lists, with no knowledge of plans.

const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

// Longest common subsequence of two lists, as [op, item] with op '=', '-' or '+'.
export function seqDiff(a, b, same = (x, y) => x === y) {
  const n = a.length;
  const m = b.length;
  if (n * m > 4e6) return [...a.map((x) => ['-', x]), ...b.map((x) => ['+', x])];
  const t = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = same(a[i], b[j]) ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (same(a[i], b[j])) out.push(['=', b[j++]]), i++;
    else if (t[i + 1][j] >= t[i][j + 1]) out.push(['-', a[i++]]);
    else out.push(['+', b[j++]]);
  }
  while (i < n) out.push(['-', a[i++]]);
  while (j < m) out.push(['+', b[j++]]);
  return out;
}

// Word-level diff of prose, whitespace normalised, runs of one op merged.
export function wordDiff(oldText, newText) {
  const tok = (s) => norm(s).match(/\S+/g) ?? [];
  const out = [];
  for (const [op, w] of seqDiff(tok(oldText), tok(newText))) {
    const last = out[out.length - 1];
    if (last && last[0] === op) last[1] += ` ${w}`;
    else out.push([op, w]);
  }
  return out;
}

// Dice coefficient over word bags: 1 is identical, 0 shares nothing.
export function similarity(a, b) {
  const bag = (s) => {
    const m = new Map();
    for (const w of norm(s).toLowerCase().match(/[a-z0-9]+/g) ?? []) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  };
  const x = bag(a);
  const y = bag(b);
  let both = 0;
  let total = 0;
  for (const [w, c] of x) both += Math.min(c, y.get(w) ?? 0), total += c;
  for (const c of y.values()) total += c;
  return total ? (2 * both) / total : 1;
}
