#!/usr/bin/env node
// Commits a solution folder's review records, and keeps out of git what
// could tell a stranger about a weakness that is still there: the repository
// a plan is in can be public.
//
//   node commit-records.mjs <solution folder> [-m "<message>"]
//                           [--show-verdicts | --with-text]
//
// The records are the files in RECORDS below, which nothing can rebuild. An
// entry of review/logged-findings.yaml that a finding of the review led to
// says which, in `finding`, and waits until that one is settled.
// Each is taken entry by entry (an item, an answer, a tick):
//
// - An entry about something an open finding names is held: git keeps the
//   version it had, or none. An entry is about its own item, every item its
//   text gives the reference of, and, for a note, the item the note is `on`.
//   Open are the files in findings/, the entries of
//   review/open-weaknesses.yaml, and what review/findings.yaml, the plan
//   review's own, lists that isn't settled (see `settled` below), or lists as
//   not checked: that review isn't finished.
// - An answer with something the reviewer wrote in it (a comment, an answer, a
//   missing case, a decision they typed) is held until it has an outcome,
//   which is written when it is applied: until then nobody may have read it. So
//   is one whose words changed since that outcome: `words-of` says which it answers,
//   and for an outcome without it, the entry git has. The page puts a typed decision in
//   review/provenance.yaml too, where it is held as long.
// - While anything is open, all other new written words wait until an agent
//   that didn't write them has read them. That agent also confirms what the
//   planner marked a finding of the review as, which settles it. So the
//   entries such a finding holds are shown to it with the rest.
//     --show-verdicts   puts them in review/shown-words.yaml, which git
//                       ignores, prints them, and commits nothing
//     --with-text       commits those that still read as they were shown,
//                       if nothing has been opened since
//   One that agent took out of the shown words is written to
//   review/open-weaknesses.yaml by the next run, unless a weakness there is
//   about it already, so that it stays held once every finding is settled.
//   Without a review/findings.yaml that says when the review was done, nothing
//   tells whether one found something, so then all written words wait too. If
//   it was there at the last run, what was open then still holds.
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
// ignore rules keep out, and NOTE lines. Only --show-verdicts prints words,
// and an OPEN line for each finding of the review that isn't settled, with
// the sum of its wording, which a decision on it, or the confirmation of
// its mark, records as its `of`.
// Exits 0, 1 when it can't go on (nothing is committed), 2 for a wrong call.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LEVEL_LABEL } from 'review-viewer/attention.mjs';
import * as reviewFiles from 'review-viewer/review-files.mjs'; // whole: v0.43.0 has no wordsSum, and writes no words-of either
import { OUTCOME_STATUSES, STATUSES, VERDICTS, contentHash } from 'review-viewer/review-files.mjs';
import { decidesAlone, readProfile, resolveReviewer } from 'review-viewer/reviewer.mjs';
import { specialistKey } from 'review-viewer/util.mjs';
import { Lexer, parse, parseDocument, stringify } from 'yaml';
import { isObject } from './util.mjs';

const SHOWN = 'review/shown-words.yaml';
const FINDINGS = 'review/findings.yaml';
const DECISIONS = 'review/findings-provenance.yaml';
const WEAKNESSES = 'review/open-weaknesses.yaml';
const PROVENANCE = 'review/provenance.yaml';
const ANSWERS = 'review/answers.yaml';
const LOGGED = 'review/logged-findings.yaml';
const MESSAGE = "Record where the plan came from, its review ratings and the reviewer's answers";

// Each record, and where its entries are: `entries` is the key they are
// under, a list or a mapping. Whatever else is at the top is an entry too.
// With no `entries`, the whole file is one.
const RECORDS = [
  { file: PROVENANCE },
  { file: 'review/attention.json', entries: 'items' },
  { file: ANSWERS, entries: 'answers', list: true },
  { file: 'review/ticks.yaml', entries: 'ticks', list: true },
  { file: LOGGED, list: true },
];

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plural = (n) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
// never the parser's own message, which quotes the file
const unreadable = (file, why = "can't be read") => new Error(`${file} ${why}. Nothing was committed.`);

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

const mapping = (dir, file) => {
  const doc = data(readText(dir, file) ?? '{}', file) ?? {};
  if (!isObject(doc)) throw unreadable(file);
  return doc;
};

// A YAML file's tokens that aren't its data: comments, anchors and the like.
function marks(text) {
  const tokens = [...new Lexer().lex(text)];
  return tokens.filter((_, i) => tokens[i - 1] !== '\x1f'); // what follows that one is a plain value
}

