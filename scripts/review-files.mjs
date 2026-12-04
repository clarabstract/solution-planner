// The review server's two working files, review/answers.yaml and
// review/questions.yaml: reading, checking, and writing them atomically.
// See references/review-answers-format.md.

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Document, parse } from 'yaml';
import { findTarget, targetId } from './review-targets.mjs';
import { isObject } from './util.mjs';

export const ANSWERS = 'answers.yaml';
export const QUESTIONS = 'questions.yaml';
export const VERDICTS = ['accept', 'overrule'];
export const STATUSES = ['open', 'answered'];
const MAX_TEXT = 8000;

export class FileError extends Error {}

const HEADER = {
  [ANSWERS]: ' The reviewer\'s answers, written by the review server.\n Working file: the planner applies it and deletes it. Never check it in.\n Write an outcome with\n node scripts/review-server.mjs outcome <solution folder> (--note|--on|--at) <target> --text "..."',
  [QUESTIONS]: ' Questions from the review page, and the planner\'s replies.\n Working file: never check it in. Reply with\n node scripts/review-server.mjs reply <solution folder> <id> --text "..."',
};

// ---- Writing ---------------------------------------------------------------

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Writes beside the file, then renames over it, so a reader never sees half a
// file. Windows can refuse the rename for a moment while something else has
// the file open, so it tries again briefly.
export function atomicWrite(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  writeFileSync(tmp, text, 'utf8');
  for (let i = 0; ; i++) {
    try {
      renameSync(tmp, file);
      return;
    } catch (e) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) {
        try { unlinkSync(tmp); } catch {}
        throw e;
      }
      pause(25);
    }
  }
}

function writeList(reviewDir, name, key, list) {
  const doc = new Document({ [key]: list });
  doc.commentBefore = HEADER[name];
  atomicWrite(path.join(reviewDir, name), doc.toString({ lineWidth: 70 }));
}

export const writeAnswers = (reviewDir, entries) => writeList(reviewDir, ANSWERS, 'answers', entries);
export const writeQuestions = (reviewDir, questions) => writeList(reviewDir, QUESTIONS, 'questions', questions);

// ---- Reading ---------------------------------------------------------------

// A missing file is an empty list. A file that isn't YAML, or has no list
// under its key, is an error: overwriting it would lose what's in it.
function readList(reviewDir, name, key) {
  const file = path.join(reviewDir, name);
  if (!existsSync(file)) return [];
  let doc;
  try {
    doc = parse(readFileSync(file, 'utf8'));
  } catch (e) {
    throw new FileError(`Cannot parse ${file}: ${String(e.message).split('\n')[0]}`);
  }
  if (doc === null || doc === undefined) return [];
  if (!isObject(doc) || !(doc[key] === undefined || doc[key] === null || Array.isArray(doc[key]))) {
    throw new FileError(`${file} should be a mapping with a list under "${key}"`);
  }
  return doc[key] ?? [];
}

export const readAnswers = (reviewDir) => readList(reviewDir, ANSWERS, 'answers');
export const readQuestions = (reviewDir) => readList(reviewDir, QUESTIONS, 'questions');

// ---- Checking --------------------------------------------------------------

const cleanText = (v, field) => {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== 'string') throw new FileError(`${field} must be text`);
  const t = v.replace(/\r\n?/g, '\n').trim();
  if (t.length > MAX_TEXT) throw new FileError(`${field} is longer than ${MAX_TEXT} characters`);
  return t || undefined;
};

// Fields only the planner writes, with the outcome command. outcomeHtml is
// what the server's state adds; a page that sends an entry back with it is
// not refused.
export const PLANNER_FIELDS = ['outcome', 'resolved', 'outcomeHtml'];
// Written only by the server, when the reviewer records a proposed answer
// (see recordProposal); a page that sends it back is not refused, and not
// believed either.
export const SERVER_FIELDS = ['proposed-by', 'reviewed-hash'];
// Worked out by the server for the page (see casesState), never stored; a
// page that sends an entry back with it is not refused.
export const DERIVED_FIELDS = ['casesChanged'];

