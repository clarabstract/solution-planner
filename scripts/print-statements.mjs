// Prints the wording of every requirement the plan lists, as YAML keyed by
// group and then name, drafts included and never a case: for a specialist's
// review bundle. (The solution folder's own statement script skips drafts.)
//
//   node print-statements.mjs <solution folder>
//
// Prints nothing if any statement can't be told apart from a case. Problems
// name the requirement and never quote its file.

import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { stringify } from 'yaml';
import { LoadError, fsReader, readRequirements, readSpec } from './load.mjs';
import { isObject, toList } from './util.mjs';

// a step with no Example above it, or a keyword Gherkin didn't take as one, is read as part of the statement
const CASE_LINE = /^\s*(?:(?:Given|When|Then|And|But)\b|\*\s|(?:Background|Examples?|Rule|Scenarios?|Scenario Outline|Scenario Template)\s*:)/m;

export function statementsOf(dir) {
  const reader = fsReader(dir);
  const { spec } = readSpec(reader);
  const files = readRequirements(reader, []);
  const refs = Object.values(isObject(spec.components) ? spec.components : {}).flatMap((c) => toList(c?.requirements));
  const keys = [...new Set(refs.map((r) => String(r).replace(/^requirements\./, '')))].sort();
  const out = {};
  const problems = [];
  for (const key of keys) {
    const r = files.get(key);
    if (!r) problems.push(`${key}: has no requirement file`);
    else if (r.error) problems.push(`${key}: is not valid Gherkin`);
    else if (!r.statement) problems.push(`${key}: has no statement`);
    else if (CASE_LINE.test(r.statement)) problems.push(`${key}: its statement holds a line that reads as part of a case`);
    else (out[r.activity] ??= {})[r.name] = r.statement.replace(/\s+/g, ' ');
  }
  return { statements: out, problems };
}

function main([dir, ...rest]) {
  if (!dir || rest.length) {
    console.error('Usage: node print-statements.mjs <solution folder>');
    return 2;
  }
  try {
    const { statements, problems } = statementsOf(path.resolve(dir));
    for (const p of problems) console.error(p);
    if (problems.length) return 1;
    process.stdout.write(stringify(statements));
    return 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : 'Failed to read the plan');
    return 1;
  }
}

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) process.exitCode = main(process.argv.slice(2));