// Words that reading the file as data wouldn't show, so nobody would be asked
// to read them.
function refuseHidden(file, text) {
  if (!file.endsWith('.json')) {
    if (marks(text).some((token) => /^[&*!%]/.test(token))) throw unreadable(file, 'has an anchor, an alias, a tag or a directive: write the values out');
  } else if (parseDocument(text, { logLevel: 'error' }).errors.some((e) => e.code === 'DUPLICATE_KEY')) throw unreadable(file, 'has the same key twice');
}

// ---- References ------------------------------------------------------------

// `solution-spec.components.x`, `components.x` and `my-plan:components.x` are
// one item, and so is a note whichever way it's named
const plainRef = (ref) => String(ref).replace(/^[a-z0-9-]+:/i, '').replace(/^solution-spec\./, '').replace(/^note\./, 'notes.');
const about = (a, b) => a === b || a.startsWith(`${b}.`) || b.startsWith(`${a}.`);
// not a part of a path, which is a citation
const REFERENCE = /(?<![\w./-])(?:solution-spec(?:\.[\w-]+)+|(?:requirements|components|connections|constraints|no-gos|notes?|story)(?:\.[\w-]+)+)/g;
const refsIn = (text) => [...new Set((text.match(REFERENCE) ?? []).map(plainRef))];

// What the plan has, its drafts included: whether a reference is one of its
// items, and what each of its notes is on.
function planItems(dir) {
  const specs = ['spec/solution-spec.yaml', 'spec/solution-spec.draft.yaml'].map((f) => mapping(dir, f));
  const items = new Set();
  const noteOn = new Map();
  for (const spec of specs) for (const c of Object.values(spec.components ?? {})) for (const r of c?.requirements ?? []) items.add(plainRef(r));
  const folder = path.join(dir, 'spec/requirements');
  if (fs.existsSync(folder)) for (const f of fs.readdirSync(folder, { recursive: true })) if (f.endsWith('.feature')) items.add(`requirements.${f.replace(/(?:\.draft)?\.feature$/, '').split(path.sep).join('.')}`);
  for (const r of [...items]) items.add(r.split('.').slice(0, 2).join('.')); // the activity
  for (const file of ['review/presentation.yaml', 'review/presentation.draft.yaml']) {
    const notes = mapping(dir, file).notes ?? [];
    for (const n of Array.isArray(notes) ? notes : Object.entries(notes).map(([key, n]) => ({ ...n, key }))) {
      const key = `notes.${n?.key}`;
      items.add(key);
      noteOn.set(key, [...noteOn.get(key) ?? [], ...refsIn(String(n?.on ?? ''))]);
    }
  }
  const names = specs.map((s) => s.solution).filter(Boolean);
  const inSpec = (ref) => specs.some((spec) => ref.split('.').reduce((at, k) => (at && typeof at === 'object' && Object.hasOwn(at, k) ? at[k] : undefined), spec) !== undefined);
  const has = (ref) => {
    if (typeof ref !== 'string') return false;
    const own = names.find((n) => ref.startsWith(`${n}:`));
    const local = own ? ref.slice(own.length + 1) : ref;
    return !local.includes(':') && (local === 'solution-spec' || items.has(plainRef(local)) || inSpec(plainRef(local)));
  };
  return { has, noteOn };
}

// ---- Entries ---------------------------------------------------------------

const COMMENTS = "the file's own comments";
const ADDRESS = ['finding', 'note', 'on', 'at'];

// A record's text as its entries, by name: { name: { value, ref, key } }. `ref`
// is what the entry is about, as the plan's references have it, and `key` the
// one it's under, when that isn't in its value.
function entriesOf(record, text) {
  const out = new Map();
  if (text === null) return out;
  const { file } = record;
  const doc = data(text, file) ?? (record.entries || !record.list ? {} : []);
  if (!isObject(doc) && record.entries) throw unreadable(file);
  const add = (name, value, { ref = '', key: under } = {}) => {
    let key = name;
    for (let n = 2; out.has(key); n += 1) key = `${name} (${n})`; // two answers on one item
    out.set(key, { value, ref, key: under });
  };
  const held = record.entries ? doc[record.entries] ?? (record.list ? [] : {}) : doc;
  if (record.list ? !Array.isArray(held) : !isObject(held)) throw unreadable(file);
  if (record.list) {
    for (const e of held) {
      const field = ADDRESS.find((k) => e?.[k] != null);
      add(field ? `${field}: ${e[field]}` : 'no address', e, { ref: field ? `${{ finding: 'finding:', note: 'notes.' }[field] ?? ''}${e[field]}` : '' });
    }
  } else for (const [key, e] of Object.entries(held)) add(key, e, { ref: key, key });
  if (record.entries) for (const [key, value] of Object.entries(doc)) if (key !== record.entries) add(`top: ${key}`, value, { key });
  if (!file.endsWith('.json')) {
    const comments = marks(text).filter((token) => token.startsWith('#')).map((c) => c.trimEnd());
    if (comments.length) add(COMMENTS, comments);
  }
  return out;
}

