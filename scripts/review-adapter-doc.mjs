// The planner's adapter with the page drawn as a ReviewDoc (doc-page.mjs),
// opt-in with --doc-page until the doc page replaces the classic one.
// Everything but the page is the classic adapter's: targets keep the
// planner's own targetsOf (reviewed hashes, notes' about, walkthrough info)
// and replies the planner's own rich text, since the ids and addresses on
// the doc page are the classic ones.

import classic from './review-adapter.mjs';
import { renderDocPage } from './doc-page.mjs';

export default {
  ...classic,
  // this module, so a process the viewer starts (an answerer) loads this adapter too
  url: import.meta.url,
  render: (model, { bodyEnd = '' } = {}) => renderDocPage(model, { bodyEnd }),
  // the page script is the review viewer's bundle, read by the viewer; the
  // "what changed" view is still the classic one (compare, changesTags),
  // which reads its client script from disk without clientFiles
  clientFiles: undefined,
  codeFiles: [],
};
