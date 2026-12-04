// Where the old state of a "what changed" view comes from: the approved files
// beside the drafts, or a git commit. This finds the two sides and gives a
// reader (see readers.mjs) for each; the adapter's compare() loads them.
// Which files make a state comes from the adapter's `files`. Git is only ever
// read: no checkout, no index writes, no shell, and a commit is named by the
// SHA a validated ref resolved to.

import { execFile } from 'node:child_process';
import path from 'node:path';
import { filesReader, folderReader } from './readers.mjs';
import { globsMatch, globBases } from './globs.mjs';

export class SourceError extends Error {}

const SHORT = (sha) => sha.slice(0, 7);

// ---- git -----------------------------------------------------------------

const GIT_ENV = (() => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    // A repository named by the environment would win over the folder's own.
    if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|COMMON_DIR|EXTERNAL_DIFF|PAGER|CONFIG_PARAMETERS|CONFIG_COUNT)$/i.test(k)) delete env[k];
  }
  return {
    ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', PAGER: 'cat', GIT_LITERAL_PATHSPECS: '1',
  };
})();

const GIT_CONFIG = ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false'];

// Resolves { code, stdout } for exit codes in `ok`; rejects otherwise. A
// missing git rejects with code 'ENOENT'.
function git(cwd, args, ok = [0]) {
  return new Promise((resolve, reject) => {
    execFile('git', [...GIT_CONFIG, ...args], {
      cwd, env: GIT_ENV, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 20000, windowsHide: true, shell: false,
    }, (err, stdout, stderr) => {
      const code = err ? err.code : 0;
      if (ok.includes(code)) resolve({ code, stdout });
      else reject(Object.assign(new Error(`git ${args[0]} failed: ${String(stderr || err?.message).trim().split('\n')[0]}`), { code }));
    });
  });
}

