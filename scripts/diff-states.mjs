// The planner's side of a "what changed" view: diff-sources.mjs finds the two
// sides of a source and gives a reader for each; this loads each side as a
// solution, in loadSolution's shape. An old side whose spec or presentation
// is missing or doesn't parse is compared against the new side's instead.

import { LoadError, PRESENTATION_FILES, SPEC_FILES, fsReader, loadSolution, plannerReader, readPresentation, readItemRatings, readRequirements, readSpec } from './load.mjs';
import { SourceError, listSources as listFor, resolveSides } from 'review-viewer/diff-sources.mjs';
import { RATINGS_FILE } from 'review-viewer/attention.mjs';
import { PLAN_FILES } from './plan-files.mjs';

export { SourceError };

// Reads a side part by part. A spec or presentation that's missing or doesn't
// parse is replaced by the new side's, with the reason in skip.
function loadSide(dir, reader, opts, newLoaded, label, problems) {
  const skip = {};
  let specPart;
  if (!reader.exists(SPEC_FILES.approved) && !reader.exists(SPEC_FILES.draft)) {
    skip.spec = `${label} has no solution spec`;
  } else {
    try {
      specPart = readSpec(reader, opts);
    } catch (e) {
      if (!(e instanceof LoadError)) throw e;
      skip.spec = e.message;
    }
  }
  if (!specPart) specPart = { specFile: null, isDraft: false, spec: structuredClone(newLoaded.spec) };

  let presPart;
  if (!reader.exists(PRESENTATION_FILES.approved) && !reader.exists(PRESENTATION_FILES.draft)) {
    skip.presentation = `${label} has no presentation`;
  } else {
    try {
      presPart = readPresentation(reader, opts);
    } catch (e) {
      if (!(e instanceof LoadError)) throw e;
      skip.presentation = e.message;
    }
  }
  if (!presPart) presPart = { presentation: structuredClone(newLoaded.presentation), presentationDraft: false };

  const loadProblems = [];
  const requirements = readRequirements(reader, loadProblems, { drafts: opts.drafts ?? true });
  // a side from before the plan had ratings is compared with the current ones, so it doesn't show every item as changed
  const ratings = reader.exists(RATINGS_FILE) ? readItemRatings(dir, reader, loadProblems) : newLoaded.ratings;
  if (skip.spec) problems.push(`Old side (${label}): ${skip.spec}; comparing against the current spec instead`);
  if (skip.presentation) problems.push(`Old side (${label}): ${skip.presentation}; comparing against the current presentation instead`);
  for (const p of loadProblems) problems.push(`Old side (${label}): ${p}`);
  return {
    loaded: { dir, ...specPart, presentation: presPart.presentation, presentationDraft: presPart.presentationDraft, requirements, ratings, loadProblems },
    skip,
  };
}

// A commit as the new side: its spec and presentation must read.
function loadCommitStrict(dir, reader, label, problems) {
  try {
    const loadProblems = [];
    const out = { dir, ...readSpec(reader), ...readPresentation(reader), requirements: readRequirements(reader, loadProblems), loadProblems };
    out.ratings = readItemRatings(dir, reader, loadProblems);
    for (const p of loadProblems) problems.push(`New side (${label}): ${p}`);
    return out;
  } catch (e) {
    if (e instanceof LoadError) throw new SourceError(`${label} can't be compared: ${e.message}`);
    throw e;
  }
}

// `reader` (see load.mjs) is the folder's own files: the disk unless the review
// server holds a copy while a revision is in progress. Git is always the folder's.
export const listSources = (dir, reader = fsReader(dir)) => listFor(dir, PLAN_FILES, reader);

export async function loadStates(dir, sourceId, reader = fsReader(dir)) {
  const sides = await resolveSides(dir, sourceId, PLAN_FILES, reader);
  const problems = [];
  const newReader = plannerReader(sides.new.reader);
  const newLoaded = sides.new.commit ? loadCommitStrict(dir, newReader, sides.new.label, problems) : loadSolution(dir, newReader);
  const opts = sides.old.approved ? { preferDraft: false, drafts: false } : {};
  const { loaded: oldLoaded, skip } = loadSide(dir, plannerReader(sides.old.reader), opts, newLoaded, sides.old.label, problems);
  const out = { id: sides.id, label: sides.label, oldLabel: sides.oldLabel, newLabel: sides.newLabel, oldLoaded, newLoaded, skip, problems };
  if (sides.notice) out.notice = sides.notice;
  return out;
}
