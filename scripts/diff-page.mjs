// The "what changed" view's server side: builds a comparison for a source,
// draws the maps that need removed boxes or arrows shown, and writes what
// goes into the page (the comparison as JSON, those maps, the client).

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compareModels } from './diff-model.mjs';
import { SourceError, listSources, loadStates } from './diff-states.mjs';
import { layoutMap, renderMap } from './diagrams.mjs';
import { peekAttr } from './links.mjs';
import { buildModel } from './resolve.mjs';
import { readAnswers } from 'review-viewer/review-files.mjs';
import { plain } from './util.mjs';

export { SourceError, listSources };

const CLIENT_FILE = new URL('./changes-client.js', import.meta.url);

const slug = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
const sectionAddrs = (m) => {
  const used = new Map();
  return m.sections.map((s) => {
    let name = s.key || slug(s.title);
    const n = (used.get(name) ?? 0) + 1;
    used.set(name, n);
    return n > 1 ? `${name}-${n}` : name;
  });
};

// Column where each cell of a row starts.
const starts = (row) => {
  let c = 0;
  return row.map((cell) => {
    const s = c;
    c += cell.span ?? 1;
    return s;
  });
};

// Puts `cell` into `layers` at row r, column col, if the columns there are
// empty (or past the end of the row). Returns true if it fit.
function place(layers, r, col, cell) {
  while (layers.length <= r) layers.push([]);
  const row = layers[r];
  const width = row.reduce((n, c) => n + (c.span ?? 1), 0);
  if (width < col) row.push(...Array.from({ length: col - width }, () => ({ empty: true, span: 1 })));
  // split the row into single columns, check, and put back
  const OCC = { occupied: true };
  const cols = [];
  row.forEach((c) => {
    if (c.empty) for (let i = 0; i < (c.span ?? 1); i++) cols.push({ empty: true, span: 1 });
    else cols.push(c, ...Array.from({ length: (c.span ?? 1) - 1 }, () => OCC));
  });
  for (let i = col; i < col + cell.span; i++) if (cols[i] && !cols[i].empty) return false;
  cols.splice(col, Math.min(cell.span, Math.max(0, cols.length - col)), cell, ...Array.from({ length: cell.span - 1 }, () => OCC));
  layers[r] = cols.filter((c) => c !== OCC);
  return true;
}

// For every map in the new story that would have shown a removed component
// or connection, the map drawn again with them in, where the old story put
// them. Their marks are added by the client.
export function ghostMaps(oldModel, newModel, cmp) {
  const removedComps = new Set((cmp.ghosts.component ?? []).map((g) => g.key));
  const newConns = new Set(newModel.connections.map((c) => c.key));
  const removedConns = oldModel.drawable.filter((c) => !newConns.has(c.key));
  if (!removedComps.size && !removedConns.length) return {};
  const oldAddrs = sectionAddrs(oldModel);
  const out = {};
  sectionAddrs(newModel).forEach((addr, si) => {
    const s = newModel.sections[si];
    const os = oldModel.sections[oldAddrs.indexOf(addr)];
    let mapNo = 0;
    s.blocks.forEach((b, bi) => {
      if (b.type !== 'map') return;
      const oldMap = os?.blocks.filter((x) => x.type === 'map')[mapNo];
      mapNo += 1;
      const layers = b.layers.map((row) => row.map((c) => ({ ...c })));
      const ghosts = [];
      if (oldMap) {
        oldMap.layers.forEach((row, r) => {
          const st = starts(row);
          row.forEach((c, ci) => {
            if (!c.key || !removedComps.has(c.key)) return;
            const cell = { id: c.key, key: c.key, span: c.span ?? 1 };
            if (!place(layers, r, st[ci], cell)) layers.push([...Array.from({ length: st[ci] }, () => ({ empty: true, span: 1 })), cell]);
            ghosts.push(c.key);
          });
        });
      }
      const onMap = new Set(layers.flat().map((c) => c.key).filter(Boolean));
      const edges = removedConns.filter((c) => onMap.has(c.fromKey) && onMap.has(c.toKey));
      if (!ghosts.length && !edges.length) return;
      const labels = { ...(oldMap?.labels ?? {}), ...b.labels };
      // a removed box keeps the subtitle the old story gave it
      const subtitles = new Map([...(oldMap?.subtitles ?? []), ...(b.subtitles ?? [])]);
      const block = { ...b, layers, labels, subtitles };
      const layout = layoutMap({ drawable: [...newModel.drawable, ...edges] }, block);
      const byKey = new Map([...oldModel.componentsByKey, ...newModel.componentsByKey]);
      const id = `s${si + 1}-b${bi + 1}`;
      out[id] = renderMap(layout, {
        id,
        componentsByKey: byKey,
        highlight: b.highlight,
        label: plain(b.caption) || 'Component map',
        noteCount: (k) => (newModel.notesByAnchor.get(`component:${k}`) ?? []).length,
        peek: (k) => peekAttr({ type: 'component', key: k }),
        level: (k) => byKey.get(k)?.lvl ?? 'normal',
      });
    });
  });
  return out;
}

// The reviewer's verdicts on notes, as answers.yaml has them now. The file is
// a working one, often gone or never there; a broken one counts as none.
function noteVerdicts(dir) {
  try {
    return Object.fromEntries(readAnswers(path.join(dir, 'review')).filter((a) => a?.note && a.verdict).map((a) => [a.note, a.verdict]));
  } catch {
    return {};
  }
}

// The comparison for `sourceId` against the solution folder, as JSON-ready
// data. Throws SourceError for a bad source; LoadError if the folder itself
// can't be read.
export async function buildComparison(dir, sourceId, reader = undefined) {
  return (await compareSources(dir, sourceId, reader)).cmp;
}

// The comparison with the two models it was made from: { cmp, oldModel, newModel }.
export async function compareSources(dir, sourceId, reader = undefined) {
  const st = await loadStates(dir, sourceId, reader);
  const oldModel = buildModel(st.oldLoaded);
  const newModel = buildModel(st.newLoaded);
  const cmp = compareModels(oldModel, newModel, {
    oldPresentation: st.oldLoaded.presentation,
    newPresentation: st.newLoaded.presentation,
    skip: st.skip,
    problems: st.problems,
    verdicts: noteVerdicts(dir),
  });
  cmp.maps = ghostMaps(oldModel, newModel, cmp);
  cmp.source = { id: st.id, label: st.label, oldLabel: st.oldLabel, newLabel: st.newLabel };
  if (st.notice) cmp.notice = st.notice;
  return { cmp, oldModel, newModel };
}

// JSON inside a <script> element: nothing in it can close the element.
const scriptJson = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => (c === '\u2028' ? '\\u2028' : '\\u2029'));

// What goes before </body>. `config`: { mode: 'server' | 'static', source,
// comparison, error }. With no comparison and no source, the page only gets
// the control (server) or nothing at all (static).
export function changesTags({ mode, source = null, comparison = null, error = null, script = null } = {}) {
  if (mode === 'static' && !comparison) return '';
  const cfg = { mode, source, error, comparison };
  return `\n<script type="application/json" id="changes-data">${scriptJson(cfg)}</script>\n<script>${script ?? readFileSync(CLIENT_FILE, 'utf8')}</script>\n`;
}
