// "Revision in progress": while the planner edits a plan under review, the
// review server keeps showing the last complete version.
//
//   node review-server.mjs revising <solution folder> [--minutes n]
//   node review-server.mjs revised <solution folder>
//
// `revising` copies the files the page is built from (the spec, its draft,
// the requirement files and the presentation, never the token, server.json,
// answers or questions) to review/revising-snapshot/, then writes the mark,
// review/revising.json. The server renders from the copy while the mark is
// there and fresh, so a page loaded or a server restarted mid-revision still
// shows the version from before it. Run again, it renews the mark and keeps
// the copy. A mark not renewed for its minutes (30) has expired: the server
// shows the files as they are and says the revision didn't finish cleanly.
// `revised` removes the mark, then the copy.

import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import path from 'node:path';
import { PRESENTATION_FILES, SPEC_FILES, fsReader } from './load.mjs';
import { atomicWrite } from './review-files.mjs';

export const MARK = 'revising.json';
export const SNAPSHOT = 'revising-snapshot';
export const DEFAULT_MINUTES = 30;

export class RevisionError extends Error {}

const markFile = (dir) => path.join(dir, 'review', MARK);
export const snapshotDir = (dir) => path.join(dir, 'review', SNAPSHOT);

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const retry = (fn) => {
  for (let i = 0; ; i++) {
    try {
      return fn();
    } catch (e) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      pause(25);
    }
  }
};

// The files a render reads, relative to the folder.
function planFiles(dir) {
  const reader = fsReader(dir);
  const rels = [SPEC_FILES.draft, SPEC_FILES.approved, PRESENTATION_FILES.draft, PRESENTATION_FILES.approved].filter((r) => reader.exists(r));
  for (const { group, file } of reader.requirementFiles()) rels.push(`spec/requirements/${group}/${file}`);
  return rels;
}

// Where the mark stands at `now`:
//   { status: 'none' }
//   { status: 'holding', started, touched, expires }: render from the copy
//   { status: 'unfinished', reason, started?, touched? }: there is a mark, but
//     it expired, can't be read, or its copy is missing: render the files
export function revisionStatus(dir, now = Date.now()) {
  const file = markFile(dir);
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { status: 'none' };
    return { status: 'unfinished', reason: `its mark can't be read (${e.code ?? e.message})` };
  }
  let mark;
  try {
    mark = JSON.parse(text);
  } catch {
    return { status: 'unfinished', reason: "its mark can't be read" };
  }
  const touched = Date.parse(mark?.touched);
  const minutes = Number(mark?.minutes);
  if (!Number.isFinite(touched) || !(minutes > 0)) return { status: 'unfinished', reason: "its mark can't be read" };
  const base = { started: mark.started, touched: mark.touched };
  const expires = touched + minutes * 60000;
  if (now >= expires) return { status: 'unfinished', reason: `nothing renewed it for ${minutes} minutes`, ...base };
  if (!existsSync(path.join(snapshotDir(dir), 'spec'))) return { status: 'unfinished', reason: 'its copy of the plan from before the revision is missing', ...base };
  return { status: 'holding', ...base, expires: new Date(expires).toISOString() };
}

// A reader (see load.mjs) over the copy, naming each file by its place in the
// folder, so the page is the same as one rendered from those files.
export function heldReader(dir) {
  return { ...fsReader(snapshotDir(dir)), describe: (rel) => path.join(dir, rel) };
}

// The reader for what the reviewer sees now: the copy while holding, else the disk.
export function currentReader(dir, now = Date.now()) {
  return revisionStatus(dir, now).status === 'holding' ? heldReader(dir) : undefined;
}

function removeSnapshot(dir) {
  retry(() => rmSync(snapshotDir(dir), { recursive: true, force: true }));
}

// Marks a revision as started, or renews the mark of one in progress.
// Returns { how: 'started' | 'renewed' | 'restarted', status } ('restarted':
// the mark had stopped holding, so the copy is taken again from the files).
export function startRevision(dir, { minutes = DEFAULT_MINUTES, now = new Date() } = {}) {
  dir = path.resolve(dir);
  if (!(minutes > 0) || minutes > 24 * 60) throw new RevisionError('--minutes must be a number above 0, at most 1440');
  if (!existsSync(path.join(dir, 'spec'))) throw new RevisionError(`${dir} has no spec/ folder`);
  const reviewDir = path.join(dir, 'review');
  mkdirSync(reviewDir, { recursive: true });
  const before = revisionStatus(dir, now.getTime());
  if (before.status === 'holding') {
    atomicWrite(markFile(dir), `${JSON.stringify({ started: before.started, touched: now.toISOString(), minutes })}\n`);
    return { how: 'renewed', status: revisionStatus(dir, now.getTime()) };
  }
  // the mark goes first, so no server renders from a copy half replaced
  if (before.status !== 'none') retry(() => rmSync(markFile(dir), { force: true }));
  removeSnapshot(dir);
  const tmp = path.join(reviewDir, `${SNAPSHOT}.tmp-${process.pid}`);
  rmSync(tmp, { recursive: true, force: true });
  try {
    for (const rel of planFiles(dir)) {
      const to = path.join(tmp, rel);
      mkdirSync(path.dirname(to), { recursive: true });
      copyFileSync(path.join(dir, rel), to);
    }
    mkdirSync(path.join(tmp, 'spec'), { recursive: true }); // a copy always has spec/, which is how a server knows it's there
    retry(() => renameSync(tmp, snapshotDir(dir)));
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
  const t = now.toISOString();
  atomicWrite(markFile(dir), `${JSON.stringify({ started: t, touched: t, minutes })}\n`);
  return { how: before.status === 'none' ? 'started' : 'restarted', status: revisionStatus(dir, now.getTime()) };
}

// Ends the revision: the mark, then the copy. Returns the status it had.
export function endRevision(dir) {
  dir = path.resolve(dir);
  const before = revisionStatus(dir);
  retry(() => rmSync(markFile(dir), { force: true }));
  removeSnapshot(dir);
  return before;
}

// What an answering session is told while a revision is in progress, or null.
export function revisionNote(dir) {
  const st = revisionStatus(path.resolve(dir));
  if (st.status === 'holding') {
    const fwd = (p) => p.replace(/\\/g, '/');
    return `The planner is revising the plan right now, so the files in spec/ and review/presentation*.yaml may be half-edited. The reviewer sees the version from before the revision, and asks about that one. It is copied, with the same layout, to ${fwd(snapshotDir(path.resolve(dir)))}: read the spec, the requirement files and the presentation from there instead, and answer about that version. If the question touches something the revision may change, say so briefly.`;
  }
  if (st.status === 'unfinished') return "The planner's last revision of the plan didn't finish cleanly, so the files may be half-edited. If something in them looks inconsistent, say so rather than explaining it away.";
  return null;
}
