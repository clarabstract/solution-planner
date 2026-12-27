#!/usr/bin/env node
// Lists the requirements a specialist decided or agreed with whose test cases
// a test specialist hasn't checked as they are now. Nobody else would notice a
// weak one: that specialist never sees cases, and the reviewer isn't asked.
//
//   node unchecked-cases.mjs <solution folder>
//
// Prints one line for each, with the sum of its wording and cases to put in
// the `of` of its `cases-checked` block (attention-rater's
// provenance-format.md, "Cases checked"). Exits 1 if there are any, and 2 if
// the plan or its provenance record can't be read. Never prints a case.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'yaml';
import { PROVENANCE_FILE } from 'review-viewer/attention.mjs';
import { LoadError, fsReader, loadSolution } from './load.mjs';
import { buildModel } from './resolve.mjs';
import { casesHash } from './review-targets.mjs';
import { isObject } from './util.mjs';

// `needs-approval` isn't here: nothing is decided until the reviewer says so
const SETTLED = ['agrees', 'decided'];
const OUTCOMES = ['adequate', 'corrected'];

const settledBySpecialist = (entry) => entry?.origin === 'specialist' || SETTLED.includes(entry?.['specialist-review']?.outcome);

// [{ ref, of, why }], in the plan's order
export function uncheckedCases(loaded, record) {
  const model = buildModel(loaded);
  const out = [];
  for (const r of model.requirements) {
    const ref = `requirements.${r.key}`;
    const entry = isObject(record) && Object.hasOwn(record, ref) ? record[ref] : null;
    if (!settledBySpecialist(entry)) continue;
    const of = casesHash(model, ref);
    const checked = entry['cases-checked'];
    if (r.error) out.push({ ref, of: null, why: 'its file is not valid Gherkin' });
    else if (!r.items?.length) out.push({ ref, of: null, why: 'it has no cases yet' });
    else if (!isObject(checked) || !checked.by || !OUTCOMES.includes(checked.outcome)) out.push({ ref, of, why: 'nobody has checked its cases' });
    else if (checked.of !== of) out.push({ ref, of, why: 'its wording or cases changed since they were checked' });
  }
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
    const left = uncheckedCases(loadSolution(full), readProvenance(fsReader(full)));
    for (const u of left) console.log(`${u.ref}${u.of ? ` [of ${u.of}]` : ''}: ${u.why}`);
    console.error(left.length ? `${left.length} to check` : 'The cases of everything a specialist decided have been checked');
    return left.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : `Failed: ${e.message}`);
    return 2;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main(process.argv.slice(2));
