#!/usr/bin/env node
// Commits a solution folder's review records, and keeps out of git what
// could tell a stranger about a weakness that is still there: the repository
// a plan is in can be public.
//
//   node commit-records.mjs <solution folder> [-m "<message>"]
//                           [--show-verdicts | --with-text]
//
// The records are the files in RECORDS below, which nothing can rebuild.
// Each is taken entry by entry (an item, an answer, a tick):
//
// - An entry about something an open finding names is held: git keeps the
//   version it had, or none. Open are the files in findings/, the entries of
//   review/open-weaknesses.yaml, and the plan review's own findings in
//   review/findings.yaml that aren't settled (see `settled` below).
// - Written words, the person's or an agent's, that may still describe an open
//   finding wait until an agent that didn't write them has read them: those
//   on an item next to one it names, or all of them when it names nothing.
//     --show-verdicts   puts them in review/shown-words.yaml, which git
//                       ignores, prints them, and commits nothing
//     --with-text       commits those that still read as they were shown
//   Without a review/findings.yaml that says when the review was done, nothing
//   tells whether one found something, so then all written words wait.
// - Every other entry goes in at once.
//
// The files themselves are never changed, so one with something held shows
// as modified in git: never add it by hand.
//
// It commits the records and nothing else, whatever is staged or changed,
// and prints one line:
//
//   COMMITTED <sha> <paths>   the records are in a new commit
//   UNCHANGED                 nothing new could be committed
//   SHOWN <file>              nothing is committed (--show-verdicts)
//   NO-HISTORY <why>          they can't be committed; tell the person
//
// and before it a HELD line for each entry held (one per file for those only
// waiting to be read), an IGNORED line for each record the repository's
// ignore rules keep out, and NOTE lines. Only --show-verdicts prints words.
// Exits 0, 1 when it can't go on (nothing is committed), 2 for a wrong call.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Lexer, parse, parseDocument, stringify, visit } from 'yaml';
import { isObject } from './util.mjs';

const SHOWN = 'review/shown-words.yaml';
const FINDINGS = 'review/findings.yaml';
const FINDING_RATINGS = 'review/findings-attention.json';
const WEAKNESSES = 'review/open-weaknesses.yaml';
const ANSWERS = 'review/answers.yaml';
const MESSAGE = "Record where the plan came from, its review ratings and the reviewer's answers";

