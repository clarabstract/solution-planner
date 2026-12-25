// The component map, the decision chart and the sequence flow: drawn by the review
// viewer, from the data its diagrams.mjs gives; laying out a plan's map from its connections is here.

import { layoutGrid } from 'review-viewer/diagrams.mjs';

export { decisionProblems } from 'review-viewer/decision-layout.mjs';
export { layoutFlow, layoutGrid, mapDiagram, segmentCrossesBox, spreadVerticals } from 'review-viewer/diagrams.mjs';

export function layoutMap(model, block) {
  const conns = model.drawable.map((c) => ({ key: c.key, from: c.fromKey, to: c.toKey, label: block.labels[c.key] ?? '' }));
  for (const a of block.arrows ?? []) conns.push({ key: a.key, from: a.from, to: a.to, label: a.label, both: a.both });
  return layoutGrid(block.layers, conns, { groups: block.groups ?? [], subtitles: block.subtitles ?? new Map() });
}
