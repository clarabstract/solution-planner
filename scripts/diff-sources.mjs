// Where the old state of a "what changed" view comes from: the approved files
// beside the drafts, or a git commit. Each source gives two loaded solutions in
// loadSolution's shape. Git is only ever read: no checkout, no index writes, no
// shell, and a commit is named by the SHA a validated ref resolved to.

import { execFile } from 'node:child_process';
import path from 'node:path';
import {
  LoadError, PRESENTATION_FILES, SPEC_FILES, fsReader, loadSolution, readPresentation, readRequirements, readSpec,
} from './load.mjs';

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

// Paths under the solution folder a commit may give us, relative to it.
const NAME = '[A-Za-z0-9][A-Za-z0-9_-]*';
const REQUIREMENT_PATH = new RegExp(`^spec/requirements/(${NAME})/(${NAME}(?:\\.draft)?\\.feature)$`);
const FIXED_PATHS = new Set([SPEC_FILES.draft, SPEC_FILES.approved, PRESENTATION_FILES.draft, PRESENTATION_FILES.approved]);
const allowedPath = (rel) => FIXED_PATHS.has(rel) || REQUIREMENT_PATH.test(rel);
const relevantChange = (rel) => rel.startsWith('spec/') || /^review\/presentation[^/]*\.yaml$/.test(rel);

const folderPathspecs = (repo) => [`${repo.prefix}spec`, `${repo.prefix}review`];

// A reader (see load.mjs) over the solution folder's files at a commit, read
// up front so the loader can stay synchronous.
async function commitReader(repo, sha) {
  const { stdout } = await git(repo.top, ['ls-tree', '-r', '-z', '--full-tree', sha, '--', ...folderPathspecs(repo)]);
  const blobs = new Map(); // rel -> oid
  for (const entry of stdout.split('\0')) {
    const m = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t(.*)$/s.exec(entry);
    if (!m || m[2] !== 'blob' || m[1] === '120000' || !m[4].startsWith(repo.prefix)) continue;
    const rel = m[4].slice(repo.prefix.length);
    if (allowedPath(rel)) blobs.set(rel, m[3]);
  }
  const files = new Map();
  const entries = [...blobs];
  for (let i = 0; i < entries.length; i += 8) {
    await Promise.all(entries.slice(i, i + 8).map(async ([rel, oid]) => {
      files.set(rel, (await git(repo.top, ['cat-file', 'blob', oid])).stdout);
    }));
  }
  const short = SHORT(sha);
  return {
    describe: (rel) => `${short}:${repo.prefix}${rel}`,
    exists: (rel) => files.has(rel),
    read(rel) {
      if (!files.has(rel)) throw new Error(`not in commit ${short}`);
      return files.get(rel);
    },
    requirementFiles: () => [...files.keys()].flatMap((rel) => {
      const m = REQUIREMENT_PATH.exec(rel);
      return m ? [{ group: m[1], file: m[2] }] : [];
    }),
  };
}

// A reader over the solution folder's files as they were at `ref`, with the
// commit's SHA; for tools that look at one past state, not a comparison.
export async function readerAtRef(dir, ref) {
  const repo = await findRepo(dir);
  if (!repo) throw new SourceError(`${dir} isn't inside a git repository (or git isn't installed)`);
  const sha = await commitFor(repo, ref);
  return { sha, reader: await commitReader(repo, sha) };
}

// Changed or untracked files under the folder that matter to the page.
async function workingChanges(repo) {
  const { stdout } = await git(repo.top, [
    'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', '--ignore-submodules', '--', ...folderPathspecs(repo),
  ]);
  const out = [];
  for (const entry of stdout.split('\0')) {
    if (entry.length < 4) continue;
    const file = entry.slice(3);
    if (file.startsWith(repo.prefix) && relevantChange(file.slice(repo.prefix.length))) {
      out.push({ status: entry.slice(0, 2), rel: file.slice(repo.prefix.length) });
    }
  }
  return out;
}