// What a field may hold and not be written words, by its name: one of a few
// values, a day or a time, the sum of something, a number, or the reference
// of an item the plan has. Any other field is words, whatever it holds.
const RATES = ['yes', 'partly', 'no', 'high', 'medium', 'low'];
const DAY = /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d:\d\d(?:\.\d+)?Z)?$/;
const SUM = /^(?=.*[A-Z])[\w-]{16}$/; // a word of 16 letters is no sum
const NONE = [];
const REF = (v, plan) => plan.has(v);
const FIELDS = new Map(Object.entries({
  origin: ['told', 'built-on', 'own', 'from-solution', 'specialist'],
  verdict: VERDICTS,
  status: [...OUTCOME_STATUSES, ...STATUSES],
  outcome: ['adequate', 'corrected', 'agrees', 'decided', 'needs-approval', 'cant-decide'], // in an answer it's a sentence
  cases: ['reviewed'],
  level: Object.keys(LEVEL_LABEL),
  route: ['reviewer'],
  skill: ['solution-planner'],
  value: RATES, decided: RATES, uncertainty: RATES, impact: RATES, leverage: RATES,
  date: DAY, rated: DAY, 'verdict-at': DAY, 'reviewed-at': DAY,
  of: SUM, 'verdict-of': SUM, 'outcome-of': SUM, 'comment-of': SUM, 'back-of': SUM, 'words-of': SUM, 'factors-of': SUM, 'reviewed-hash': SUM,
  on: REF, requirements: REF, checked: REF,
  at: ['summary', 'findings'],
  note: (v, plan) => plan.has(`notes.${v}`),
  version: NONE, step: NONE, resolved: NONE, factors: NONE, 'specialist-review': NONE, specialistReview: NONE, 'cases-checked': NONE,
}));

function worded(value, plan, key) {
  const allowed = key === undefined ? NONE : FIELDS.get(key);
  if (!allowed) return true;
  if (Array.isArray(value)) return value.some((v) => worded(v, plan, key));
  if (isObject(value)) return Object.entries(value).some(([k, v]) => worded(v, plan, k));
  if (typeof value !== 'string') return false;
  if (Array.isArray(allowed)) return !allowed.includes(value);
  return allowed instanceof RegExp ? !allowed.test(value) : !allowed(value, plan);
}

// whether an entry holds written words, the name it's under included
const hasWords = (plan, name, { value, ref, key }) => {
  if (name.startsWith('top: ')) return !FIELDS.has(key) || worded(value, plan, key);
  return name === COMMENTS || (key !== undefined && !plan.has(ref)) || worded(value, plan);
};

// what a line may call an entry: its name can be words too
function called(plan, name, { ref, key }) {
  if (name === COMMENTS || (name.startsWith('top: ') && FIELDS.has(key))) return name;
  return plan.has(ref) || FIELDS.get('at').includes(ref) ? name : "an entry whose name isn't the reference of an item";
}

// ---- Open findings ---------------------------------------------------------

const list = (dir, file, key) => {
  const text = readText(dir, file);
  if (text === null) return null;
  const doc = data(text, file);
  const found = key && isObject(doc) ? doc[key] : key ? undefined : doc ?? [];
  if (!Array.isArray(found) || !found.every(isObject)) throw unreadable(file);
  return found;
};

// The sum of what a finding of the plan's review says, in that review: a
// decision counts for nothing once the finding reads differently or a later
// review lists it again.
function wordingSum({ status: _s, outcome: _o, ...finding }, reviewed) {
  return contentHash([finding, reviewed ?? null]);
}

