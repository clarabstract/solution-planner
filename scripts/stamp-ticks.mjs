// Gives a "cases reviewed" tick saved before the page recorded what was
// reviewed (no `reviewed-hash`) the hash of the requirement as it was when
// the tick was made, so the page can tell whether it has changed since.
//
// Nothing on file says when such a tick was made, so the planner names it:
// `refs` are commits, oldest first, that the ticks were made on. Each
// unhashed tick takes the hash of its requirement at the first ref where the
// requirement exists. A tick whose requirement exists at none of them stays
// unhashed, and the page keeps asking for it to be read again.
//
// The result is only as good as the refs: name the commit the reviewer was
// looking at, never a later one, or a change made after the tick would be
// taken as reviewed.
//
// Ticks live in review/ticks.yaml (review-viewer v0.21.0 on). Ticks an older
// page saved in answers.yaml are moved there first, as the review server
// does the first time it reads the folder, so both kinds are stamped.
import path from 'node:path';
import { plannerReader, readRequirements } from './load.mjs';
import { readerAtRef } from 'review-viewer/diff-sources.mjs';
import { PLAN_FILES } from './plan-files.mjs';
import { moveTicks, readAnswers, readTicks, tickOf, updateTicks } from 'review-viewer/review-files.mjs';
import { targetId } from 'review-viewer/review-address.mjs';
import { casesHash } from './review-targets.mjs';

const unhashedTick = (e) => e && typeof e === 'object' && e.cases === 'reviewed'
  && typeof e.on === 'string' && typeof e['reviewed-hash'] !== 'string';

export async function stampLegacyTicks(dir, refs, { write = true } = {}) {
  if (!refs.length) throw new Error('Name at least one commit the ticks were made on');
  const models = [];
  for (const ref of refs) {
    const { sha, reader } = await readerAtRef(dir, ref, PLAN_FILES);
    const requirements = [...readRequirements(plannerReader(reader), [], { drafts: false }).values()];
    models.push({ ref, sha, m: { requirements } });
  }
  const reviewDir = path.join(dir, 'review');
  // stamps the ticks as they are on disk; when writing, under the file's
  // lock, so a save from the review page at the same moment isn't lost
  let stamped, left, out;
  const stamp = (entries) => {
    stamped = [];
    left = [];
    out = entries.map((e) => {
      if (!unhashedTick(e)) return e;
      for (const { ref, m } of models) {
        const h = casesHash(m, e.on);
        if (h) {
          stamped.push({ on: e.on, ref });
          return { ...e, 'reviewed-hash': h };
        }
      }
      left.push(e.on);
      return e;
    });
    return stamped.length ? out : entries;
  };
  if (write) {
    moveTicks(reviewDir);
    updateTicks(reviewDir, stamp);
  } else stamp(ticksOnDisk(reviewDir));
  return { stamped, left, entries: out };
}

// The ticks as the server would have them, without writing: ticks.yaml's,
// then any an older page left in answers.yaml for an item ticks.yaml lacks.
function ticksOnDisk(reviewDir) {
  const ticks = readTicks(reviewDir);
  const have = new Set(ticks.map(tickOf).filter(Boolean).map(targetId));
  const old = readAnswers(reviewDir).map(tickOf).filter((t) => t && !have.has(targetId(t)));
  return [...ticks, ...old];
}
