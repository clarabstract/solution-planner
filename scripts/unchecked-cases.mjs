#!/usr/bin/env node
// Lists the requirements a specialist decided or agreed with whose test cases
// a test specialist hasn't checked as they are now. Nobody else would notice a
// weak one: that specialist never sees cases, and the reviewer isn't asked.
//
//   node unchecked-cases.mjs <solution folder>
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
import { resolveReviewer } from 'review-viewer/reviewer.mjs';
import { LoadError, countCases, fsReader, loadSolution } from './load.mjs';
import { buildModel } from './resolve.mjs';
import { casesHash } from './review-targets.mjs';
import { isObject } from './util.mjs';

// `needs-approval` isn't here: nothing is decided until the reviewer says so
const SETTLED = ['agrees', 'decided'];
const OUTCOMES = ['adequate', 'corrected'];

const settledBySpecialist = (entry) => entry?.origin === 'specialist' || SETTLED.includes(entry?.['specialist-review']?.outcome);

// a specialist's name, however it's written: as the profile's table has it, or in kebab-case
const nameKey = (name) => String(name ?? '').replace(/^\s*specialist agent:\s*/i, '').split(',')[0].trim().toLowerCase().replace(/[-_\s]+/g, ' ');
const decidedBy = (entry) => [entry.specialist, entry['specialist-review']?.specialist].filter(Boolean).map(nameKey);

// Whether who is down as having checked the cases is the plan's author, or
// names the reviewer: by their role, or by one of `reviewers`, their own name.
const isAuthor = (by) => /\b(?:planner|author)\b/i.test(by);
const words = (s) => ` ${s.toLowerCase().split(/[^\p{L}\p{N}]+/u).join(' ')} `;
const isReviewer = (by, reviewers) => /reviewer|\b(?:person|user)\b/i.test(by) || reviewers.some((name) => words(name).trim() && words(by).includes(words(name)));

// What else the record has entries for, none of which has cases.
const NO_CASES = /^(?:solution-spec\.|notes\.|finding:)/;

// [{ ref, of, why }]: the plan's requirements in its order, then the record's
// entries that match none, then what couldn't be read (with no ref)
export function uncheckedCases(loaded, record, reviewers = []) {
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
    const entry = entries.find((e) => e.ref === ref && settledBySpecialist(e.entry))?.entry;
    if (!entry) continue;
    const of = casesHash(model, ref);
    const checked = entry['cases-checked'];
    if (countCases(r.items ?? []) === 0) out.push({ ref, of: null, why: 'it has no cases yet' });
    else if (!isObject(checked) || !checked.by || !OUTCOMES.includes(checked.outcome)) out.push({ ref, of, why: 'nobody has checked its cases' });
    else if (decidedBy(entry).includes(nameKey(checked.by))) out.push({ ref, of, why: 'the specialist that decided it is down as having checked its cases, which it never sees' });
    else if (isAuthor(String(checked.by))) out.push({ ref, of, why: "the plan's author is down as having checked its cases, which it wrote" });
    // without their words it's only an agent saying that they settled it
    else if (isReviewer(String(checked.by), reviewers) && !(typeof checked.quote === 'string' && checked.quote.trim())) out.push({ ref, of, why: 'it says the reviewer settled its cases, with no quote of what they said' });
    else if (checked.of !== of) out.push({ ref, of, why: 'its wording or cases changed since they were checked' });
  }
  const known = new Set(model.requirements.map((r) => `requirements.${r.key}`));
  for (const { key, ref, entry } of entries) {
    if (settledBySpecialist(entry) && !known.has(ref) && !NO_CASES.test(ref)) out.push({ ref: key, of: null, why: 'a specialist decided it, and it matches no requirement file' });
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
    const reviewers = [loaded.ratings?.reviewer, resolveReviewer().reviewer].filter((name) => typeof name === 'string');
    const left = uncheckedCases(loaded, readProvenance(fsReader(full)), reviewers);
    for (const u of left) console.log(!u.ref ? u.why : `${u.ref}${u.of ? ` [of ${u.of}]` : ''}: ${u.why}`);
    if (left.length) console.error(`${left.length} to settle`);
    else console.log('NONE LEFT: the cases of everything a specialist decided have been checked');
    return left.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : `Failed: ${e.message}`);
    return 2;
  }
}

// The real path, so it also runs when started through a link to the skill's folder.
const startedAs = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) process.exitCode = main(process.argv.slice(2));