// Whether a finding the review lists is dealt with (SKILL.md, "The findings
// file"). What the planner marked it as isn't enough by itself: the agent that
// reads the words has to have confirmed that mark, or the person, or a
// specialist that decides alone, has to have decided on it, as it reads now.
// Otherwise only the next review settles it, by not listing it again.
const marked = ({ status, severity }) => ['fixed', 'moot'].includes(status) || (status === 'logged' && severity === 'low');
function settled(finding, of, decision, alone) {
  if (!marked(finding) || !isObject(decision)) return false;
  const confirmed = decision['outcome-confirmed'];
  // one name only, so that the planner can't pass under another
  if (isObject(confirmed) && confirmed.by === 'reading-agent' && confirmed.status === finding.status && confirmed.of === of) return true;
  if (finding.status === 'logged' || decision.of !== of) return false;
  if (decision.origin === 'told') return typeof decision.quote === 'string' && decision.quote.trim() !== '';
  return decision.origin === 'specialist' && alone().has(specialistKey(decision.specialist));
}

// Which specialists decide alone, from the reviewer's profile.
function deciders(dir) {
  const ratings = 'review/attention.json';
  const { root, reviewer } = resolveReviewer({ ratedFor: mapping(dir, ratings).reviewer });
  try {
    return root && reviewer ? decidesAlone(readProfile(root, reviewer).text) : new Set();
  } catch {
    return new Set();
  }
}

// Where the last run left what it found open in findings.yaml: in git's own
// folder, so that it's never committed and deleting the file doesn't lose it.
function traceFile(dir) {
  const name = contentHash(must(dir, ['rev-parse', '--show-prefix']).trim());
  return path.resolve(dir, must(dir, ['rev-parse', '--git-path', `solution-planner/${name}.json`]).trim());
}

const weakness = (w) => ({ id: null, weakness: true, entry: w.entry, refs: refsIn(stringify(w)), text: stringify(w) });

// { open: [{ id, refs, mark, of, text }], unknown }: what is open, and, when
// there may be more that nothing here lists, why. `mark`: what the planner
// marked it as, which nobody has confirmed. `lost`: its file was deleted, so
// no confirmation counts, only a new review.
function openFindings(dir) {
  const open = [];
  const folder = path.join(dir, 'findings');
  if (fs.existsSync(folder)) {
    for (const f of fs.readdirSync(folder, { withFileTypes: true, recursive: true })) {
      if (!f.isFile() || ['.keep', '.gitkeep'].includes(f.name)) continue;
      const text = fs.readFileSync(path.join(f.parentPath, f.name), 'utf8');
      open.push({ id: path.parse(f.name).name, refs: refsIn(text), text });
    }
  }
  for (const w of list(dir, WEAKNESSES) ?? []) open.push(weakness(w));

  const trace = traceFile(dir);
  const findings = list(dir, FINDINGS, 'findings');
  if (!findings) {
    if (!fs.existsSync(trace)) return { open, unknown: `there is no ${FINDINGS}` };
    const lost = JSON.parse(fs.readFileSync(trace, 'utf8')).map(({ mark: _, of: __, ...f }) => ({ ...f, lost: true }));
    return { open: [...open, ...lost], unknown: `${FINDINGS} was deleted since the last run`, deleted: true };
  }
  // what the format says stops everything
  if (findings.some((f) => !f.id || !f.kind || !f.text) || new Set(findings.map((f) => String(f.id))).size < findings.length) throw unreadable(FINDINGS);
  // a list without its date may be one that no reviewer wrote
  const { reviewed, 'not-checked': unchecked = [] } = mapping(dir, FINDINGS); // an older file has no such list
  const filled = (v) => typeof v === 'string' && v.trim() !== '';
  if (!Array.isArray(unchecked) || !unchecked.every((u) => isObject(u) && filled(u.what) && filled(u.why) && (u.on === undefined || (Array.isArray(u.on) && u.on.every(filled))))) throw unreadable(FINDINGS);
  const decisions = mapping(dir, DECISIONS);
  let alone;
  const left = findings.map((f) => ({ f, of: wordingSum(f, reviewed) }))
    .filter(({ f, of }) => !settled(f, of, decisions[`finding:${f.id}`], () => (alone ??= deciders(dir))))
    .map(({ f, of }) => ({ id: String(f.id), refs: refsIn(stringify(f)), mark: marked(f) ? f.status : undefined, of, text: stringify(f) }));
  // as open as a finding, until a review has checked it
  for (const u of unchecked) left.push({ id: null, refs: refsIn(stringify(u)), text: stringify(u) });
  fs.mkdirSync(path.dirname(trace), { recursive: true });
  fs.writeFileSync(trace, JSON.stringify(left));
  return { open: [...open, ...left], unknown: reviewed?.date ? null : `${FINDINGS} doesn't say when a review was done` };
}

