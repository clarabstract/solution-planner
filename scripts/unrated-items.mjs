#!/usr/bin/env node
// Lists the items and notes of a plan that have no rating made of what they
// say now, for the attention-rater. A rating says which text it was made of,
// in its `of`: one of another text, or that doesn't say, counts for nothing.
//
//   node unrated-items.mjs <solution folder> [--all]
//
// Prints a line for each, `<ref> [of <sum>]`, the reference its rating has
// (`notes.<key>` for a note) and the sum the rater puts in its `of`. How many
// have no rating, and how many have one of another text, goes to stderr. When
// there are none it prints a line starting NONE LEFT, so silence never means
// they're all rated. Exits 0 then, 1 if there are any, and 2 if the plan or its
// ratings can't be read.
//
// --all prints every item and exits 0: for the sum that mark-decided.mjs
// takes as --wording.
// item-sums.mjs says what the sum is of.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { itemSum } from './item-sums.mjs';
import { LoadError, loadSolution } from './load.mjs';
import { buildModel } from './resolve.mjs';
import { targetsOf } from './review-targets.mjs';

/** The sum of every item and note, by the reference its rating has. */
export function itemSums(loaded) {
  const { notes, items } = targetsOf(buildModel(loaded));
  return new Map([...items.map((i) => [i.on, itemSum(loaded, i.type, i.key)]), ...notes.map((n) => [`notes.${n.note}`, itemSum(loaded, 'note', n.note)])]);
}

/** [{ ref, of, rated }] for each whose rating isn't of what it says now. */
export function unratedItems(loaded) {
  const ratings = loaded.ratings?.items ?? {};
  return [...itemSums(loaded)].filter(([ref, of]) => !ratings[ref]?.level || ratings[ref].of !== of).map(([ref, of]) => ({ ref, of, rated: Boolean(ratings[ref]?.level) }));
}

/** The plan. A ratings file that can't be read is there, so its items aren't called unrated: that is an error, when `strict`. */
export function loadRated(dir, { strict = true } = {}) {
  const loaded = loadSolution(path.resolve(dir));
  if (strict && !loaded.ratings && fs.existsSync(path.join(path.resolve(dir), 'review', 'attention.json'))) throw new LoadError("review/attention.json can't be read");
  return loaded;
}

function main(args) {
  const all = args.includes('--all');
  const [dir, ...rest] = args.filter((a) => a !== '--all');
  if (!dir || dir.startsWith('-') || rest.length) {
    console.error('Usage: node unrated-items.mjs <solution folder> [--all]');
    return 2;
  }
  try {
    const loaded = loadRated(dir, { strict: !all });
    if (all) {
      for (const [ref, of] of itemSums(loaded)) console.log(`${ref} [of ${of}]`);
      return 0;
    }
    const left = unratedItems(loaded);
    for (const { ref, of } of left) console.log(`${ref} [of ${of}]`);
    if (!left.length) console.log('NONE LEFT: every item and note has a rating made of what it says now');
    else console.error(`${left.length} to be rated: ${left.filter((u) => !u.rated).length} with no rating, ${left.filter((u) => u.rated).length} with one of another text`);
    return left.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : 'Failed to read the plan');
    return 2;
  }
}

// The real path, so it also runs when started through a link to the skill's folder.
const startedAs = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) process.exitCode = main(process.argv.slice(2));