// Which fields an entry may hold, given what it points at.
function allowedFields(found) {
  if (found.kind === 'note') return found.target.kind === 'unresolved' ? ['answer', 'comment'] : ['verdict', 'comment'];
  if (found.kind === 'item' && found.target.type === 'requirement') return ['cases', 'missing', 'comment'];
  return ['comment'];
}

// Checks one entry against the plan as it is now and returns it in its stored
// form: the target written canonically, empty fields left out. Throws a
// FileError saying what's wrong.
export function normalizeAnswer(m, targets, raw) {
  if (!isObject(raw)) throw new FileError('an answer must be a mapping');
  const found = findTarget(m, targets, raw);
  if (found.error) throw new FileError(found.error);
  const allowed = allowedFields(found);
  // the planner's outcome is never taken from here: the server carries it over (see carryOutcome)
  const fieldsIn = Object.keys(raw).filter((k) => !['note', 'on', 'at', ...PLANNER_FIELDS, ...SERVER_FIELDS, ...DERIVED_FIELDS].includes(k));
  for (const k of fieldsIn) {
    if (!allowed.includes(k)) {
      const what = found.kind === 'note' ? `a ${found.target.kind} note` : found.kind === 'item' ? `a ${found.target.type}` : 'part of the walkthrough';
      throw new FileError(`${k} is not something an answer on ${what} can hold (it can hold ${allowed.join(', ')})`);
    }
  }
  const out = found.kind === 'note' ? { note: found.target.note } : found.kind === 'item' ? { on: found.target.on } : { at: found.target.at };
  if (raw.verdict !== undefined && raw.verdict !== null) {
    if (!VERDICTS.includes(raw.verdict)) throw new FileError('verdict must be accept or overrule');
    out.verdict = raw.verdict;
  }
  const answer = cleanText(raw.answer, 'answer');
  if (answer) out.answer = answer;
  if (raw.cases !== undefined && raw.cases !== null) {
    if (raw.cases !== 'reviewed') throw new FileError('cases can only be reviewed');
    out.cases = 'reviewed';
  }
  if (raw.missing !== undefined && raw.missing !== null) {
    if (!Array.isArray(raw.missing)) throw new FileError('missing must be a list of text');
    if (raw.missing.length > 100) throw new FileError('missing holds at most 100 cases');
    const list = raw.missing.map((x, i) => cleanText(x, `missing[${i}]`)).filter(Boolean);
    if (list.length) out.missing = list;
  }
  const comment = cleanText(raw.comment, 'comment');
  if (comment) out.comment = comment;
  return out;
}

const hasContent = (e) => Object.keys(e).some((k) => !['note', 'on', 'at'].includes(k));

// Puts one answer into the list: replaces the entry with the same target, or
// adds it at the end. An answer with nothing in it removes the entry.
export function setAnswer(entries, entry) {
  const id = targetId(entry);
  const i = entries.findIndex((e) => isObject(e) && targetId(e) === id);
  const next = entries.slice();
  if (!hasContent(entry)) {
    if (i >= 0) next.splice(i, 1);
  } else if (i >= 0) next[i] = entry;
  else next.push(entry);
  return next;
}

// A save from the page never drops the planner's outcome: it is copied over
// from the entry on file for the same target.
export function carryOutcome(entries, entry) {
  const id = targetId(entry);
  const old = entries.find((e) => isObject(e) && targetId(e) === id);
  if (!old) return entry;
  const out = { ...entry };
  if (typeof old.outcome === 'string') out.outcome = old.outcome;
  if (typeof old.resolved === 'string') out.resolved = old.resolved;
  return out;
}