const shownSum = (file, name, value) => contentHash([file, name, value]);

const READER = "an agent that didn't write them";

// The open findings an entry is about.
function findingsOn(open, plan, file, name, { value, ref }) {
  const refs = refsIn(stringify([ref, name, value], { lineWidth: 0 }));
  const all = refs.flatMap((r) => [r, ...plan.noteOn.get(r) ?? []]);
  return open.filter((f) => ref === 'findings' || (f.entry !== undefined && f.entry === `${file} ${name}`) || (f.id !== null && (ref === `finding:${f.id}` || value?.because?.finding === f.id))
    || f.refs.some((r) => all.some((a) => about(r, a))));
}

// Whether an entry of the answers has words of the reviewer's that nobody has
// said they dealt with: the page keeps an outcome when the comment is edited.
const typed = (e) => (e?.decision?.how === 'typed' ? e.decision.quote ?? null : null);
const REVIEWER_WORDS = ['comment', 'answer', 'missing'];
function unapplied(value, before) {
  if (!isObject(value)) return false;
  const said = (e) => [...REVIEWER_WORDS.map((k) => e?.[k] ?? null), typed(e)];
  if (said(value).every((v) => v === null)) return false;
  if (typeof value.outcome !== 'string' || !value.outcome.trim()) return true;
  if (typeof value['words-of'] === 'string') return value['words-of'] !== reviewFiles.wordsSum?.(value);
  return Boolean(before?.outcome) && same([before.outcome, before.resolved], [value.outcome, value.resolved]) && !same(said(before), said(value));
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
  if (!keep.has(COMMENTS)) doc = parseDocument(stringify(doc.toJS() ?? (record.entries || !record.list ? {} : []), { lineWidth: 0 })); // which leaves them out
  const put = (at, name, value) => {
    if (!keep.has(name)) doc.deleteIn(at);
    else if (!same(keep.get(name), value)) doc.setIn(at, doc.createNode(keep.get(name), { aliasDuplicateObjects: false }));
  };
  const items = [...now].filter(([name]) => !name.startsWith('top: ') && name !== COMMENTS);
  // from the end, so that taking one out of a list doesn't move the others
  for (const [i, [name, { value }]] of [...items.entries()].reverse()) put([...record.entries ? [record.entries] : [], record.list ? i : name], name, value);
  for (const [name, { value }] of now) if (name.startsWith('top: ')) put([name.slice('top: '.length)], name, value);
  return doc.toString({ lineWidth: 0 });
}

// Puts the ignore line for a file of words in the folder's .gitignore when
// nothing keeps that file out yet: an older plan's hasn't got it.
function ignore(dir, words, notes) {
  if (ignored(dir, words)) return;
  const file = path.join(dir, '.gitignore');
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  fs.writeFileSync(file, `${before}${!before || before.endsWith('\n') ? '' : '\n'}${words}\n`);
  notes.push(`NOTE added ${words} to .gitignore, which is left for you to commit with the plan`);
}

