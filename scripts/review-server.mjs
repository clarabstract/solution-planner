#!/usr/bin/env node
// The plan's review server: the review viewer's server (the review-viewer
// package) with the planner's adapter (review-adapter.mjs).
//
//   node review-server.mjs <solution folder> [--port n] [--name <name>] [--allow-host <name>.ts.net]... [--wake-command "<command line>"] [--wake-timeout <seconds>] [--session-id <id>] [--session-title <title>] [--reviewers-root <dir>] [--reviewer <name>]
//   node review-server.mjs watch <solution folder>
//   node review-server.mjs wait <solution folder>
//   node review-server.mjs received <solution folder>
//   node review-server.mjs reply <solution folder> <id> (--text "..." | --file <path>) [--propose-...]
//   node review-server.mjs outcome <solution folder> (--note <key> | --on <ref> | --at <address> | --finding <id>) (--text "..." | --file <path>)
//   node review-server.mjs revising <solution folder> [--minutes n]
//   node review-server.mjs revised <solution folder>
//   node review-server.mjs hub
//   node review-server.mjs restart
//   node review-server.mjs calibrate <solution folder> [--reviewers-root <dir>] [--reviewer <name>]
//   node review-server.mjs reviewer [--reviewers-root <dir>] [--reviewer <name>]
//   node review-server.mjs stamp-ticks <solution folder> --as-of <commit>[,<commit>...] [--dry-run]
//
// The first serves the review page, rendered fresh from the files on each
// request, tells the page when spec/ or the presentation changes, and keeps
// the reviewer's answers and questions in review/answers.yaml and
// review/questions.yaml (their "cases reviewed" ticks in review/ticks.yaml). The second waits for the page's questions, the
// third writes the planner's reply to one (a find-decision question's reply
// proposes a quote with --propose-quote), the fourth the planner's outcome
// on an answer. The next two mark a revision in progress, during which the
// server keeps showing the plan as it was before it. calibrate logs the
// reviewer's factor corrections; reviewer prints the reviewers root and
// reviewer it would use. The last records what was reviewed for "cases
// reviewed" ticks saved before that was recorded (stamp-ticks.mjs). See
// references/review-answers-format.md.
//
// The functions are the package's, with the planner's adapter unless another
// is passed.

import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as viewer from 'review-viewer/review-server.mjs';
import { FileError } from 'review-viewer/review-files.mjs';
import { LoadError } from './load.mjs';
import adapter from './review-adapter.mjs';
import { stampLegacyTicks } from './stamp-ticks.mjs';
import { loadRated, unratedItems } from './unrated-items.mjs';

export * from 'review-viewer/review-server.mjs';

export const startServer = (dir, opts = {}) => viewer.startServer(dir, { adapter, ...opts });
export const reply = (dir, id, text, opts = {}) => viewer.reply(dir, id, text, { adapter, ...opts });
export const outcome = (dir, address, text, opts = {}) => viewer.outcome(dir, address, text, { adapter, ...opts });
export const markRevising = (dir, minutesFlag, opts = {}) => viewer.markRevising(dir, minutesFlag, { adapter, ...opts });

// Ends a revision, unless the page would then show an item with a level made
// of what it said before: the mark stays, and with it the version from before.
export function markRevised(dir, opts = {}) {
  const err = opts.err ?? ((line) => console.error(line));
  try {
    const loaded = loadRated(dir);
    const left = loaded.ratings ? unratedItems(loaded) : []; // with no ratings the page shows no level
    if (left.length) {
      err(`Not ended: ${left.length} of the plan's items and notes have no rating made of what they say now, so the page still shows the version from before. Have them rated, then run this again:`);
      for (const { ref } of left) err(`  ${ref}`);
      return 1;
    }
  } catch (e) {
    if (!(e instanceof LoadError)) throw e;
    err(`Not ended: the revised plan can't be read, so the page still shows the version from before: ${String(e.message).split('\n')[0]}`);
    return 1;
  }
  return viewer.markRevised(dir, { adapter, ...opts });
}

const revised = {
  async run({ rest, flags, usage }) {
    const [, dir] = rest;
    if (!dir || rest.length > 2 || flags.minutes !== undefined) {
      console.error(usage());
      return 2;
    }
    if (!existsSync(dir) || adapter.check(path.resolve(dir))) {
      console.error(existsSync(dir) ? adapter.check(path.resolve(dir)) : `${dir} doesn't exist`);
      return 1;
    }
    try {
      return markRevised(dir);
    } catch (e) {
      console.error(`Failed: ${e.message}`);
      return 1;
    }
  },
};

const stampTicks = {
  valueFlags: ['as-of'],
  boolFlags: ['dry-run'],
  async run({ rest, flags, usage }) {
    const [, dir] = rest;
    if (!dir || rest.length > 2 || typeof flags['as-of'] !== 'string') {
      console.error(usage());
      return 2;
    }
    try {
      const refs = flags['as-of'].split(',').map((r) => r.trim()).filter(Boolean);
      const { stamped, left } = await stampLegacyTicks(dir, refs, { write: flags['dry-run'] !== true });
      for (const { on, ref } of stamped) console.error(`${flags['dry-run'] ? 'Would stamp' : 'Stamped'} ${on} as reviewed at ${ref}.`);
      for (const on of left) console.error(`Left ${on} unstamped: it exists at none of those commits.`);
      if (!stamped.length && !left.length) console.error('No tick without a record of what was reviewed.');
      return 0;
    } catch (e) {
      console.error(e instanceof FileError || e instanceof viewer.SourceError ? e.message : `Failed: ${e.message}`);
      return 1;
    }
  },
};

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) {
  viewer.runCli(process.argv, { adapter, commands: { 'stamp-ticks': stampTicks, revised } }).then((code) => {
    if (code !== null) process.exitCode = code;
  });
}
