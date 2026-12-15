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
import { changesTags } from 'review-viewer/review-doc.mjs';
import { buildDocComparison } from './diff-doc.mjs';
import { renderDocPage } from './doc-page.mjs';
import { linkOf } from './links.mjs';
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

  // The page, a ReviewDoc drawn by the viewer (doc-page.mjs). bodyEnd goes before </body>.
  render: (model, opts = {}) => renderDocPage(model, opts),
  title: (model) => model.name,
  targets: targetsOf,
  // {references} in a reply or an outcome link to the plan; code is only code.
  linkOf: (model) => (name, { code }) => (code ? null : linkOf(model, name)),

  // "What changed": the planner's comparison for a source, in the shape the
  // viewer's bundle draws (diff-doc.mjs), and what goes before </body> for it.
  compare: (dir, source, reader) => buildDocComparison(dir, source, reader),
  changesTags: ({ files, ...cfg }) => changesTags(cfg),

  answerer: {
    // what a session that knows only what's on disk reads before its first answer
    readFirst: (dir) => `You are a new session and know only what is on disk. Before answering, read the spec in ${fwd(path.join(dir, 'spec'))}, the presentation in ${fwd(path.join(dir, 'review', 'presentation.yaml'))}, and ${fwd(FORMAT_REF)}.`,
    // the folders it may read: never wider than the folder, and the skill's references
    readable: (dir) => [dir, SKILL_DIR],
    held: (copy) => `The planner is revising the plan right now, so the files in spec/ and review/presentation*.yaml may be half-edited. The reviewer sees the version from before the revision, and asks about that one. It is copied, with the same layout, to ${copy}: read the spec, the requirement files and the presentation from there instead, and answer about that version. If the question touches something the revision may change, say so briefly.`,
    unfinished: "The planner's last revision of the plan didn't finish cleanly, so the files may be half-edited. If something in them looks inconsistent, say so rather than explaining it away.",
  },
};