// { top, prefix } when dir is inside a work tree, otherwise null (git missing
// included). prefix is '' or 'sub/folder/' with forward slashes.
async function findRepo(dir) {
  try {
    const { stdout } = await git(dir, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--show-prefix']);
    const [inside, top, prefix = ''] = stdout.split('\n');
    if (inside !== 'true' || !top) return null;
    return { top: path.resolve(top), prefix };
  } catch {
    return null;
  }
}

// The SHA of a commit named by a fixed or validated ref, or null.
async function resolveCommit(repo, ref) {
  const { code, stdout } = await git(repo.top, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`], [0, 1, 128]);
  const sha = stdout.trim();
  return code === 0 && /^[0-9a-f]{40,64}$/.test(sha) ? sha : null;
}

const REF_CHARS = /^[A-Za-z0-9._/~^@-]+$/;

export function checkRef(ref) {
  const shown = JSON.stringify(String(ref).slice(0, 60));
  if (typeof ref !== 'string' || ref === '') throw new SourceError('A git source needs a ref on each side, such as git:HEAD~3..HEAD');
  if (ref.length > 200) throw new SourceError('That ref is too long');
  if (ref.startsWith('-')) throw new SourceError(`${shown} can't start with "-"`);
  if (ref.includes('..')) throw new SourceError(`${shown} has ".." inside it; write a range as git:A..B`);
  if (ref.includes('@{')) throw new SourceError(`${shown} uses @{...}, which isn't supported; name a branch, tag or commit`);
  if (!REF_CHARS.test(ref)) throw new SourceError(`${shown} has characters a ref can't have here (only letters, digits and . _ / ~ ^ @ -)`);
  return ref;
}

async function commitFor(repo, ref) {
  checkRef(ref);
  const sha = await resolveCommit(repo, ref);
  if (sha) return sha;
  const { code } = await git(repo.top, ['rev-parse', '--verify', '--quiet', '--end-of-options', ref], [0, 1, 128]);
  if (code === 0) throw new SourceError(`"${ref}" names something in the repository that isn't a commit`);
  throw new SourceError(`There's no commit named "${ref}" in this repository`);
}

// The folders under the folder under review that a state's files are in
const folderPathspecs = (repo, files) => globBases(files.watch).map((b) => `${repo.prefix}${b}`);

// A reader over the folder's files at a commit (those files.state allows),
// read up front so loading can stay synchronous.
async function commitReader(repo, sha, files) {
  const { stdout } = await git(repo.top, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', ...folderPathspecs(repo, files)]);
  const blobs = new Map(); // rel -> oid
  for (const entry of stdout.split('\0')) {
    const m = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t(.*)$/s.exec(entry);
    if (!m || m[2] !== 'blob' || m[1] === '120000' || !m[4].startsWith(repo.prefix)) continue;
    const rel = m[4].slice(repo.prefix.length);
    if (files.state(rel)) blobs.set(rel, m[3]);
  }
  const texts = new Map(); // in ls-tree's order, so a listing doesn't depend on which read finished first
  for (const rel of blobs.keys()) texts.set(rel, null);
  const entries = [...blobs];
  for (let i = 0; i < entries.length; i += 8) {
    await Promise.all(entries.slice(i, i + 8).map(async ([rel, oid]) => {
      texts.set(rel, (await git(repo.top, ['cat-file', 'blob', oid])).stdout);
    }));
  }
  const short = SHORT(sha);
  return filesReader(texts, { describe: (rel) => `${short}:${repo.prefix}${rel}`, missing: () => `not in commit ${short}` });
}

// A reader over the folder's files as they were at `ref`, with the commit's
// SHA; for tools that look at one past state, not a comparison.
export async function readerAtRef(dir, ref, files) {
  const repo = await findRepo(dir);
  if (!repo) throw new SourceError(`${dir} isn't inside a git repository (or git isn't installed)`);
  const sha = await commitFor(repo, ref);
  return { sha, reader: await commitReader(repo, sha, files) };
}

// Changed or untracked files under the folder that matter to the page.
async function workingChanges(repo, files) {
  const { stdout } = await git(repo.top, [
    'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules', '--', ...folderPathspecs(repo, files),
  ]);
  const out = [];
  for (const entry of stdout.split('\0')) {
    if (entry.length < 4) continue;
    const file = entry.slice(3);
    if (file.startsWith(repo.prefix) && globsMatch(files.watch, file.slice(repo.prefix.length))) {
      out.push({ status: entry.slice(0, 2), rel: file.slice(repo.prefix.length) });
    }
  }
  return out;
}

// Whether the working tree differs from a commit in the files the page reads.
// Compared by content here rather than with `git diff <commit>`, which
// refreshes and rewrites the index even under GIT_OPTIONAL_LOCKS=0. Line
// endings are ignored, since checkout may convert them.
function filesOf(reader, files) {
  const rels = [];
  const walk = (rel) => {
    for (const e of reader.list(rel)) {
      const r = rel ? `${rel}/${e.name}` : e.name;
      if (e.dir) walk(r);
      else if (files.state(r)) rels.push(r);
    }
  };
  for (const base of globBases(files.watch)) walk(base);
  return rels.sort();
}
function workingTreeDiffers(disk, commit, files) {
  const a = filesOf(commit, files);
  const b = filesOf(disk, files);
  if (a.join('\n') !== b.join('\n')) return true;
  const norm = (s) => s.replace(/\r\n/g, '\n');
  return a.some((rel) => norm(commit.read(rel)) !== norm(disk.read(rel)));
}

// ---- the API -------------------------------------------------------------

const LABELS = {
  draft: () => 'Drafts against approved files',
  uncommitted: () => 'Uncommitted changes (HEAD → working tree)',
  'last-commit': (a, b) => `Last commit (${SHORT(a)} → ${SHORT(b)})`,
  'since-pull': (a, b) => `Since last pull or merge (${SHORT(a)} → ${SHORT(b)})`,
};

// `files` is the adapter's: which files make a state, and the drafts beside
// approved ones. `reader` (see readers.mjs) is the folder's own files: the
// disk unless the review server holds a copy while a revision is in
// progress. Git is always the folder's.
export async function listSources(dir, files, reader = folderReader(dir)) {
  const sources = [];
  const drafts = files.drafts ? files.drafts(reader) : [];
  if (drafts.length) {
    sources.push({ id: 'draft', label: LABELS.draft(), detail: `Drafts beside approved files: ${drafts.join(', ')}` });
  }
  const repo = await findRepo(dir);
  if (repo) {
    const head = await resolveCommit(repo, 'HEAD');
    if (head) {
      const changes = await workingChanges(repo, files);
      if (changes.length) {
        sources.push({
          id: 'uncommitted', label: LABELS.uncommitted(),
          detail: `${changes.length} changed file${changes.length === 1 ? '' : 's'}: ${changes.slice(0, 5).map((c) => c.rel).join(', ')}${changes.length > 5 ? ', …' : ''}`,
        });
      }
      const parent = await resolveCommit(repo, 'HEAD~1');
      if (parent) {
        const { stdout } = await git(repo.top, ['log', '-1', '--no-show-signature', '--format=%s', head]);
        sources.push({ id: 'last-commit', label: LABELS['last-commit'](parent, head), detail: stdout.trim() });
      }
      const orig = await resolveCommit(repo, 'ORIG_HEAD');
      if (orig) {
        sources.push({ id: 'since-pull', label: LABELS['since-pull'](orig, head), detail: 'ORIG_HEAD → HEAD, as left by the last pull, merge, rebase or reset' });
      }
    }
  }
  const out = { repo: Boolean(repo), sources, custom: Boolean(repo) };
  if (!sources.length) {
    out.note = repo
      ? 'Nothing to compare yet: no drafts beside approved files, no commits before HEAD and no uncommitted changes. A range such as git:A..B still works.'
      : 'Not a git repository, and there are no drafts beside approved files, so there is nothing to compare against.';
  }
  return out;
}

// The two sides of a comparison: { id, label, oldLabel, newLabel, old, new,
// notice? }. Each side is { reader, label }; the old side of 'draft' has
// approved: true (the same files, read with the approved files first), and a
// commit as the new side has commit: true (it must read, or there is nothing
// to compare). A new side with no commit is the folder itself (`reader`).
export async function resolveSides(dir, sourceId, files, reader = folderReader(dir)) {
  if (typeof sourceId !== 'string' || !sourceId) throw new SourceError('No source named');

  if (sourceId === 'draft') {
    return {
      id: 'draft', label: LABELS.draft(), oldLabel: 'Approved files', newLabel: 'Drafts',
      old: { reader, label: 'the approved files', approved: true }, new: { reader, label: 'Drafts' },
    };
  }

  const fixed = ['uncommitted', 'last-commit', 'since-pull'];
  if (!fixed.includes(sourceId) && !sourceId.startsWith('git:')) throw new SourceError(`Unknown source "${sourceId.slice(0, 60)}"`);
  const repo = await findRepo(dir);
  if (!repo) throw new SourceError(`${dir} isn't inside a git repository (or git isn't installed)`);

  let oldSha;
  let newSha = null; // null: the working tree
  let label;
  if (sourceId === 'uncommitted') {
    oldSha = await resolveCommit(repo, 'HEAD');
    if (!oldSha) throw new SourceError('The repository has no commits yet');
    label = LABELS.uncommitted();
  } else if (sourceId === 'last-commit') {
    newSha = await resolveCommit(repo, 'HEAD');
    oldSha = await resolveCommit(repo, 'HEAD~1');
    if (!newSha || !oldSha) throw new SourceError('There is no commit before HEAD');
    label = LABELS['last-commit'](oldSha, newSha);
  } else if (sourceId === 'since-pull') {
    newSha = await resolveCommit(repo, 'HEAD');
    oldSha = await resolveCommit(repo, 'ORIG_HEAD');
    if (!newSha || !oldSha) throw new SourceError('There is no ORIG_HEAD: nothing has been pulled, merged or reset here yet');
    label = LABELS['since-pull'](oldSha, newSha);
  } else {
    const spec = sourceId.slice(4);
    if (spec.includes('...')) throw new SourceError('A range is written git:A..B, with two dots');
    const parts = spec.split('..');
    if (parts.length > 2) throw new SourceError('A range has exactly one ".."');
    oldSha = await commitFor(repo, parts[0]);
    if (parts.length === 2) newSha = await commitFor(repo, parts[1]);
    label = `${SHORT(oldSha)} → ${newSha ? SHORT(newSha) : 'working tree'}`;
  }

  let newSide;
  let notice;
  if (newSha) {
    const commitSide = await commitReader(repo, newSha, files);
    newSide = { reader: commitSide, label: SHORT(newSha), commit: true };
    if (workingTreeDiffers(reader, commitSide, files)) {
      notice = `The page shows the working tree, which differs from ${SHORT(newSha)} in this folder; the changes shown are between ${SHORT(oldSha)} and ${SHORT(newSha)}.`;
    }
  } else {
    newSide = { reader, label: 'Working tree' };
  }
  const out = {
    id: sourceId, label, oldLabel: SHORT(oldSha), newLabel: newSha ? SHORT(newSha) : 'Working tree',
    old: { reader: await commitReader(repo, oldSha, files), label: SHORT(oldSha) }, new: newSide,
  };
  if (notice) out.notice = notice;
  return out;
}
