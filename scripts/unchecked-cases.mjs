#!/usr/bin/env node
// Lists the requirements the security specialist decided or agreed with whose
// test cases haven't been checked as they are now. Nobody else would notice a
// weak one: that specialist never sees cases, and the reviewer isn't asked.
//
//   node unchecked-cases.mjs <solution folder>
//
// A check counts when the reviewer made it, with a quote, or a specialist that
// their profile names (found as attention-rater does: REVIEWERS_ROOT and
// REVIEWER, or the settings).
//
// Prints one line for each, with the sum of its wording and cases to put in
// the `of` of its `cases-checked` block (attention-rater's
// provenance-format.md, "Cases checked"), and one for anything that could hide
// one: a decided entry that matches no requirement, a file that can't be read.
// When there are none it prints a line starting NONE LEFT, so silence never
// means they're all checked. Exits 0 then, 1 if there are any, and 2 if the
// plan or its provenance record can't be read. Never prints a case.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { PROVENANCE_FILE } from 'review-viewer/attention.mjs';
import { readProfile, resolveReviewer } from 'review-viewer/reviewer.mjs';
import { specialistKey } from 'review-viewer/util.mjs';
import { LoadError, countCases, fsReader, loadSolution } from './load.mjs';
import { buildModel } from './resolve.mjs';
import { casesHash } from './review-targets.mjs';
import { isObject } from './util.mjs';

const OUTCOMES = ['adequate', 'corrected'];

// a specialist's name, however it's written: as the profile's table has it, or in kebab-case
const nameKey = (name) => String(name ?? '').replace(/^\s*specialist agent:\s*/i, '').split(',')[0].trim().toLowerCase().replace(/[-_\s]+/g, ' ');
const decidedBy = (entry) => [entry.specialist, entry['specialist-review']?.specialist].filter(Boolean).map(nameKey);
// one that doesn't say which specialist may be the security one's
// The block of a `told` entry keeps, in `decision`, what the security
// specialist it names decided of the item before the reviewer did (`decided`),
// or what they approved: the page leaves that one at `needs-approval`. With no
// `decision` all of it is the reviewer's, and on any other entry nothing is
// decided until they say so.
const blockDecides = ({ origin, 'specialist-review': block }) => block?.outcome === 'agrees'
  || (origin === 'told' && ['decided', 'needs-approval'].includes(block?.outcome) && Boolean(String(block.specialist ?? '').trim()) && Boolean(String(block.decision ?? '').trim()));
const settledBySecurity = (entry) => isObject(entry) && (entry.origin === 'specialist' || blockDecides(entry))
  && (!decidedBy(entry).length || decidedBy(entry).some((name) => /\bsecurity\b/.test(name)));

// Who may have checked the cases: a specialist that the reviewer's profile
// names, or the reviewer, as `reviewer` or by one of `reviewers`, their own
// name, and nothing beside it: an agent's name can hold that word too.
const isAuthor = (by) => /\b(?:planner|author)\b/i.test(by);
const isReviewer = (by, reviewers) => ['reviewer', ...reviewers.filter((name) => name.trim())].some((name) => nameKey(name) === nameKey(by) && !by.includes(','));

// What else the record has entries for, none of which has cases.
const NO_CASES = /^(?:solution-spec\.|notes\.|finding:)/;

const CHANGED = 'its wording or cases changed since they were checked';

// The specialists in the first column named so of a table in the profile.
function specialistsOf(profile) {
  const out = new Set();
  let at = null;
  for (const line of String(profile ?? '').split(/\r?\n/)) {
    const row = line.trim().startsWith('|') ? line.trim().slice(1).split('|').map((c) => c.trim()) : null;
    if (!row) at = null;
    else if (at === null) at = row.findIndex((c) => /^specialist$/i.test(c));
    else if (row[at] && !/^:?-+:?$/.test(row[at])) out.add(specialistKey(row[at]));
  }
  return out;
}

