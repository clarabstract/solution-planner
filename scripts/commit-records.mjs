#!/usr/bin/env node
// Commits a solution folder's review records with the shared script in the
// spec-component skill (its scripts/commit-records.mjs, run as --kind plan),
// which holds the one list of record files and all the logic.
//
//   node commit-records.mjs <solution folder> [-m "<message>"] [--spec-component <dir>]
//
// It finds the spec-component skill folder from, in order: --spec-component,
// the SPEC_COMPONENT_DIR environment variable, or the skill folder next to
// this one (../spec-component). What it prints is the shared script's.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SHARED = path.join('scripts', 'commit-records.mjs');

// The shared script's path, or an Error saying where it was looked for.
export function findShared({ flag, env = process.env.SPEC_COMPONENT_DIR } = {}) {
  const given = flag ?? (env || undefined);
  const dir = given ?? path.join(SKILLS_DIR, 'spec-component');
  const file = path.join(path.resolve(dir), SHARED);
  if (fs.existsSync(file)) return file;
  const from = flag ? '--spec-component' : given ? 'SPEC_COMPONENT_DIR' : 'the skill folder next to solution-planner';
  return new Error(`Can't find the shared commit script at ${file} (from ${from}). Install the spec-component skill next to this one, or point SPEC_COMPONENT_DIR or --spec-component at its folder. Nothing was committed.`);
}

export async function runCli(argv) {
  const args = argv.slice(2);
  let flag;
  const rest = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--spec-component') flag = args[++i];
    else rest.push(args[i]);
  }
  const shared = findShared({ flag });
  if (shared instanceof Error) {
    console.error(shared.message);
    return 1;
  }
  const { runCli: runShared } = await import(pathToFileURL(shared).href);
  return runShared([argv[0], shared, '--kind', 'plan', ...rest]);
}

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) {
  process.exitCode = await runCli(process.argv);
}
