// Which files make up a plan under review (readers as in readers.mjs): the adapter's `files` (see
// review-adapter.mjs). Kept apart from the adapter so the planner's own
// diff and revision code can use the same rules without importing it.

import { RATINGS_FILE } from 'review-viewer/attention.mjs';
import { PRESENTATION_FILES, SPEC_FILES, plannerReader } from './load.mjs';

const NAME = '[A-Za-z0-9][A-Za-z0-9_-]*';
const REQUIREMENT_PATH = new RegExp(`^spec/requirements/(${NAME})/(${NAME}(?:\\.draft)?\\.feature)$`);
const FIXED_PATHS = new Set([SPEC_FILES.draft, SPEC_FILES.approved, PRESENTATION_FILES.draft, PRESENTATION_FILES.approved, RATINGS_FILE]);

// Drafts beside approved files, by name, for the "draft" source.
function drafts(base) {
  const reader = plannerReader(base);
  const found = [];
  if (reader.exists(SPEC_FILES.draft) && reader.exists(SPEC_FILES.approved)) found.push('the spec');
  const files = reader.requirementFiles();
  const names = new Set(files.map((f) => `${f.group}/${f.file}`));
  for (const { group, file } of files) {
    if (file.endsWith('.draft.feature') && names.has(`${group}/${file.slice(0, -'.draft.feature'.length)}.feature`)) {
      found.push(`${group}.${file.slice(0, -'.draft.feature'.length)}`);
    }
  }
  if (reader.exists(PRESENTATION_FILES.draft) && reader.exists(PRESENTATION_FILES.approved)) found.push('the presentation');
  return found;
}

// The files a render reads, as they are now, relative to the folder.
function snapshot(base) {
  const reader = plannerReader(base);
  const rels = [SPEC_FILES.draft, SPEC_FILES.approved, PRESENTATION_FILES.draft, PRESENTATION_FILES.approved, RATINGS_FILE].filter((r) => reader.exists(r));
  for (const { group, file } of reader.requirementFiles()) rels.push(`spec/requirements/${group}/${file}`);
  return rels;
}

export const PLAN_FILES = {
  // a change to one of these offers the reviewer a reload
  watch: ['spec/**', 'review/presentation*.yaml', 'review/attention.json'],
  // the files a past state (a git commit) is read from
  state: (rel) => FIXED_PATHS.has(rel) || REQUIREMENT_PATH.test(rel),
  snapshot,
  drafts,
};