// A save from the page keeps the entry's proposed-by only while the verdict,
// answer and comment are what the proposal recorded; any change to them
// makes it the reviewer's own, and the marker goes.
export function carryProposedBy(entries, entry) {
  const id = targetId(entry);
  const old = entries.find((e) => isObject(e) && targetId(e) === id);
  const out = { ...entry };
  delete out['proposed-by'];
  if (old && typeof old['proposed-by'] === 'string' && PROPOSAL_FIELDS.every((k) => (old[k] ?? '') === (out[k] ?? ''))) out['proposed-by'] = old['proposed-by'];
  return out;
}

// ---- What was reviewed ------------------------------------------------------
// A "cases: reviewed" tick is for the requirement as it read then. The server
// stores a hash of its wording and cases with the tick (reviewed-hash), and a
// tick whose hash no longer matches doesn't count: the page shows the cases as
// changed since review, and asks for them again.

// The requirement's title, statement, background and cases. Its tags and
// level are left out: rating it differently doesn't change what was read.
export function casesHash(m, on) {
  const key = /^requirements\.(.+)$/.exec(String(on ?? ''))?.[1];
  const r = key ? m.requirements.find((x) => x.key === key) : null;
  if (!r) return null;
  return hash16(JSON.stringify([r.title ?? '', r.statement ?? '', r.background ?? null, r.items ?? []]));
}

// A save from the page: `fresh` (the reviewer ticked the box just now, on the
// page as the server has it) records the hash of the requirement as it is.
// Otherwise the hash on file is kept while the tick stays, so saving a
// comment or a missing case never makes an old tick current.
export function stampReviewed(m, entries, entry, { fresh = false } = {}) {
  const out = { ...entry };
  delete out['reviewed-hash'];
  if (out.cases !== 'reviewed' || out.on == null) return out;
  if (fresh) {
    const h = casesHash(m, out.on);
    if (h) out['reviewed-hash'] = h;
    return out;
  }
  const old = entries.find((e) => isObject(e) && targetId(e) === targetId(out));
  if (old && old.cases === 'reviewed' && typeof old['reviewed-hash'] === 'string') out['reviewed-hash'] = old['reviewed-hash'];
  return out;
}

// null when the entry has no tick or the tick is for the requirement as it is
// now; 'changed' when the wording or cases changed since; 'unrecorded' when
// the tick was saved before the page recorded what was reviewed.
export function casesState(m, entry) {
  if (!isObject(entry) || entry.cases !== 'reviewed' || entry.on == null) return null;
  const now = casesHash(m, entry.on);
  if (!now) return null; // the requirement is gone: staleAnswers reports it
  if (typeof entry['reviewed-hash'] !== 'string') return 'unrecorded';
  return entry['reviewed-hash'] === now ? null : 'changed';
}

// Writes the planner's outcome on an entry, found by its address as stored
// (so an entry whose item the planner has since removed can still get one),
// else by the address resolved against the plan. With no entry yet, one is
// added holding only the outcome. `address` is { note } | { on } | { at }.
// `m` and `targets` may be null when the plan can't be read; then only an
// address already in the file works.
export function setOutcome(entries, address, text, { m = null, targets = null, now = new Date() } = {}) {
  const named = ['note', 'on', 'at'].filter((f) => address[f] !== undefined && address[f] !== null);
  if (named.length !== 1) throw new FileError('name exactly one of --note, --on and --at');
  const outcome = cleanText(text, 'the outcome');
  if (!outcome) throw new FileError('the outcome is empty');
  let i = entries.findIndex((e) => isObject(e) && targetId(e) === targetId(address));
  let key = address;
  if (i < 0) {
    if (!m) throw new FileError(`answers.yaml has no entry for ${targetId(address)}, and the plan can't be read to find it`);
    const found = findTarget(m, targets, address);
    if (found.error) throw new FileError(`answers.yaml has no entry for ${targetId(address)}, and ${found.error}`);
    key = found.kind === 'note' ? { note: found.target.note } : found.kind === 'item' ? { on: found.target.on } : { at: found.target.at };
    i = entries.findIndex((e) => isObject(e) && targetId(e) === targetId(key));
  }
  const next = entries.slice();
  const entry = { ...(i >= 0 ? entries[i] : key), outcome, resolved: now.toISOString() };
  if (i >= 0) next[i] = entry;
  else next.push(entry);
  return { entries: next, entry };
}

