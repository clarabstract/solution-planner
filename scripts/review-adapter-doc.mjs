// The planner's adapter with the page drawn as a ReviewDoc (doc-page.mjs),
// opt-in with --doc-page until the doc page replaces the classic one.
// Targets keep the planner's own targetsOf (reviewed hashes, notes' about,
// walkthrough info) and replies the planner's own rich text, since the ids
// and addresses on the doc page are the classic ones. "What changed" is the
// planner's comparison in review-viewer's shape (diff-doc.mjs), drawn by the
// viewer's bundle: no client script of the planner's own.

import { changesTags } from 'review-viewer/review-doc.mjs';
import classic from './review-adapter.mjs';
import { buildDocComparison } from './diff-doc.mjs';
import { renderDocPage } from './doc-page.mjs';

const { clientFiles, ...rest } = classic;

export default {
  ...rest,
  // this module, so a process the viewer starts (an answerer) loads this adapter too
  url: import.meta.url,
  render: (model, opts = {}) => renderDocPage(model, opts),
  compare: (dir, source, reader) => buildDocComparison(dir, source, reader),
  changesTags: ({ files, ...cfg }) => changesTags(cfg),
  codeFiles: [],
};