// Each record, and where its entries are: `entries` is the key they are
// under, a list or a mapping. Whatever else is at the top is an entry too.
const RECORDS = [
  { file: 'review/provenance.yaml' },
  { file: 'review/attention.json', entries: 'items' },
  { file: ANSWERS, entries: 'answers', list: true },
  { file: 'review/ticks.yaml', entries: 'ticks', list: true },
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
// never the parser's own message, which quotes the file
const unreadable = (file) => new Error(`${file} can't be read. Nothing was committed.`);

// ---- git ---------------------------------------------------------------

function git(dir, args, { input, env } = {}) {
  try {
    const out = execFileSync('git', ['-C', dir, ...args], { input, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
    return { code: 0, out: out.toString('utf8') };
  } catch (e) {
    if (typeof e.status !== 'number') throw e;
    return { code: e.status, out: String(e.stdout ?? ''), err: String(e.stderr ?? '') };
  }
}

function must(dir, args, options) {
  const r = git(dir, args, options);
  if (r.code !== 0) throw new Error(`git ${args[0]} failed: ${(r.err || r.out).trim()}`);
  return r.out;
}

const ignored = (dir, file) => git(dir, ['check-ignore', '-q', '--', file]).code === 0;

// A merge, rebase or cherry-pick that has stopped: a commit now would land
// in the middle of it.
const inProgress = (dir) => ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply']
  .find((name) => fs.existsSync(path.resolve(dir, must(dir, ['rev-parse', '--git-path', name]).trim())));

// ---- Reading -------------------------------------------------------------

const readText = (dir, file) => (fs.existsSync(path.join(dir, file)) ? fs.readFileSync(path.join(dir, file), 'utf8') : null);

function data(text, file) {
  try {
    return file.endsWith('.json') ? JSON.parse(text) : parse(text, { logLevel: 'error' });
  } catch {
    throw unreadable(file);
  }
}

const COMMENTS = "the file's own comments";
const ADDRESS = ['finding', 'note', 'on', 'at'];
const addressOf = (e) => {
  const field = ADDRESS.find((k) => e?.[k] != null);
  return field ? `${field}: ${e[field]}` : 'no address';
};

// A record's text as its entries, by name: { name: { value, ref } }. `ref` is
// what the entry is about, as the plan's references have it.
function entriesOf(record, text) {
  const out = new Map();
  if (text === null) return out;
  const { file } = record;
  const doc = data(text, file) ?? {};
  if (!isObject(doc)) throw unreadable(file);
  const add = (name, value, ref) => {
    let key = name;
    for (let n = 2; out.has(key); n += 1) key = `${name} (${n})`; // two answers on one item
    out.set(key, { value, ref });
  };
  const held = record.entries ? doc[record.entries] ?? (record.list ? [] : {}) : doc;
  if (record.list ? !Array.isArray(held) : !isObject(held)) throw unreadable(file);
  if (record.list) {
    for (const e of held) add(addressOf(e), e, e?.finding != null ? `finding:${e.finding}` : e?.note != null ? `notes.${e.note}` : String(e?.on ?? e?.at ?? ''));
  } else for (const [key, e] of Object.entries(held)) add(key, e, key);
  if (record.entries) for (const [key, value] of Object.entries(doc)) if (key !== record.entries) add(`top: ${key}`, value, '');
  if (!file.endsWith('.json')) {
    const comments = [...new Lexer().lex(text)].filter((token) => token.startsWith('#')).map((c) => c.trimEnd());
    if (comments.length) add(COMMENTS, comments, '');
  }
  return out;
}

// Fields that hold a name, a date, a sum or one of a few values. Anything
// else, and any of these with a space in it, is written words.
const PLAIN = new Set([
  'origin', 'date', 'on', 'at', 'note', 'requirements', 'checked', 'of', 'by', 'specialist', 'package',
  'verdict', 'verdict-of', 'verdict-at', 'status', 'outcome-of', 'comment-of', 'back-of', 'factors-of', 'resolved',
  'cases', 'reviewed-at', 'reviewed-hash', 'decided', 'uncertainty', 'impact', 'leverage', 'value', 'level', 'route',
  'step', 'reviewer', 'skill', 'scope', 'rated',
]);
const OUTCOMES = ['adequate', 'corrected', 'agrees', 'decided', 'needs-approval', 'cant-decide']; // in an answer it's a sentence

const worded = (value, key = '') => {
  if (Array.isArray(value)) return value.some((v) => worded(v, key));
  if (isObject(value)) return Object.entries(value).some(([k, v]) => worded(v, k));
  if (typeof value !== 'string') return false;
  return key === 'outcome' ? !OUTCOMES.includes(value) : !PLAIN.has(key.replace(/^top: /, '')) || /\s/.test(value);
};

// ---- Open findings ---------------------------------------------------------

// `solution-spec.components.x`, `components.x` and `my-plan:…` are one item
const about = (a, b) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
const plainRef = (ref) => String(ref).replace(/^[a-z0-9-]+:/i, '').replace(/^solution-spec\./, '').replace(/^note\./, 'notes.');
const ROOTED = /solution-spec(?:\.[\w-]+)+|(?:requirements|components|connections|constraints|no-gos|notes?|story)(?:\.[\w-]+)+/g;
const REQUIREMENT_FILE = /\brequirements\/([\w-]+)\/([\w-]+)(?:\.draft)?\.feature\b/g;
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const mentions = (text, name) => new RegExp(`(?<![\\w-])${escaped(name)}(?![\\w-])`).test(text);

// What a finding's text names: references, and single words that can be a
// key: those in backticks, and `hyphened` ones, which count only when some
// item on record has that key.
function named(id, text) {
  const files = [...text.matchAll(REQUIREMENT_FILE)].map((m) => `requirements.${m[1]}.${m[2]}`);
  const refs = [...new Set((text.match(ROOTED) ?? []).map(plainRef).concat(files))];
  return { id, refs, words: new Set([...text.matchAll(/`([\w.-]+)`/g)].map((m) => m[1])), hyphened: text.match(/\b\w+(?:-\w+)+\b/g) ?? [] };
}

const list = (dir, file, key) => {
  const text = readText(dir, file);
  if (text === null) return null;
  const doc = data(text, file);
  const found = key && isObject(doc) ? doc[key] : key ? undefined : doc ?? [];
  if (!Array.isArray(found) || !found.every(isObject)) throw unreadable(file);
  return found;
};

// Whether a finding of the plan review is dealt with. Its own `status` is the
// planner's mark (SKILL.md, "The findings file"). `fixed` is enough where the
// person needn't have seen the finding; `moot` says that the reviewer was
// wrong, which the planner can't settle alone; and one left as it is has to be
// of low severity. `seen`: they gave a verdict on it, or it was rated Skip.
function settled(finding, { answer, seen, level }) {
  const shouldSee = ['review', 'maybe'].includes(level);
  if (seen && ['fixed', 'moot'].includes(finding.status ?? answer?.status)) return true;
  if (shouldSee) return false;
  return finding.status === 'fixed' || (finding.status === 'logged' && finding.severity === 'low');
}

// { open: [what `named` returns], unknown }: what is open, and, when there may
// be more that nothing here lists, why.
function openFindings(dir) {
  const open = [];
  const folder = path.join(dir, 'findings');
  if (fs.existsSync(folder)) {
    for (const f of fs.readdirSync(folder, { withFileTypes: true, recursive: true })) {
      if (f.isFile() && !f.name.startsWith('.')) open.push(named(path.parse(f.name).name, fs.readFileSync(path.join(f.parentPath, f.name), 'utf8')));
    }
  }
  for (const w of list(dir, WEAKNESSES) ?? []) open.push(named(null, `\`${plainRef(w.on ?? '')}\` ${stringify(w)}`));

  const findings = list(dir, FINDINGS, 'findings');
  if (!findings) return { open, unknown: `there is no ${FINDINGS}` };
  // what the format says stops everything
  if (findings.some((f) => !f.id || !f.kind || !f.text) || new Set(findings.map((f) => String(f.id))).size < findings.length) throw unreadable(FINDINGS);
  // a list without its date may be one that no reviewer wrote
  const unknown = data(readText(dir, FINDINGS), FINDINGS).reviewed?.date ? null : `${FINDINGS} doesn't say when a review was done`;
  const answers = list(dir, ANSWERS, 'answers') ?? [];
  const ratings = readText(dir, FINDING_RATINGS);
  const rated = ratings === null ? {} : data(ratings, FINDING_RATINGS)?.items ?? {};
  for (const f of findings) {
    const answer = answers.find((a) => String(a.finding) === String(f.id));
    const level = rated[`finding:${f.id}`]?.level;
    const seen = Boolean(answer?.verdict)
      || answers.some((a) => a.at === 'findings' && a.verdict === 'accept' && isObject(a['verdict-of']) && f.id in a['verdict-of'])
      || level === 'skip';
    if (!settled(f, { answer, seen, level })) open.push(named(String(f.id), stringify(f)));
  }
  return { open, unknown };
}

const READER = "an agent that didn't write them";
const ABOUT = 'an open finding is about this';

// The items next to each: a component with its requirements, a connection with
// its two ends, and the requirements of one activity. null when the spec
// can't be read, so that nothing passes for far away.
function neighbours(dir) {
  const file = ['spec/solution-spec.draft.yaml', 'spec/solution-spec.yaml'].find((f) => fs.existsSync(path.join(dir, f)));
  try {
    const spec = parse(readText(dir, file), { logLevel: 'error' });
    const pairs = [];
    for (const [key, c] of Object.entries(spec.components ?? {})) for (const q of c?.requirements ?? []) pairs.push([`components.${key}`, plainRef(q)]);
    for (const [key, c] of Object.entries(spec.connections ?? {})) for (const end of [c?.from, c?.to]) if (end) pairs.push([`connections.${key}`, plainRef(end)]);
    return pairs;
  } catch {
    return null;
  }
}

// Whether written words on an entry may describe an open finding that doesn't
// name it.
function closeTo(open, vague, pairs, { ref }) {
  if (!open.length) return false;
  const of = plainRef(ref);
  if (vague || !of || !pairs) return true;
  const activity = (r) => /^requirements\.[^.]+/.exec(r)?.[0];
  return open.some((f) => f.refs.some((r) => (activity(r) && activity(r) === activity(of))
    || pairs.some(([a, b]) => (about(a, r) && about(b, of)) || (about(b, r) && about(a, of)))));
}

// Why an entry is held whoever has read it, or null.
function heldBy(open, { value, ref }) {
  if (ref === 'findings' && open.length) return 'it is on the findings as a list, and one is open';
  const of = plainRef(ref);
  const parts = of.split('.').slice(1);
  const text = stringify(value);
  for (const f of open) {
    if (f.id !== null && (ref === `finding:${f.id}` || mentions(text, f.id))) return ABOUT;
    if (of && f.refs.some((r) => about(r, of))) return ABOUT;
    if (parts.some((p) => f.words.has(p)) || f.words.has(parts.join('.')) || f.words.has(of)) return ABOUT;
    // its words name what the finding does: `book.confirm`, `booking-store`
    const names = f.refs.map((r) => r.slice(r.indexOf('.') + 1)).filter((n) => /[.-]/.test(n)).concat([...f.words]);
    if (worded(value) && names.some((n) => mentions(text, n))) return ABOUT;
  }
  return null;
}

// ---- What git gets -----------------------------------------------------------

// The record's text with only the entries in `keep` (name -> value), in the
// file's order.
function rebuilt(record, text, keep) {
  const { file } = record;
  const now = entriesOf(record, text);
  if (file.endsWith('.json')) {
    const doc = JSON.parse(text);
    const items = Object.fromEntries([...now.keys()].filter((n) => !n.startsWith('top: ') && keep.has(n)).map((n) => [n, keep.get(n)]));
    const out = {};
    for (const key of Object.keys(doc)) {
      if (key === record.entries) out[key] = items;
      else if (keep.has(`top: ${key}`)) out[key] = keep.get(`top: ${key}`);
    }
    return `${JSON.stringify(out, null, 2)}\n`;
  }
  let doc = parseDocument(text);
  let aliases = false;
  visit(doc, { Alias() { aliases = true; return visit.BREAK; } });
  // as plain data: without comments that wait, or aliases of an entry taken out
  if (!keep.has(COMMENTS) || aliases) doc = parseDocument(stringify(doc.toJS() ?? {}, { lineWidth: 0, aliasDuplicateObjects: false }));
  const put = (at, name, value) => {
    if (!keep.has(name)) doc.deleteIn(at);
    else if (!same(keep.get(name), value)) doc.setIn(at, doc.createNode(keep.get(name)));
  };
  const items = [...now].filter(([name]) => !name.startsWith('top: ') && name !== COMMENTS);
  // from the end, so that taking one out of a list doesn't move the others
  for (const [i, [name, { value }]] of [...items.entries()].reverse()) put(record.entries ? [record.entries, record.list ? i : name] : [name], name, value);
  for (const [name, { value }] of now) if (name.startsWith('top: ')) put([name.slice('top: '.length)], name, value);
  return doc.toString({ lineWidth: 0 });
}

// Puts the ignore line for the shown words in the folder's .gitignore when
// nothing keeps that file out yet: an older plan's hasn't got it.
function ignoreShown(dir, notes) {
  if (ignored(dir, SHOWN)) return;
  const file = path.join(dir, '.gitignore');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, `${before}${!before || before.endsWith('\n') ? '' : '\n'}${SHOWN}\n`);
  notes.push(`NOTE added ${SHOWN} to .gitignore, which is left for you to commit with the plan`);
}

export function commitRecords(folder, { message = MESSAGE, show = false, withText = false } = {}) {
  const dir = path.resolve(folder);
  const notes = [];
  if (!fs.existsSync(dir)) throw new Error(`No such folder: ${dir}`);
  if (git(dir, ['rev-parse', '--is-inside-work-tree']).code !== 0) return { status: 'NO-HISTORY', detail: `${dir} is not in a git repository`, notes };
  // A path inside spec/, so `spec/`, `spec/*` and `spec/**` all count.
  if (ignored(dir, 'spec/contents')) return { status: 'NO-HISTORY', detail: 'this repository ignores spec/, so the plan and its review records are kept out of it', notes };
  const stopped = inProgress(dir);
  if (stopped) throw new Error(`A merge, rebase or cherry-pick is in progress in this repository (${stopped}). Finish or abort it, then run this again. Nothing was committed.`);

  const born = git(dir, ['rev-parse', '--verify', '-q', 'HEAD']).code === 0;
  const { open, unknown } = openFindings(dir);
  const shownBefore = data(readText(dir, SHOWN) ?? '{}', SHOWN);
  const toRead = {};
  const records = [];
  for (const record of RECORDS) {
    const text = readText(dir, record.file);
    const head = born ? git(dir, ['show', `HEAD:./${record.file}`]) : { code: 1 };
    const old = head.code === 0 ? head.out : null;
    if (text === null && old === null) continue;
    if (text !== null && old === null && ignored(dir, record.file)) {
      notes.push(`IGNORED ${record.file} (the repository's ignore rules keep it out)`);
      continue;
    }
    records.push({ record, text, old, now: entriesOf(record, text), was: old === null ? new Map() : entriesOf(record, old) });
  }
  // a finding that names no reference, and nothing on record either
  const all = records.flatMap((r) => [...r.now.values()]);
  const keys = new Set(all.flatMap((e) => plainRef(e.ref).split('.')));
  for (const f of open) for (const w of f.hyphened) if (keys.has(w)) f.words.add(w);
  const pairs = neighbours(dir);
  const vague = open.some((f) => !f.refs.length && !all.some((e) => e.ref !== 'findings' && heldBy([f], e)));

  const blobs = [];
  for (const { record, text, old, now, was } of records) {
    const { file } = record;
    if (text === null) {
      blobs.push({ file, text: null });
      continue;
    }
    const keep = new Map();
    let unread = 0;
    let whole = true;
    for (const [name, entry] of now) {
      const before = was.get(name);
      if (before && same(before.value, entry.value)) {
        keep.set(name, entry.value);
        continue;
      }
      const why = heldBy(open, entry);
      const waits = worded(entry.value) && (unknown || closeTo(open, vague, pairs, entry))
        && !(withText && same(shownBefore?.[file]?.[name], entry.value));
      if (!why && !waits) {
        keep.set(name, entry.value);
        continue;
      }
      whole = false;
      if (before && name !== COMMENTS) keep.set(name, before.value);
      if (why) notes.push(`HELD ${file} ${name} (${why})`);
      else {
        unread += 1;
        (toRead[file] ??= {})[name] = entry.value;
      }
    }
    if (unread && !show) {
      notes.push(`HELD ${file} ${plural(unread)} (${unknown ?? 'an open finding may be what the words describe'}: run --show-verdicts, have ${READER} read the words, then --with-text)`);
    }
    // as it is on disk when nothing is held, and as git has it when nothing else is new
    const next = whole ? text : rebuilt(record, text, keep);
    const nothingNew = old !== null && !whole && same([...keep], [...was].filter(([name]) => name !== COMMENTS || keep.has(name)).map(([name, e]) => [name, e.value]));
    if (!whole && !keep.size) blobs.push({ file, text: old, held: true });
    else blobs.push({ file, text: nothingNew ? old : next, held: !whole });
  }

  if (show) {
    if (Object.keys(toRead).length) notes.push(`NOTE ${unknown ?? 'an open finding may be what these words describe'}: have ${READER} read them for a weakness that is still there, before you run --with-text`);
    const file = path.join(dir, SHOWN);
    if (!Object.keys(toRead).length) {
      fs.rmSync(file, { force: true });
      return { status: 'SHOWN', detail: 'nothing new to read (nothing was committed)', notes };
    }
    ignoreShown(dir, notes);
    const words = stringify(toRead, { lineWidth: 0 });
    fs.writeFileSync(file, `# What commit-records.mjs would commit with --with-text. Never checked in.\n${words}`);
    return { status: 'SHOWN', detail: `${SHOWN} (nothing was committed)`, notes, words };
  }

  if (blobs.some((b) => b.held)) notes.push("NOTE a file with something held shows as changed in git: don't add it to a commit by hand");
  if (!blobs.length) return notes.length ? { status: 'NO-HISTORY', detail: "this repository's ignore rules keep the review records out, though not the plan", notes } : { status: 'UNCHANGED', detail: '(no review records written yet)', notes };

  // Built in an index of its own, so nothing staged gets in and no file on
  // disk is touched.
  const prefix = must(dir, ['rev-parse', '--show-prefix']).trim();
  const entries = blobs.map(({ file, text }) => ({
    file,
    // --path, so the repository's line-ending rules apply as they would to an add
    sha: text === null ? null : must(dir, ['hash-object', '-w', '--stdin', `--path=${file}`], { input: text }).trim(),
  }));
  const stage = (env) => {
    for (const { file, sha } of entries) {
      if (sha) must(dir, ['update-index', '--add', '--cacheinfo', `100644,${sha},${prefix}${file}`], { env });
      else must(dir, ['update-index', '--force-remove', '--', file], { env });
    }
  };
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-records-'));
  try {
    const env = { GIT_INDEX_FILE: path.join(temp, 'index') };
    if (born) must(dir, ['read-tree', 'HEAD'], { env });
    stage(env);
    const paths = entries.map((e) => e.file).filter((file) => (born ? git(dir, ['diff', '--cached', '--quiet', '--', file], { env }).code !== 0 : true));
    if (paths.length) must(dir, ['commit', '-q', '-m', message], { env });
    // whatever was staged of a record before, what is held included
    stage();
    if (!paths.length) return { status: 'UNCHANGED', notes };
    if (withText) fs.rmSync(path.join(dir, SHOWN), { force: true });
    return { status: 'COMMITTED', detail: `${must(dir, ['rev-parse', '--short', 'HEAD']).trim()} ${paths.join(' ')}`, notes };
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
}

export function runCli(argv) {
  const args = argv.slice(2);
  const options = {};
  const rest = [];
  let wrong = false;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-m' || args[i] === '--message') {
      options.message = args[++i];
      wrong ||= !options.message;
    } else if (args[i] === '--show-verdicts') options.show = true;
    else if (args[i] === '--with-text') options.withText = true;
    else rest.push(args[i]);
  }
  if (wrong || rest.length !== 1 || rest[0].startsWith('-') || (options.show && options.withText)) {
    console.error('Usage: node commit-records.mjs <solution folder> [-m "<message>"] [--show-verdicts | --with-text]');
    return 2;
  }
  try {
    const { status, detail, notes, words } = commitRecords(rest[0], options);
    for (const note of notes) console.log(note);
    if (words) console.log(words.trimEnd());
    console.log(detail ? `${status} ${detail}` : status);
    return 0;
  } catch (e) {
    console.error(e.message);
    return 1;
  }
}

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && fs.existsSync(process.argv[1]) ? fs.realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) process.exitCode = runCli(process.argv);