// Entries that no longer fit the plan: their target is gone, or they hold a
// field it can't take (a note that changed kind). They stay in the file.
export function staleAnswers(m, targets, entries) {
  const out = [];
  for (const e of entries) {
    try {
      normalizeAnswer(m, targets, e);
    } catch (err) {
      out.push({ entry: e, reason: err.message });
    }
  }
  return out;
}

export function staleQuestions(m, targets, questions) {
  return questions
    .filter((q) => isObject(q))
    .map((q) => ({ q, found: findTarget(m, targets, { note: q.note, on: q.on, at: q.at }) }))
    .filter((x) => x.found.error)
    .map((x) => ({ id: x.q.id, reason: x.found.error }));
}

// ---- Questions -------------------------------------------------------------

export function nextQuestionId(questions) {
  const n = Math.max(0, ...questions.map((q) => Number(/^q(\d+)$/.exec(isObject(q) ? String(q.id) : '')?.[1] ?? 0)));
  return `q${n + 1}`;
}

export function newQuestion(m, targets, raw, questions, now = new Date()) {
  if (!isObject(raw)) throw new FileError('a question must be a mapping');
  for (const k of Object.keys(raw)) if (!['note', 'on', 'at', 'text'].includes(k)) throw new FileError(`a question has no field ${k}`);
  const found = findTarget(m, targets, raw);
  if (found.error) throw new FileError(found.error);
  const text = cleanText(raw.text, 'text');
  if (!text) throw new FileError('a question needs text');
  const q = { id: nextQuestionId(questions) };
  if (found.kind === 'note') q.note = found.target.note;
  else if (found.kind === 'item') q.on = found.target.on;
  else q.at = found.target.at;
  Object.assign(q, { text, asked: now.toISOString(), status: 'open' });
  return { question: q, target: found };
}

// The one stdout line that wakes a watching agent.
export function questionLine(q, found) {
  const t = found.target;
  const info = { id: q.id };
  if (q.note) Object.assign(info, { note: q.note, kind: t.kind, ...(t.on ? { about: t.on } : {}) });
  else if (q.on) info.on = q.on;
  else Object.assign(info, { at: q.at, ...(t.section ? { section: t.section } : {}), ...(t.block ? { block: t.block } : {}) });
  info.name = t.name;
  info.text = q.text;
  return `QUESTION ${JSON.stringify(info)}`;
}

// A reply replaces the one before it, and its proposal (or the lack of one)
// replaces the earlier proposal. `proposal` is as checkProposal returns it;
// `dropped` says why a proposal that came with the reply was left out.
export function addReply(questions, id, text, now = new Date(), { proposal = null, dropped = null } = {}) {
  const i = questions.findIndex((q) => isObject(q) && q.id === id);
  if (i < 0) throw new FileError(`there is no question ${id}`);
  const reply = cleanText(text, 'the reply');
  if (!reply) throw new FileError('the reply is empty');
  const next = questions.slice();
  const q = { ...questions[i], status: 'answered', reply, replied: now.toISOString() };
  delete q.proposal;
  delete q['proposal-dropped'];
  if (proposal) q.proposal = proposal;
  if (dropped) q['proposal-dropped'] = dropped;
  next[i] = q;
  return next;
}

// ---- Proposed answers --------------------------------------------------------
// A reply may carry one proposal: what the reviewer could record on a note or
// item with one click. Nothing here records it; see recordProposal.

