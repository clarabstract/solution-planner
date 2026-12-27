#!/usr/bin/env node
// A wake command for the plan's review server that gets a question answered
// by Claude Code, headless: the review viewer's (the review-viewer package),
// with the planner's adapter when the server names none.
//
//   node wake-claude-code.mjs [--fork | --one-shot] [--model <alias>] [--claude "<command line>"] [--print-command]
//                             [--idle-timeout <s>] [--max-turns <n>] [--turn-timeout <s>] [--max-budget-usd <n>]
//                             [--context-limit <tokens>] [--max-changed-files <n>] [--warm-log <file>]
//                             [--session-id <id>] [--session-title <title>] [--max-fork-mb <n>]   (with --fork)
//
// Start the server with it from the planner's session:
//   node scripts/review-server.mjs <solution folder> --wake-command "node <skill>/scripts/wake-claude-code.mjs"
//
// See references/review-answers-format.md.

import { existsSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { main } from 'review-viewer/wake-claude-code.mjs';
import adapter from './review-adapter.mjs';

export * from 'review-viewer/wake-claude-code.mjs';

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) {
  main(process.argv.slice(2), { adapter }).then((code) => { process.exitCode = code; });
}
