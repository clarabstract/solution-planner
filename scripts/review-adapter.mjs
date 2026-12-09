// The solution planner's adapter for the review viewer: what a solution
// folder's review page is made of, and how to read, draw and compare it. The
// viewer (server, answers and questions, revisions, waking an answerer)
// never reads the folder's files or knows the plan's shape except through
// this. See docs/review-viewer-design.md.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRater } from 'review-viewer/attention.mjs';
import { LoadError, loadSolution, plannerReader } from './load.mjs';
import { buildComparison, changesTags } from './diff-page.mjs';
import { rich } from './links.mjs';
import { renderPage } from './page.mjs';
import { PLAN_FILES } from './plan-files.mjs';
import { buildModel, problemLines } from './resolve.mjs';
import { targetsOf } from './review-targets.mjs';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FORMAT_REF = path.join(SKILL_DIR, 'references', 'review-answers-format.md');
const SKILLS_DIR = path.resolve(SKILL_DIR, '..');
const fwd = (p) => p.replace(/\\/g, '/');

export default {
  name: 'solution-planner',
  // what the command line calls the folder under review
  folderLabel: 'solution folder',
  // this module, so a process the viewer starts (an answerer) can load it too
  url: import.meta.url,
  // the command line the viewer's reply and outcome commands are run with
  cli: fileURLToPath(new URL('./review-server.mjs', import.meta.url)),

  // Why `dir` can't be reviewed at all, or null.
  check: (dir) => (existsSync(path.join(dir, 'spec')) ? null : `${dir} has no spec/ folder`),

  // Levels come from review/attention.json. A rated ref is an item's reference, or notes.<key>.
  attention: {
    targetOf: (ref) => (ref.startsWith('notes.') ? `note:${ref.slice('notes.'.length)}` : `on:${ref}`),
    rater: () => loadRater([process.env.ATTENTION_RATER_DIR, path.join(SKILLS_DIR, 'attention-rater')]),
  },

  // Which files make the plan (globs and rules relative to the folder).
  files: PLAN_FILES,

  // The plan, from the disk or from `reader` (see readers.mjs): { model,
  // lines }, lines being its check results. A LoadError is the plan's own
  // problem (see isLoadError), shown by its message alone.
  load(dir, reader = undefined) {
    const model = buildModel(loadSolution(dir, reader ? plannerReader(reader) : undefined));
    return { model, lines: problemLines(model) };
  },
  isLoadError: (e) => e instanceof LoadError,

  // The page. bodyEnd goes before </body>.
  render: (model, { bodyEnd = '' } = {}) => renderPage(model, { bodyEnd }),
  title: (model) => model.name,
  targets: targetsOf,
  // Text in a reply or an outcome besides its Markdown: {references} link to the plan.
  richText: (model) => (s) => rich(model, s),

  // "What changed": the comparison for a source, and what goes in the page for it.
  // What goes before </body> for that view: `files` are the client scripts
  // as read for this page (see clientFiles).
  compare: (dir, source, reader) => buildComparison(dir, source, reader),
  changesTags: ({ files, ...cfg }) => changesTags({ ...cfg, script: files?.['changes-client.js'] }),
  // the planner's own client script for that view, read for every page like the viewer's
  clientFiles: { 'changes-client.js': new URL('./changes-client.js', import.meta.url) },
  // read once by the renderer, so part of the code a page was served by
  codeFiles: [new URL('./page-script.js', import.meta.url)],

  answerer: {
    // what a session that knows only what's on disk reads before its first answer
    readFirst: (dir) => `You are a new session and know only what is on disk. Before answering, read the spec in ${fwd(path.join(dir, 'spec'))}, the presentation in ${fwd(path.join(dir, 'review', 'presentation.yaml'))}, and ${fwd(FORMAT_REF)}.`,
    // the folders it may read: never wider than the folder, and the skill's references
    readable: (dir) => [dir, SKILL_DIR],
    held: (copy) => `The planner is revising the plan right now, so the files in spec/ and review/presentation*.yaml may be half-edited. The reviewer sees the version from before the revision, and asks about that one. It is copied, with the same layout, to ${copy}: read the spec, the requirement files and the presentation from there instead, and answer about that version. If the question touches something the revision may change, say so briefly.`,
    unfinished: "The planner's last revision of the plan didn't finish cleanly, so the files may be half-edited. If something in them looks inconsistent, say so rather than explaining it away.",
  },
};