export const PROPOSAL_FIELDS = ['verdict', 'answer', 'comment'];
// controls and the characters that make text show other than it is stored
// (bidirectional overrides and isolates, the directional marks)
const HIDDEN_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f‎‏‪-‮⁦-⁩]/;
const hash16 = (s) => createHash('sha256').update(s).digest('base64url').slice(0, 16);
const addressOf = (found) => (found.kind === 'note' ? { note: found.target.note } : found.kind === 'item' ? { on: found.target.on } : { at: found.target.at });
const entryAt = (entries, id) => entries.find((e) => isObject(e) && targetId(e) === id);
const addressIn = (x) => Object.fromEntries(['note', 'on', 'at'].filter((k) => x[k] !== undefined && x[k] !== null).map((k) => [k, x[k]]));

// What a note says (its kind, text and alternative), so a proposal can tell
// it was reworded since. Only notes have one.
export function targetHash(m, found) {
  if (found.kind !== 'note') return null;
  const n = m.notes.find((x) => x.key === found.target.note);
  return n ? hash16(JSON.stringify([n.kind, n.text, n.alternative ?? ''])) : null;
}
// What is recorded now in the fields a proposal would set
const recordedOf = (entry, keys) => Object.fromEntries(keys.filter((k) => entry && typeof entry[k] === 'string' && entry[k]).map((k) => [k, entry[k]]));
export const recordedHash = (entry, keys) => hash16(JSON.stringify(recordedOf(entry, keys)));

// Checks a proposal for question `q` like reviewer input, against the plan
// and the answers as they are now, and returns it in its stored form: the
// target written canonically, the fields, and the two hashes that later tell
// whether it is out of date. `raw` is { note?, verdict?, answer?, comment? };
// without `note` the target is the question's own. Throws a FileError.
export function checkProposal(m, targets, q, raw, answers) {
  if (!isObject(raw)) throw new FileError('a proposal must be a mapping');
  for (const k of Object.keys(raw)) if (!['note', ...PROPOSAL_FIELDS].includes(k)) throw new FileError(`a proposal has no field ${k}`);
  const found = findTarget(m, targets, raw.note !== undefined && raw.note !== null ? { note: raw.note } : addressIn(q));
  if (found.error) throw new FileError(`the proposal's target: ${found.error}`);
  const fields = {};
  for (const k of PROPOSAL_FIELDS) {
    if (raw[k] === undefined || raw[k] === null || raw[k] === '') continue;
    if (k === 'verdict') {
      if (!VERDICTS.includes(raw.verdict)) throw new FileError('the proposal: verdict must be accept or overrule');
      fields.verdict = raw.verdict;
      continue;
    }
    const t = cleanText(raw[k], `the proposal's ${k}`);
    if (!t) continue;
    if (HIDDEN_CHARS.test(t)) throw new FileError(`the proposal's ${k} holds control or text-direction characters, which would show other than it is stored`);
    fields[k] = t;
  }
  const keys = Object.keys(fields);
  const shapes = [['verdict'], ['verdict', 'comment'], ['answer'], ['comment']];
  if (!shapes.some((s) => s.length === keys.length && s.every((k) => keys.includes(k)))) {
    throw new FileError('a proposal holds a verdict (with or without a comment), an answer, or a comment, and nothing else');
  }
  const address = addressOf(found);
  try {
    normalizeAnswer(m, targets, { ...address, ...fields });
  } catch (e) {
    throw new FileError(`the proposal: ${e.message}`);
  }
  const th = targetHash(m, found);
  return { ...address, ...fields, ...(th ? { 'target-hash': th } : {}), 'recorded-hash': recordedHash(entryAt(answers, targetId(address)), keys) };
}