// [{ ref, of, why }]: the plan's requirements in its order, then the record's
// entries that match none, then what couldn't be read (with no ref)
export function uncheckedCases(loaded, record, { reviewers = [], specialists = new Set() } = {}) {
  const model = buildModel(loaded);
  const out = [];
  const prefix = `${loaded.spec.solution}:`;
  const entries = Object.entries(isObject(record) ? record : {}).map(([key, entry]) => ({ key, ref: key.startsWith(prefix) ? key.slice(prefix.length) : key, entry }));
  for (const r of model.requirements) {
    const ref = `requirements.${r.key}`;
    // never the parser's own message, which quotes the line
    if (r.error) {
      out.push({ ref, of: null, why: 'its file is not valid Gherkin' });
      continue;
    }
    const entry = entries.find((e) => e.ref === ref && settledBySecurity(e.entry))?.entry;
    if (!entry) continue;
    const of = casesHash(model, ref);
    const checked = entry['cases-checked'];
    if (countCases(r.items ?? []) === 0) out.push({ ref, of: null, why: 'it has no cases yet' });
    else if (!isObject(checked) || !checked.by || !OUTCOMES.includes(checked.outcome)) out.push({ ref, of, why: 'nobody has checked its cases' });
    else if (decidedBy(entry).includes(nameKey(checked.by))) out.push({ ref, of, why: 'the specialist that decided it is down as having checked its cases, which it never sees' });
    else if (isAuthor(String(checked.by))) out.push({ ref, of, why: "the plan's author is down as having checked its cases, which it wrote" });
    else if (specialists.has(specialistKey(checked.by)) && !String(checked.by).includes(',')) {
      if (checked.of !== of) out.push({ ref, of, why: CHANGED });
    } else if (!isReviewer(String(checked.by), reviewers)) out.push({ ref, of, why: "who is down as having checked its cases is neither the reviewer nor a specialist that the reviewer's profile names" });
    // without their words it's only an agent saying that they settled it
    else if (!(typeof checked.quote === 'string' && checked.quote.trim())) out.push({ ref, of, why: 'it says the reviewer settled its cases, with no quote of what they said' });
    else if (checked.of !== of) out.push({ ref, of, why: CHANGED });
  }
  const known = new Set(model.requirements.map((r) => `requirements.${r.key}`));
  for (const { key, ref, entry } of entries) {
    if (settledBySecurity(entry) && !known.has(ref) && !NO_CASES.test(ref)) out.push({ ref: key, of: null, why: 'the security specialist decided it, and it matches no requirement file' });
  }
  for (const p of loaded.loadProblems ?? []) if (!p.startsWith('Requirement file ')) out.push({ ref: null, of: null, why: p });
  return out;
}

export function readProvenance(reader) {
  if (!reader.exists(PROVENANCE_FILE)) throw new LoadError(`There is no ${PROVENANCE_FILE}, so nothing says what a specialist decided`);
  let record;
  try {
    record = parse(reader.read(PROVENANCE_FILE), { logLevel: 'error' });
  } catch (e) {
    throw new LoadError(`Cannot parse ${PROVENANCE_FILE}: ${e.message.split('\n')[0]}`);
  }
  if (!isObject(record)) throw new LoadError(`${PROVENANCE_FILE} is not a YAML mapping`);
  return record;
}

function main([dir, ...rest]) {
  if (!dir || rest.length) {
    console.error('Usage: node unchecked-cases.mjs <solution folder>');
    return 2;
  }
  try {
    const full = path.resolve(dir);
    const loaded = loadSolution(full);
    // whoever the ratings were made for, and whoever reviews on this computer
    const { root, reviewer } = resolveReviewer({ ratedFor: loaded.ratings?.reviewer });
    const reviewers = [loaded.ratings?.reviewer, reviewer].filter((name) => typeof name === 'string');
    const specialists = specialistsOf(root && reviewer ? readProfile(root, reviewer).text : '');
    const left = uncheckedCases(loaded, readProvenance(fsReader(full)), { reviewers, specialists });
    for (const u of left) console.log(!u.ref ? u.why : `${u.ref}${u.of ? ` [of ${u.of}]` : ''}: ${u.why}`);
    if (left.length) console.error(`${left.length} to settle`);
    else console.log('NONE LEFT: the cases of everything the security specialist decided have been checked');
    return left.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : `Failed: ${e.message}`);
    return 2;
  }
}

// The real path, so it also runs when started through a link to the skill's folder.
const startedAs = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) process.exitCode = main(process.argv.slice(2));
