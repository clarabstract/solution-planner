// What a plan holds, counted: the line under the page's title, and the items
// folded away because they're rated Skip.

import { countsOf } from './resolve.mjs';
import { plural } from './util.mjs';

// A component with lines to check stays on show, whatever its level.
export const hasFlags = (x) => Boolean(x.flaggedLines?.length);

export function foldedCounts(m) {
  const n = (items) => items.filter((x) => x.lvl === 'low' && !hasFlags(x)).length;
  return [
    ['component', n(m.components)],
    ['requirement', n(m.requirements)],
    ['connection', n(m.connections)],
    ['constraint', n(m.constraints)],
    ['no-go', n(m.noGos)],
    ['note', n(m.notes)],
  ].filter(([, c]) => c);
}

export function countLine(m) {
  const c = countsOf(m);
  const high = [...m.components, ...m.requirements, ...m.connections, ...m.constraints, ...m.noGos, ...m.notes].filter((x) => x.lvl === 'high').length;
  return [
    plural(m.components.length, 'component'),
    `${plural(m.requirements.length, 'requirement')}, ${plural(c.cases, 'case')}`,
    plural(m.notes.length, 'note'),
    ...(high ? [`${high} to review`] : []),
  ].join(' · ');
}