// What the page shows of question q's proposal, or null: the target and its
// name, the fields, what is recorded there now, and a status:
//   open       it can be used (`replace` when something is recorded there)
//   used       recorded from it, and unchanged since
//   changed    recorded from it, then changed by the reviewer
//   dismissed  the reviewer put it aside
//   stale      the target or what is recorded there changed since; `reason`
//              says how, and `gone` that the target is no longer in the plan
// `fp` is a fingerprint of the proposal, which a use must send back, so a
// proposal replaced after the page showed it is never recorded unseen.
export function proposalView(m, targets, answers, q) {
  const p = isObject(q) ? q.proposal : null;
  if (!isObject(p)) return null;
  const address = addressIn(p);
  const fields = Object.fromEntries(PROPOSAL_FIELDS.filter((k) => typeof p[k] === 'string' && p[k]).map((k) => [k, p[k]]));
  const keys = Object.keys(fields);
  const entry = entryAt(answers, targetId(address)) ?? {};
  const found = findTarget(m, targets, address);
  const view = {
    fp: hash16(JSON.stringify([q.id, q.replied ?? '', address, fields])),
    target: address,
    targetName: found.error ? targetId(address) : found.kind === 'note' ? `the note “${found.target.name}”` : found.kind === 'item' ? `${found.target.type} ${found.target.key}` : found.target.name,
    elsewhere: targetId(address) !== targetId(addressIn(q)),
    fields,
    recorded: recordedOf(entry, keys),
  };
  if (entry['proposed-by'] === q.id && keys.every((k) => entry[k] === fields[k])) return { ...view, status: 'used', used: p.used ?? null };
  if (p.dismissed) return { ...view, status: 'dismissed' };
  if (p.used) return { ...view, status: 'changed', used: p.used };
  const stale = (reason, gone = false) => ({ ...view, status: 'stale', reason, gone });
  if (found.error) return stale(`${found.kind === 'note' || address.note ? 'the note' : 'what'} it is on is no longer in the plan`, true);
  try {
    normalizeAnswer(m, targets, { ...address, ...fields });
  } catch (e) {
    return stale(`the target changed since: ${e.message}`, true);
  }
  if (p['target-hash'] && p['target-hash'] !== targetHash(m, found)) return stale('the note has been reworded since');
  if (p['recorded-hash'] !== recordedHash(entry, keys)) return stale('what is recorded there has changed since');
  return { ...view, status: 'open', replace: Object.keys(view.recorded).length > 0 };
}

// The reviewer's click on a proposal. action: use (record it), dismiss, or
// restore (undo a dismiss). `fp` must be the fingerprint the page showed.
// Returns { answers, questions, entry? } to write, or throws a FileError
// (with .conflict when the proposal is out of date or has changed).
export function actOnProposal(m, targets, answers, questions, { question, action, fp }, now = new Date()) {
  const i = questions.findIndex((q) => isObject(q) && q.id === question);
  const q = i >= 0 ? questions[i] : null;
  const view = q ? proposalView(m, targets, answers, q) : null;
  if (!view) throw new FileError(`question ${question} has no proposed answer`);
  const conflict = (msg) => Object.assign(new FileError(msg), { conflict: true });
  if (fp !== view.fp) throw conflict('The proposed answer has changed since the page showed it. Read it again first');
  const p = { ...q.proposal };
  if (action === 'dismiss' || action === 'restore') {
    if (view.status === 'used') throw conflict('It has been recorded already');
    if (action === 'dismiss') p.dismissed = now.toISOString();
    else delete p.dismissed;
    const next = questions.slice();
    next[i] = { ...q, proposal: p };
    return { answers, questions: next };
  }
  if (view.status === 'used') return { answers, questions, entry: entryAt(answers, targetId(view.target)) };
  if (view.status === 'dismissed') throw conflict('It was dismissed. Show it again first');
  if (view.status !== 'open') throw conflict(`It is out of date: ${view.reason ?? 'it was recorded, then changed'}. Use Edit first`);
  const old = entryAt(answers, targetId(view.target));
  const entry = { ...stampReviewed(m, answers, carryOutcome(answers, normalizeAnswer(m, targets, { ...(old ?? view.target), ...view.fields }))), 'proposed-by': q.id };
  p.used = now.toISOString();
  const next = questions.slice();
  next[i] = { ...q, proposal: p };
  return { answers: setAnswer(answers, entry), questions: next, entry };
}