// What the reading agent took out of the shown words, kept as weaknesses:
// taking it out alone would hold it only while something else is open.
function keepTakenOut(dir, records, shown, open, plan, notes) {
  const out = [];
  for (const { record: { file }, now, was } of records) {
    for (const [name, entry] of now) {
      if (!shown.shown?.includes(shownSum(file, name, entry.value)) || Object.hasOwn(shown[file] ?? {}, name)) continue;
      if (was.has(name) && same(was.get(name).value, entry.value)) continue;
      if (findingsOn(open.filter((f) => f.weakness), plan, file, name, entry).length) continue;
      out.push({ entry: `${file} ${name}`, what: 'The agent that read this entry took it out of what could be committed.', why: 'It tells, or may tell, of a weakness that is still there.', date: new Date().toISOString().slice(0, 10) });
      notes.push(`NOTE ${file} ${called(plan, name, entry)} was taken out of the shown words: ${WEAKNESSES} holds it now`);
    }
  }
  if (!out.length) return;
  ignore(dir, WEAKNESSES, notes);
  const doc = parseDocument(readText(dir, WEAKNESSES) ?? '[]');
  if (!doc.contents?.items) doc.contents = doc.createNode([]);
  doc.contents.flow = false;
  for (const w of out) doc.add(doc.createNode(w));
  fs.writeFileSync(path.join(dir, WEAKNESSES), doc.toString({ lineWidth: 0 }));
  open.push(...out.map(weakness));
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
  const plan = planItems(dir);
  const { open, unknown, deleted } = openFindings(dir);
  if (deleted) notes.push(`NOTE ${unknown}: what it had open then still holds, until a review writes a new one`);
  // what was shown was read beside what was open then, and maybe settled since
  // (a weakness needn't be: what it is about is held, whatever was read)
  const beside = [...open.filter((f) => !f.weakness).map((f) => contentHash([f.id, f.text])), ...(unknown ? [contentHash(unknown)] : [])];
  const shownBefore = mapping(dir, SHOWN);
  const read = (file, name) => (beside.every((sum) => shownBefore.beside?.includes(sum)) ? shownBefore[file]?.[name] : undefined);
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
    if (text !== null) refuseHidden(record.file, text);
    records.push({ record, text, old, now: entriesOf(record, text), was: old === null ? new Map() : entriesOf(record, old) });
  }
  keepTakenOut(dir, records.filter((r) => r.text !== null), shownBefore, open, plan, notes);
  const answers = records.find((r) => r.record.file === ANSWERS);
  const waiting = new Set([...answers?.now ?? []].filter(([name, e]) => unapplied(e.value, answers.was.get(name)?.value)).map(([, e]) => typed(e.value)?.trim()).filter(Boolean));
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
      const on = findingsOn(open, plan, file, name, entry);
      const confirmable = on.length > 0 && on.every((f) => f.mark);
      const toApply = file === ANSWERS ? unapplied(entry.value, before?.value) : file === PROVENANCE && waiting.has(String(entry.value?.quote ?? '').trim());
      const why = toApply || (on.length > 0 && !(show && confirmable));
      const waits = (on.length || ((open.length || unknown) && hasWords(plan, name, entry)))
        && !(withText && same(read(file, name), entry.value));
      if (!why && !waits) {
        keep.set(name, entry.value);
        continue;
      }
      whole = false;
      if (before && name !== COMMENTS) keep.set(name, before.value);
      if (why) notes.push(`HELD ${file} ${called(plan, name, entry)} (${toApply ? 'the reviewer wrote something here that has no outcome yet: apply it first' : confirmable ? `nobody has confirmed what a finding about this is marked: run --show-verdicts, and have ${READER} do it` : on.some((f) => f.lost) ? `${FINDINGS} was deleted with a finding about this still open: held until a review writes a new one` : 'an open finding is about this'})`);
      else {
        unread += 1;
        (toRead[file] ??= {})[name] = entry.value;
      }
    }
    if (unread && !show) {
      notes.push(`HELD ${file} ${plural(unread)} (${unknown ?? 'a finding is open'}: run --show-verdicts, have ${READER} read the words, then --with-text)`);
    }
    // as it is on disk when nothing is held, and as git has it when nothing else is new
    const next = whole ? text : rebuilt(record, text, keep);
    const nothingNew = old !== null && !whole && same([...keep], [...was].filter(([name]) => name !== COMMENTS || keep.has(name)).map(([name, e]) => [name, e.value]));
    if (!whole && !keep.size) blobs.push({ file, text: old, held: true });
    else blobs.push({ file, text: nothingNew ? old : next, held: !whole });
  }

  if (show) {
    for (const f of open) if (f.of) notes.push(`OPEN finding:${f.id} [of ${f.of}]${f.mark ? ` marked ${f.mark}, not confirmed` : ''}`);
    if (Object.keys(toRead).length) notes.push(`NOTE ${unknown ?? 'a finding is open'}: have ${READER} read these words for a weakness that is still there, before you run --with-text`);
    const file = path.join(dir, SHOWN);
    if (!Object.keys(toRead).length) {
      fs.rmSync(file, { force: true });
      return { status: 'SHOWN', detail: 'nothing new to read (nothing was committed)', notes };
    }
    ignore(dir, SHOWN, notes);
    const words = stringify(toRead, { lineWidth: 0, aliasDuplicateObjects: false });
    const sums = Object.entries(toRead).flatMap(([f, entries]) => Object.entries(entries).map(([name, value]) => shownSum(f, name, value)));
    fs.writeFileSync(file, `# What commit-records.mjs would commit with --with-text. Never checked in.\n# Take out an entry to keep it out; leave the two lists of sums alone.\nbeside: [${beside.join(', ')}]\nshown: [${sums.join(', ')}]\n${words}`);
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
