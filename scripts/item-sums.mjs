// The sum of what an item or a note of a plan says, which a rating of it
// carries as its `of`: a rating with another sum was made of another text.
//
// The sum is of all the item says, for a component also the statements of the
// requirements it lists, and of the plan's stakes, because the rater judges
// impact at those. It leaves out test cases, because correcting one
// doesn't change a rating, and levels and where an item came from, because
// recording a decision would undo the rating it is recorded with. Drafts stand
// in for what they replace, as on the review page.

import { contentHash } from 'review-viewer/review-files.mjs';
import { LoadError } from './load.mjs';
import { isObject, toList } from './util.mjs';

const SECTIONS = { component: 'components', connection: 'connections', constraint: 'constraints', 'no-go': 'no-gos' };

// Line breaks and spacing don't count, as in spec-component's goes-ahead.mjs.
const textSum = (said) => contentHash(JSON.stringify(said).replace(/(?:\s|\\+[nrt])+/g, ' '));

function statementOf(loaded, key) {
  const r = loaded.requirements.get(key);
  // never the parser's own message, which quotes the line
  if (r?.error) throw new LoadError(`requirements.${key} is not valid Gherkin`);
  return r ? [r.title, r.statement] : null;
}

function noteOf(loaded, key) {
  const { key: _, level: __, ...rest } = toList(loaded.presentation.notes).findLast((n) => isObject(n) && String(n.key) === key) ?? {};
  return rest;
}

/** The sum for one item, by its type and key (`note` for a note). A LoadError when a requirement in it can't be read. */
export function itemSum(loaded, type, key) {
  const own = loaded.spec[SECTIONS[type]]?.[key];
  const said = type === 'note' ? noteOf(loaded, key)
    : type === 'requirement' ? statementOf(loaded, key)
    : type === 'component' ? [own, toList(own?.requirements).map((ref) => [ref, statementOf(loaded, String(ref).replace(/^requirements\./, ''))])]
    : own;
  return textSum([said ?? null, loaded.spec.stakes ?? null]);
}