// Whether the working tree differs from a commit in the files the page reads.
// Compared by content here rather than with `git diff <commit>`, which
// refreshes and rewrites the index even under GIT_OPTIONAL_LOCKS=0. Line
// endings are ignored, since checkout may convert them.
const filesOf = (reader) => {
  const rels = [...FIXED_PATHS].filter((rel) => reader.exists(rel));
  for (const { group, file } of reader.requirementFiles()) {
    const rel = `spec/requirements/${group}/${file}`;
    if (allowedPath(rel)) rels.push(rel);
  }
  return rels.sort();
};
function workingTreeDiffers(disk, commit) {
  const a = filesOf(commit);
  const b = filesOf(disk);
  if (a.join('\n') !== b.join('\n')) return true;
  const norm = (s) => s.replace(/\r\n/g, '\n');
  return a.some((rel) => norm(commit.read(rel)) !== norm(disk.read(rel)));
}

// ---- drafts --------------------------------------------------------------

function draftsBesideApproved(reader) {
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

// ---- loading the old side ------------------------------------------------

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
  if (skip.spec) problems.push(`Old side (${label}): ${skip.spec}; comparing against the current spec instead`);
  if (skip.presentation) problems.push(`Old side (${label}): ${skip.presentation}; comparing against the current presentation instead`);
  for (const p of loadProblems) problems.push(`Old side (${label}): ${p}`);
  return {
    loaded: { dir, ...specPart, presentation: presPart.presentation, presentationDraft: presPart.presentationDraft, requirements, loadProblems },
    skip,
  };
}

// A commit as the new side: its spec and presentation must read.
function loadCommitStrict(dir, reader, label, problems) {
  try {
    const loadProblems = [];
    const out = { dir, ...readSpec(reader), ...readPresentation(reader), requirements: readRequirements(reader, loadProblems), loadProblems };
    for (const p of loadProblems) problems.push(`New side (${label}): ${p}`);
    return out;
  } catch (e) {
    if (e instanceof LoadError) throw new SourceError(`${label} can't be compared: ${e.message}`);
    throw e;
  }
}

// ---- the API -------------------------------------------------------------

const LABELS = {
  draft: () => 'Drafts against approved files',
  uncommitted: () => 'Uncommitted changes (HEAD → working tree)',
  'last-commit': (a, b) => `Last commit (${SHORT(a)} → ${SHORT(b)})`,
  'since-pull': (a, b) => `Since last pull or merge (${SHORT(a)} → ${SHORT(b)})`,
};

// `reader` (see load.mjs) is the folder's own files: the disk unless the review
// server holds a copy while a revision is in progress. Git is always the folder's.
export async function listSources(dir, reader = fsReader(dir)) {
  const sources = [];
  const drafts = draftsBesideApproved(reader);
  if (drafts.length) {
    sources.push({ id: 'draft', label: LABELS.draft(), detail: `Drafts beside approved files: ${drafts.join(', ')}` });
  }
  const repo = await findRepo(dir);
  if (repo) {
    const head = await resolveCommit(repo, 'HEAD');
    if (head) {
      const changes = await workingChanges(repo);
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

export async function loadStates(dir, sourceId, reader = fsReader(dir)) {
  if (typeof sourceId !== 'string' || !sourceId) throw new SourceError('No source named');
  const problems = [];

  if (sourceId === 'draft') {
    const newLoaded = loadSolution(dir, reader);
    const label = 'the approved files';
    const { loaded: oldLoaded, skip } = loadSide(dir, reader, { preferDraft: false, drafts: false }, newLoaded, label, problems);
    return { id: 'draft', label: LABELS.draft(), oldLabel: 'Approved files', newLabel: 'Drafts', oldLoaded, newLoaded, skip, problems };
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

  let newLoaded;
  let notice;
  if (newSha) {
    const commitSide = await commitReader(repo, newSha);
    newLoaded = loadCommitStrict(dir, commitSide, SHORT(newSha), problems);
    if (workingTreeDiffers(reader, commitSide)) {
      notice = `The page shows the working tree, which differs from ${SHORT(newSha)} in this folder; the changes shown are between ${SHORT(oldSha)} and ${SHORT(newSha)}.`;
    }
  } else {
    newLoaded = loadSolution(dir, reader);
  }
  const { loaded: oldLoaded, skip } = loadSide(dir, await commitReader(repo, oldSha), {}, newLoaded, SHORT(oldSha), problems);
  const out = {
    id: sourceId, label, oldLabel: SHORT(oldSha), newLabel: newSha ? SHORT(newSha) : 'Working tree', oldLoaded, newLoaded, skip, problems,
  };
  if (notice) out.notice = notice;
  return out;
}
