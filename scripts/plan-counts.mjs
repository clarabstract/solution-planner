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
  // how much is left to decide is the page's own live count, beside its status
  return [
    plural(m.components.length, 'component'),
    `${plural(m.requirements.length, 'requirement')}, ${!c.cases && m.requirements.some((r) => r.awaitsCases) ? 'no test cases yet' : plural(c.cases, 'test case')}`,
    plural(m.notes.length, 'note'),
  ].join(' · ');
}
