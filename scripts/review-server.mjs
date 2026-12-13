#!/usr/bin/env node
// The plan's review server: the review viewer's server (the review-viewer
// package) with the planner's adapter (review-adapter.mjs).
//
//   node review-server.mjs <solution folder> [--doc-page] [--port n] [--allow-host <hostname>]... [--wake-command "<command line>"] [--wake-timeout <seconds>] [--session-id <id>] [--session-title <title>] [--token <value> | --new-token] [--reviewers-root <dir>] [--reviewer <name>]
//   node review-server.mjs watch <solution folder>
//   node review-server.mjs reply <solution folder> <id> (--text "..." | --file <path>) [--propose-...]
//   node review-server.mjs outcome <solution folder> (--note <key> | --on <ref> | --at <address> | --finding <id>) (--text "..." | --file <path>)
//   node review-server.mjs revising <solution folder> [--minutes n]
//   node review-server.mjs revised <solution folder>
//   node review-server.mjs calibrate <solution folder> [--reviewers-root <dir>] [--reviewer <name>]
//   node review-server.mjs reviewer [--reviewers-root <dir>] [--reviewer <name>]
//   node review-server.mjs stamp-ticks <solution folder> --as-of <commit>[,<commit>...] [--dry-run]
//
// The first serves the review page, rendered fresh from the files on each
// request, tells the page when spec/ or the presentation changes, and keeps
// the reviewer's answers and questions in review/answers.yaml and
// review/questions.yaml. The second waits for the page's questions, the
// third writes the planner's reply to one (a find-decision question's reply
// proposes a quote with --propose-quote), the fourth the planner's outcome
// on an answer. The next two mark a revision in progress, during which the
// server keeps showing the plan as it was before it. calibrate logs the
// reviewer's factor corrections; reviewer prints the reviewers root and
// reviewer it would use. The last records what was reviewed for "cases
// reviewed" ticks saved before that was recorded (stamp-ticks.mjs). See
// references/review-answers-format.md.
//
// --doc-page, with any command, draws the page as a ReviewDoc
// (review-adapter-doc.mjs) instead of the classic page; opt-in until it
// replaces it.
//
// The functions are the package's, with the planner's adapter unless another
// is passed.

import { pathToFileURL } from 'node:url';
import * as viewer from 'review-viewer/review-server.mjs';
import { FileError } from 'review-viewer/review-files.mjs';
import adapter from './review-adapter.mjs';
import docAdapter from './review-adapter-doc.mjs';
import { stampLegacyTicks } from './stamp-ticks.mjs';

export * from 'review-viewer/review-server.mjs';

export const startServer = (dir, opts = {}) => viewer.startServer(dir, { adapter, ...opts });
export const reply = (dir, id, text, opts = {}) => viewer.reply(dir, id, text, { adapter, ...opts });
export const outcome = (dir, address, text, opts = {}) => viewer.outcome(dir, address, text, { adapter, ...opts });
export const markRevising = (dir, minutesFlag, opts = {}) => viewer.markRevising(dir, minutesFlag, { adapter, ...opts });
export const markRevised = (dir, opts = {}) => viewer.markRevised(dir, { adapter, ...opts });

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

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  // --doc-page picks the adapter and is not the viewer's flag, so it goes before runCli reads the rest
  const argv = process.argv.filter((a) => a !== '--doc-page');
  const picked = argv.length < process.argv.length ? docAdapter : adapter;
  viewer.runCli(argv, { adapter: picked, commands: { 'stamp-ticks': stampTicks } }).then((code) => {
    if (code !== null) process.exitCode = code;
  });
}
