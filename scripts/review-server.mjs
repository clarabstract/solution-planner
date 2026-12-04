#!/usr/bin/env node
// A small local review server for a folder under review: a solution folder,
// or whatever the feeding skill's adapter (review-adapter.mjs) reviews.
//
//   node review-server.mjs <solution folder> [--port n] [--allow-host <hostname>]... [--wake-command "<command line>"] [--wake-timeout <seconds>] [--session-id <id>] [--session-title <title>]
//   node review-server.mjs watch <solution folder>
//   node review-server.mjs reply <solution folder> <id> (--text "..." | --file <path>) [--propose-...]
//   node review-server.mjs outcome <solution folder> (--note <key> | --on <ref> | --at <address>) (--text "..." | --file <path>)
//   node review-server.mjs revising <solution folder> [--minutes n]
//   node review-server.mjs revised <solution folder>
//
// The first serves the review page, rendered fresh from the files on each
// request, tells the page when spec/ or the presentation changes (the page
// offers a reload; only the error page reloads by itself), and keeps the
// reviewer's answers and questions in review/answers.yaml and
// review/questions.yaml. On start it prints one line to stdout:
//   SERVING http://127.0.0.1:<port>/?token=<token>
// and then one line per question asked on the page:
//   QUESTION {"id":"q1",...}
// Everything else (check results, notices) goes to stderr. The second writes
// the planner's reply to a question, the third the planner's outcome on an
// answer; a running server pushes either to the page. The last two mark a
// revision in progress (review-revision.mjs), during which the server keeps
// showing the plan as it was before it.
// See references/review-answers-format.md.

import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, fstatSync, mkdirSync, readFileSync, watch } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import plannerAdapter from './review-adapter.mjs';
import { SourceError, listSources } from './diff-sources.mjs';
import { globBases, globsMatch, deepGlob } from './globs.mjs';
import { markdown, splitReplyMeta } from './markdown.mjs';
import { findTarget } from './review-address.mjs';
import { CommandLineError, PRESENCE_MS, WAKE_ENV, WAKE_TIMEOUT_MS, createWaker } from './review-wake.mjs';
import { WatchError, removeServerFile, resolveToken, watchServer, writeServerFile } from './review-watch.mjs';
import {
  ANSWERS, FileError, QUESTIONS, actOnProposal, addReply, carryOutcome, carryProposedBy, casesState, checkProposal, newQuestion, normalizeAnswer,
  proposalView, questionLine, readAnswers, readQuestions, setAnswer, setOutcome, stampReviewed, staleAnswers, staleQuestions, writeAnswers, writeQuestions,
} from './review-files.mjs';
import { buildOf, modulesHash, readClient } from './build-id.mjs';
import { DEFAULT_MINUTES, MARK, RevisionError, currentReader, endRevision, heldReader, revisionStatus, startRevision } from './review-revision.mjs';
import { esc } from './util.mjs';
import { stampLegacyTicks } from './stamp-ticks.mjs';

// A problem with how the server was started, said by its message alone.
export class StartError extends Error {}

export const MAX_BODY = 64 * 1024;
const DEBOUNCE_MS = 150;
const HEARTBEAT_MS = 15000; // the page counts a stream silent for 40s as dead
const TOKEN_HEADER = 'x-review-token';
const HOSTNAME = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;
const SCRIPTS_DIR = new URL('.', import.meta.url);
// where the page's own scripts go: filled in for each request, from the files as they are then
const CLIENT_MARK = '<!--review-client-->';

const SECURITY_HEADERS = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// ---- The server --------------------------------------------------------------

// Starts serving `dir`. `out` receives the stdout lines (SERVING, QUESTION),
// `log` everything else. Resolves once listening, with { url, port, token,
// close }.
// `allowHosts` are hostnames of a forwarding proxy you trust (one that
// terminates HTTPS and forwards to this port): a Host of that name, with or
// without a port, passes the host check, and an Origin of https://<name>
// passes the origin check. The token is still needed.
// `wakeCommand` is run for a question asked while no watcher is present (see
// review-wake.mjs), `wakeTimeoutMs` limits one run, `presenceMs` is how long
// a watcher's heartbeat counts. `serverFile` writes review/server.json so
// `watch` can find the server; the command line turns it on.
// `adapter` is the feeding skill's (see review-adapter.mjs).
export async function startServer(dir, { adapter = plannerAdapter, port = 0, allowHosts = [], out = (l) => process.stdout.write(`${l}\n`), log = (l) => process.stderr.write(`${l}\n`), watchFiles = true, wakeCommand = null, wakeEnv = {}, wakeTimeoutMs = WAKE_TIMEOUT_MS, token: givenToken, newToken = false, presenceMs = PRESENCE_MS, serverFile = false, revisionPollMs = 1000 } = {}) {
  dir = path.resolve(dir);
  for (const h of allowHosts) if (!HOSTNAME.test(h)) throw new StartError(`--allow-host takes a hostname, such as review.example.net, not "${h}"`);
  const extraHosts = allowHosts.map((h) => h.toLowerCase());
  const reviewDir = path.join(dir, 'review');
  const wrong = adapter.check ? adapter.check(dir) : null;
  if (wrong) throw new StartError(wrong);
  const readClientNow = () => readClient(SCRIPTS_DIR, adapter.clientFiles);
  // the code that is running, as it was at start-up: the viewer's and the adapter's
  const modules = modulesHash([SCRIPTS_DIR, new URL('.', adapter.url)], adapter.codeFiles ?? []);
  const clientTags = (errorMode, files) => clientTagsFor(errorMode, files, modules);
  let token;
  try {
    if (serverFile) mkdirSync(reviewDir, { recursive: true });
    // only a server started from the command line (serverFile) keeps its token between runs
    const r = resolveToken(reviewDir, { token: givenToken, newToken, persist: serverFile });
    token = r.token;
    if (serverFile) log(`Token: ${{ reused: 'reused from the last run (review/server-token)', given: 'given with --token', new: 'new' }[r.how]}`);
  } catch (e) {
    if (e instanceof WatchError) throw new StartError(e.message);
    throw e;
  }
  const tokenBuf = Buffer.from(token);

  // what the reviewer has said: the server's own copy, written on every change,
  // and read again when the file changes (the outcome command writes it too)
  let answers = readAnswers(reviewDir);
  let answersProblem = null;
  const loadAnswers = () => {
    try {
      answers = readAnswers(reviewDir);
      answersProblem = null;
    } catch (e) {
      answersProblem = e.message; // keep the last good copy and say so
    }
    return answers;
  };
  // questions live on disk, because the reply command writes them too
  let lastQuestions = readQuestions(reviewDir);
  let questionsProblem = null;
  const loadQuestions = () => {
    try {
      lastQuestions = readQuestions(reviewDir);
      questionsProblem = null;
    } catch (e) {
      questionsProblem = e.message; // keep the last good copy and say so
    }
    return lastQuestions;
  };

  // Who answers a question: a watcher, or else the wake command (review-wake.mjs)
  const watchStreams = new Set();
  let closedFlag = false;
  let waker;
  // where the server is, filled in once it listens: a wake that stays up can
  // ask whether a watcher is present, and notice the server has gone
  const liveWakeEnv = { REVIEW_ADAPTER: adapter.url, ...wakeEnv };
  try {
    waker = createWaker({
      dir, reviewDir, cli: adapter.cli, command: wakeCommand, env: liveWakeEnv, timeoutMs: wakeTimeoutMs, presenceMs, log,
      onChange: () => { if (!closedFlag) { loadQuestions(); pushState(); } },
      onUnanswered: (info) => sendWatch(info),
    });
  } catch (e) {
    if (e instanceof CommandLineError) throw new StartError(`--wake-command: ${e.message}`);
    throw e;
  }
  // A question as its QUESTION line has it; one whose target has gone keeps its address and text
  const infoOf = (q) => {
    try {
      const { targets } = plan();
      const found = findTarget(targets, { note: q.note, on: q.on, at: q.at });
      if (!found.error) return JSON.parse(questionLine(q, found).slice('QUESTION '.length));
    } catch {}
    return { id: q.id, ...(q.note ? { note: q.note } : q.on ? { on: q.on } : { at: q.at }), text: q.text };
  };
  const sendWatch = (info) => {
    const msg = `event: question\ndata: ${JSON.stringify(info)}\n\n`;
    for (const res of watchStreams) res.write(msg);
  };

  // A revision in progress (review-revision.mjs): while the mark holds, the
  // page, the state, the targets saves are checked against and the changes
  // view all come from the copy taken when it started. `finished` keeps the
  // held version's check results once a hold ends, to tell which are new.
  const modeKey = (st) => (st.status === 'holding' ? `held:${st.started}` : 'live');
  let revision = revisionStatus(dir);
  let heldLines = null;
  let finished = null;
  const checkRevision = () => {
    const st = revisionStatus(dir);
    const was = revision;
    if (st.status === was.status && modeKey(st) === modeKey(was) && st.reason === was.reason) return st;
    revision = st;
    if (st.status === 'holding') {
      finished = null;
      log(`Revision in progress: showing the plan as it was at ${st.started} until it ends`);
    } else if (was.status === 'holding') {
      finished = st.status === 'none' ? { lines: heldLines ?? [] } : null;
      log(st.status === 'none' ? 'The revision has ended: showing the files' : `The revision didn't finish cleanly (${st.reason}): showing the files as they are`);
    } else if (st.status === 'unfinished') log(`A revision didn't finish cleanly (${st.reason}): showing the files as they are`);
    if (modeKey(st) !== modeKey(was)) {
      cache = null;
      soon('revision', () => { report(); send('reload', {}); pushState(); });
    } else soon('revision', () => pushState());
    return st;
  };
  const readerNow = () => (checkRevision().status === 'holding' ? heldReader(dir) : undefined);

  // The plan, rendered once per change to the files.
  let cache = null;
  const current = () => {
    const st = checkRevision();
    const key = modeKey(st);
    if (!cache || cache.key !== key) {
      try {
        const { model, lines } = adapter.load(dir, st.status === 'holding' ? heldReader(dir) : undefined);
        const html = adapter.render(model, { bodyEnd: CLIENT_MARK });
        cache = { key, html, model, lines, targets: adapter.targets(model), version: createHash('sha256').update(html).digest('base64url').slice(0, 16) };
        if (st.status === 'holding') heldLines = lines;
      } catch (e) {
        cache = { key, error: adapter.isLoadError(e) ? e.message : String(e.stack ?? e) };
      }
    }
    return cache;
  };
  // What the page is told of the revision; see connection-state.js.
  const revisionView = (c) => {
    if (revision.status === 'holding') return { status: 'holding', started: revision.started };
    if (revision.status === 'unfinished') return { status: 'unfinished', reason: revision.reason };
    if (finished) {
      const had = new Set(finished.lines);
      return { status: 'finished', newChecks: c.lines.filter((l) => !had.has(l)) };
    }
    return null;
  };
  // A comparison for the "what changed" view; a bad source is an error
  // message, not a failure, so the page can say what was wrong.
  const comparisonFor = async (source) => {
    try {
      return { comparison: await adapter.compare(dir, source, readerNow()), error: null };
    } catch (e) {
      if (e instanceof SourceError || adapter.isLoadError(e)) return { comparison: null, error: e.message };
      throw e;
    }
  };
  const plan = () => {
    const c = current();
    if (c.error) throw new HttpError(503, `The plan can't be read: ${c.error}`);
    return c;
  };

  const report = () => {
    const c = current();
    if (c.error) return log(`Render error: ${c.error}`);
    for (const line of c.lines) log(line);
    for (const s of staleAnswers(c.targets, answers)) log(`answers.yaml: kept an entry that no longer fits the plan (${s.reason}): ${JSON.stringify(s.entry)}`);
    for (const s of staleQuestions(c.targets, lastQuestions)) log(`questions.yaml: question ${s.id} points at something that no longer exists (${s.reason})`);
    for (const a of answers) {
      const why = casesState(c.targets, a);
      if (why) log(`answers.yaml: the cases of ${a.on} are marked reviewed, but ${why === 'changed' ? 'they changed since' : 'what was reviewed was not recorded'}; they count as unreviewed`);
    }
  };

  // A question as the page has it
  const questionState = (model, targets, q) => {
    const richText = adapter.richText(model);
    if (!q || typeof q !== 'object') return q;
    // a failed wake's details stay in the file, for the next agent; the page learns only that it failed
    const { wake, proposal, ...rest } = q;
    const out = { ...rest, answering: waker.answering(q), wakeFailed: q.status !== 'answered' && Boolean(wake?.failed) };
    // the page shows a proposal only as the server judges it now, never as stored
    if (proposal) out.proposalView = proposalView(targets, answers, q);
    if (typeof q.reply !== 'string') return out;
    const { head, body, foot } = splitReplyMeta(q.reply);
    return { ...out, replyHtml: markdown(body, richText), replyHead: head, replyFoot: foot };
  };

  function state() {
    const c = plan();
    const { model, targets, version } = c;
    const questions = lastQuestions;
    const richText = adapter.richText(model);
    return {
      solution: adapter.title(model),
      revision: revisionView(c),
      // changes whenever the page would; a page that reconnects compares it with its own
      version,
      // the code: a page served by other code is out of date, whatever the plan says
      build: buildOf(modules, readClientNow()),
      notes: targets.notes.map(({ note, kind, level, on, name, dom }) => ({ note, kind, level, on, name, dom })),
      items: targets.items.map(({ on, type, dom }) => ({ on, type, dom })),
      walkthrough: targets.walkthrough.map(({ accepts, what, info, ...w }) => w),
      answers: answers.map((a) => {
        if (!a || typeof a !== 'object') return a;
        const out = typeof a.outcome === 'string' ? { ...a, outcomeHtml: markdown(a.outcome, richText) } : { ...a };
        const changed = casesState(targets, a);
        if (changed) out.casesChanged = changed; // a tick for the cases as they read before: it doesn't count
        return out;
      }),
      questions: questions.map((q) => questionState(model, targets, q)),
      stale: { answers: staleAnswers(targets, answers), questions: staleQuestions(targets, questions) },
      problems: [answersProblem, questionsProblem].filter(Boolean),
    };
  }

  // ---- Server-sent events ----
  const streams = new Set();
  const send = (event, data) => {
    const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of streams) res.write(msg);
  };
  const pushState = () => {
    try {
      send('state', state());
    } catch {
      send('reload', {}); // the plan can't be read: the page reloads into the error page
    }
  };
  const heartbeat = setInterval(() => { for (const res of [...streams, ...watchStreams]) res.write(': keep-alive\n\n'); }, HEARTBEAT_MS);
  heartbeat.unref();
  // notices a watcher whose heartbeats stopped
  const presenceCheck = setInterval(() => waker.check(), Math.min(5000, Math.max(50, Math.floor(presenceMs / 4))));
  presenceCheck.unref();
  // the mark can come, go or expire without a file event the watcher sees
  const revisionCheck = setInterval(checkRevision, revisionPollMs);
  revisionCheck.unref();

  // ---- Watching the files ----
  const watchers = [];
  const timers = {};
  const soon = (what, fn) => {
    clearTimeout(timers[what]);
    timers[what] = setTimeout(fn, DEBOUNCE_MS);
  };
  const planChanged = () => soon('plan', () => {
    if (checkRevision().status === 'holding') return; // the page shows the copy; the files are mid-edit
    cache = null;
    report();
    send('reload', {});
  });
  const questionsChanged = () => soon('questions', () => {
    loadQuestions();
    pushState();
  });
  const answersChanged = () => soon('answers', () => {
    loadAnswers();
    pushState();
  });
  if (watchFiles) {
    const w = (target, opts, fn) => {
      try {
        const watcher = watch(target, opts, fn);
        watcher.on('error', (e) => log(`Watching ${target} stopped: ${e.message}`));
        watchers.push(watcher);
      } catch (e) {
        log(`Cannot watch ${target}: ${e.message}`);
      }
    };
    // the files the page is made of (the adapter's files.watch), under each
    // folder they are in; the review folder is watched below, for these and its own
    const globs = adapter.files.watch;
    const isPlan = (rel) => !/\.tmp-\d+$/.test(rel) && globsMatch(globs, rel);
    const relOf = (base, f) => (base ? `${base}/` : '') + String(f).replace(/\\/g, '/');
    for (const base of globBases(globs)) {
      if (path.join(dir, base) === reviewDir) continue;
      const deep = globs.some((g) => globBases([g])[0] === base && deepGlob(g));
      w(path.join(dir, base), { recursive: deep }, (ev, f) => {
        if (!f || isPlan(relOf(base, f))) planChanged();
      });
    }
    const reviewBase = path.relative(dir, reviewDir).replace(/\\/g, '/');
    if (existsSync(reviewDir)) {
      w(reviewDir, {}, (ev, f) => {
        if (!f) return planChanged(), questionsChanged(), answersChanged();
        if (isPlan(relOf(reviewBase, f))) planChanged();
        else if (f === QUESTIONS) questionsChanged();
        else if (f === ANSWERS) answersChanged();
        else if (f === MARK) checkRevision();
      });
    }
  }

  // ---- Requests ----
  let origins = [];
  let hosts = [];

  const hostAllowed = (host) => {
    if (typeof host !== 'string') return false;
    if (hosts.includes(host)) return true;
    const m = /^([^:]+)(?::(\d{1,5}))?$/.exec(host);
    return Boolean(m && extraHosts.includes(m[1].toLowerCase()));
  };

  const checkToken = (given) => {
    const b = Buffer.from(String(given ?? ''));
    return b.length === tokenBuf.length && timingSafeEqual(b, tokenBuf);
  };

  const readBody = (req) =>
    new Promise((resolve, reject) => {
      const declared = Number(req.headers['content-length']);
      if (Number.isFinite(declared) && declared > MAX_BODY) return reject(new HttpError(413, `The body is over ${MAX_BODY} bytes`));
      const chunks = [];
      let size = 0;
      const onData = (c) => {
        size += c.length;
        if (size > MAX_BODY) {
          req.off('data', onData);
          req.pause();
          reject(new HttpError(413, `The body is over ${MAX_BODY} bytes`));
          return;
        }
        chunks.push(c);
      };
      req.on('data', onData);
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });

  const writeCheck = (req) => {
    const type = String(req.headers['content-type'] ?? '');
    if (!/^application\/json\s*(;.*)?$/i.test(type)) throw new HttpError(415, 'A write must be sent as application/json');
    const origin = req.headers.origin;
    if (origin !== undefined && !origins.includes(origin)) throw new HttpError(403, 'Cross-origin writes are refused');
  };

  const json = (res, status, body) => {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body));
  };
  const html = (res, status, body) => {
    res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'text/html; charset=utf-8' });
    res.end(body);
  };

  async function handle(req, res) {
    // 1. Only this machine, by this server's own name: refuses DNS rebinding
    if (!hostAllowed(req.headers.host)) throw new HttpError(421, 'Unknown host');
    const raw = req.url ?? '';
    const q = raw.indexOf('?');
    const pathname = q < 0 ? raw : raw.slice(0, q);
    const query = new URLSearchParams(q < 0 ? '' : raw.slice(q + 1));
    // 2. The token on every request: in the URL only for the page itself
    const given = pathname === '/' && req.method === 'GET' && query.has('token') ? query.get('token') : req.headers[TOKEN_HEADER];
    if (!checkToken(given)) throw new HttpError(403, 'Missing or wrong token');
    // 3. A fixed set of routes; nothing is looked up from the path
    const route = `${req.method} ${pathname}`;
    switch (route) {
      case 'GET /': {
        const c = current();
        if (c.error) return html(res, 500, errorPage(c.error));
        // ?changes=<source>: the same page with the comparison baked in
        const source = query.get('changes');
        const files = readClientNow();
        if (!source) return html(res, 200, c.html.replace(CLIENT_MARK, () => adapter.changesTags({ mode: 'server', files }) + clientTags(false, files)));
        const { comparison, error } = await comparisonFor(source);
        return html(res, 200, adapter.render(c.model, { bodyEnd: adapter.changesTags({ mode: 'server', source, comparison, error, files }) + clientTags(false, files) }));
      }
      case 'GET /api/changes/sources':
        return json(res, 200, await listSources(dir, adapter.files, readerNow()));
      case 'GET /api/changes': {
        const { comparison, error } = await comparisonFor(query.get('source') ?? '');
        if (error) throw new HttpError(400, error);
        return json(res, 200, comparison);
      }
      case 'GET /api/state':
        return json(res, 200, state());
      case 'GET /api/events': {
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
        res.write(': connected\n\n');
        streams.add(res);
        req.on('close', () => streams.delete(res));
        return;
      }
      // `review-server.mjs watch`: the open questions now, then each new one
      case 'GET /api/watch': {
        res.writeHead(200, { ...SECURITY_HEADERS, 'Content-Type': 'text/event-stream; charset=utf-8', Connection: 'keep-alive' });
        res.write(': connected\n\n');
        watchStreams.add(res);
        req.on('close', () => {
          watchStreams.delete(res);
          if (!watchStreams.size) waker.gone();
        });
        waker.heartbeat(); // questions still queued for a wake are now the watcher's
        const waking = waker.runningId();
        for (const q of loadQuestions()) if (q && typeof q === 'object' && q.status !== 'answered' && q.id !== waking) res.write(`event: question\ndata: ${JSON.stringify(infoOf(q))}\n\n`);
        return;
      }
      // whether a watcher is present now, for a wake that stays up between questions
      case 'GET /api/watch/presence':
        return json(res, 200, { present: waker.present() });
      case 'POST /api/watch/heartbeat':
        writeCheck(req);
        await readBody(req);
        waker.heartbeat();
        return json(res, 200, { ok: true });
      case 'POST /api/answer':
      case 'POST /api/question': {
        writeCheck(req);
        const body = await readBody(req);
        let data;
        try {
          data = JSON.parse(body);
        } catch {
          throw new HttpError(400, 'The body is not JSON');
        }
        const { targets, version } = plan();
        try {
          if (route === 'POST /api/answer') {
            // the outcome command may have written since; a file that can't be read isn't overwritten
            loadAnswers();
            if (answersProblem) throw new HttpError(409, `Not saved: ${answersProblem}`);
            // A tick says which version of the page it was made on: a tick
            // records the cases as the server has them, so they must be what
            // the reviewer read.
            let fresh = false;
            if (data && typeof data === 'object' && !Array.isArray(data) && 'seen' in data) {
              const { seen, ...rest } = data;
              if (rest.cases === 'reviewed') {
                if (seen !== version) throw new HttpError(409, 'Not saved: the plan has changed since this page was drawn. Reload to read the cases as they are now.');
                fresh = true;
              }
              data = rest;
            }
            const entry = stampReviewed(targets, answers, carryProposedBy(answers, carryOutcome(answers, normalizeAnswer(targets, data))), { fresh });
            const next = setAnswer(answers, entry);
            writeAnswers(reviewDir, next);
            answers = next;
            pushState();
            return json(res, 200, { ok: true, entry });
          }
          const questions = readQuestions(reviewDir); // the reply command may have written since
          const { question, target } = newQuestion(targets, data, questions);
          writeQuestions(reviewDir, [...questions, question]);
          lastQuestions = [...questions, question];
          const line = questionLine(question, target);
          out(line);
          const info = JSON.parse(line.slice('QUESTION '.length));
          sendWatch(info);
          waker.asked(info); // wakes the planner if nobody is watching
          pushState();
          return json(res, 200, { ok: true, question });
        } catch (e) {
          if (e instanceof FileError) throw new HttpError(400, e.message);
          throw e;
        }
      }
      // The reviewer's click on a proposed answer: { question, action: use | dismiss | restore, fp }.
      // What is recorded is the proposal as stored, never text from the request.
      case 'POST /api/proposal': {
        writeCheck(req);
        let data;
        try {
          data = JSON.parse(await readBody(req));
        } catch (e) {
          if (e instanceof HttpError) throw e;
          throw new HttpError(400, 'The body is not JSON');
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, 'The body must be a mapping');
        for (const k of Object.keys(data)) if (!['question', 'action', 'fp'].includes(k)) throw new HttpError(400, `A proposal action has no field ${k}`);
        if (typeof data.question !== 'string' || !/^q\d{1,9}$/.test(data.question)) throw new HttpError(400, 'question must be a question id, such as q3');
        if (!['use', 'dismiss', 'restore'].includes(data.action)) throw new HttpError(400, 'action must be use, dismiss or restore');
        if (typeof data.fp !== 'string') throw new HttpError(400, 'fp must be the fingerprint the page was given');
        const { model, targets } = plan();
        loadAnswers();
        if (answersProblem) throw new HttpError(409, `Not saved: ${answersProblem}`);
        let questions;
        try {
          questions = readQuestions(reviewDir);
        } catch (e) {
          throw new HttpError(409, `Not saved: ${e.message}`);
        }
        let r;
        try {
          r = actOnProposal(targets, answers, questions, data);
        } catch (e) {
          if (e instanceof FileError) throw new HttpError(e.conflict ? 409 : 400, e.message);
          throw e;
        }
        // the decision first: the proposal's own record of its use only says so on the page
        if (r.answers !== answers) {
          writeAnswers(reviewDir, r.answers);
          answers = r.answers;
        }
        if (r.questions !== questions) writeQuestions(reviewDir, r.questions);
        lastQuestions = r.questions;
        pushState();
        const q = r.questions.find((x) => x && x.id === data.question);
        return json(res, 200, { ok: true, ...(r.entry ? { entry: r.entry } : {}), question: questionState(model, targets, q) });
      }
      default:
        if (['/', '/api/state', '/api/events', '/api/answer', '/api/question', '/api/proposal','/api/changes', '/api/changes/sources', '/api/watch', '/api/watch/heartbeat', '/api/watch/presence'].includes(pathname)) throw new HttpError(405, 'Method not allowed');
        throw new HttpError(404, 'Not found');
    }
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) log(`Request failed: ${e.stack ?? e}`);
      if (res.headersSent) return res.end();
      res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': 'application/json; charset=utf-8', ...(status === 413 ? { Connection: 'close' } : {}) });
      res.end(JSON.stringify({ error: status === 500 ? 'Internal error' : e.message }));
      // An oversize body is discarded, not kept, so the client can read the
      // answer; past 1 MB the connection is dropped instead.
      if (status === 413) {
        let drained = 0;
        req.on('data', (c) => {
          drained += c.length;
          if (drained > 1024 * 1024) req.destroy();
        });
        req.resume();
      }
    });
  });
  server.headersTimeout = 10000;
  server.requestTimeout = 30000;

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  const actual = server.address().port;
  hosts = [`127.0.0.1:${actual}`, `localhost:${actual}`];
  origins = [...hosts.map((h) => `http://${h}`), ...extraHosts.map((h) => `https://${h}`)];
  const url = `http://127.0.0.1:${actual}/?token=${token}`;
  Object.assign(liveWakeEnv, { REVIEW_SERVER_URL: `http://127.0.0.1:${actual}`, REVIEW_SERVER_TOKEN: token, REVIEW_SERVER_PID: String(process.pid) });
  report();
  if (revision.status === 'holding') log(`Revision in progress: showing the plan as it was at ${revision.started} until it ends`);
  else if (revision.status === 'unfinished') log(`A revision didn't finish cleanly (${revision.reason}): showing the files as they are`);
  if (extraHosts.length) log(`Also answering to ${extraHosts.join(', ')} (from a forwarding proxy; the token is still needed)`);
  if (waker.enabled) log(`Questions asked while nobody watches go to: ${wakeCommand}`);
  if (serverFile) {
    try {
      mkdirSync(reviewDir, { recursive: true });
      writeServerFile(reviewDir, { port: actual, token, pid: process.pid, url, started: new Date().toISOString() });
    } catch (e) {
      log(`Cannot write review/server.json, so watch can't find this server: ${e.message}`);
    }
  }
  out(`SERVING ${url}`);

  let closed = false;
  const close = () =>
    new Promise((resolve) => {
      if (closed) return resolve();
      closed = true;
      closedFlag = true;
      waker.close();
      if (serverFile) removeServerFile(reviewDir, token);
      clearInterval(presenceCheck);
      clearInterval(revisionCheck);
      for (const res of watchStreams) res.end();
      watchStreams.clear();
      clearInterval(heartbeat);
      for (const t of Object.values(timers)) clearTimeout(t);
      for (const w of watchers) w.close();
      for (const res of streams) res.end();
      streams.clear();
      server.close(() => resolve());
      server.closeAllConnections();
    });
  return { url, port: actual, token, close, reviewDir };
}

// The client script goes into the served page only, never the static export.
function clientTagsFor(errorMode, files = readClient(SCRIPTS_DIR), modules = '') {
  const script = (name) => `<script>${files[name]}</script>\n`;
  const cfg = errorMode ? { error: true } : { error: false, build: buildOf(modules, files) };
  // the progress widget and the ask/comment actions are for the served page; the error page has nothing to count
  return `\n<script>window.REVIEW_SERVER = ${JSON.stringify(cfg)};</script>\n${script('connection-state.js')}${script('thread-view.js')}${script('review-client.js')}${errorMode ? '' : script('progress-widget.js') + script('item-actions.js')}`;
}

function errorPage(message) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review: render error</title>
<style>:root{color-scheme:light dark;--bg:#faf9fc;--fg:#1e1c24;--rule:#d9d5e0}@media (prefers-color-scheme:dark){:root{--bg:#16141a;--fg:#e6e3ec;--rule:#3b3646}}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}main{max-width:60rem;margin:2rem auto;padding:0 1rem}pre{white-space:pre-wrap;border:1px solid var(--rule);padding:1rem}</style>
</head><body><main><h1>The page can't be rendered</h1><p>Fix the file and save it; this page reloads by itself.</p><pre>${esc(message)}</pre></main>${clientTagsFor(true)}</body></html>`;
}

// ---- The reply command -------------------------------------------------------

// `proposal` ({ note?, verdict?, answer?, comment? }) is checked against the
// plan and the answers as they are now. An invalid one is refused with a
// FileError and nothing is written, unless `dropInvalid`: then the reply is
// written without it, and the question says why it was left out.
// Returns { question, dropped }.
export function reply(dir, id, text, { adapter = plannerAdapter, proposal = null, dropInvalid = false } = {}) {
  dir = path.resolve(dir);
  const reviewDir = path.join(dir, 'review');
  const questions = readQuestions(reviewDir);
  let stored = null;
  let dropped = null;
  const q = questions.find((x) => x && typeof x === 'object' && x.id === id);
  if (proposal && q) {
    try {
      let targets;
      try {
        targets = adapter.targets(adapter.load(dir, currentReader(dir)).model); // while a revision holds, what the reviewer sees
      } catch (e) {
        throw new FileError(`the proposal can't be checked, because the plan can't be read: ${String(e.message).split('\n')[0]}`);
      }
      stored = checkProposal(targets, q, proposal, readAnswers(reviewDir));
    } catch (e) {
      if (!(e instanceof FileError) || !dropInvalid) throw e;
      dropped = e.message;
    }
  }
  const next = addReply(questions, id, text, new Date(), { proposal: stored, dropped });
  writeQuestions(reviewDir, next);
  return { question: next.find((x) => x.id === id), dropped };
}

const PROPOSE_FLAGS = { 'propose-on-note': 'note', 'propose-verdict': 'verdict', 'propose-answer': 'answer', 'propose-comment': 'comment' };
function proposalFrom(flags) {
  const given = Object.keys(PROPOSE_FLAGS).filter((f) => flags[f] !== undefined);
  return given.length ? Object.fromEntries(given.map((f) => [PROPOSE_FLAGS[f], flags[f]])) : null;
}

// ---- The outcome command -----------------------------------------------------

// Writes the planner's outcome on the answer at `address` ({ note } | { on } |
// { at }). An address already in answers.yaml is used as it stands, so an
// entry whose item has since gone from the plan can still get its outcome;
// any other is resolved against the plan. Returns the entry written.
export function outcome(dir, address, text, { adapter = plannerAdapter } = {}) {
  dir = path.resolve(dir);
  const reviewDir = path.join(dir, 'review');
  const entries = readAnswers(reviewDir);
  let targets = null;
  try {
    targets = adapter.targets(adapter.load(dir, currentReader(dir)).model); // while a revision holds, what the reviewer sees
  } catch {} // the plan can't be read: only an address in the file works
  const { entries: next, entry } = setOutcome(entries, address, text, { targets });
  writeAnswers(reviewDir, next);
  return entry;
}

// ---- The revising and revised commands ---------------------------------------

// Starts or renews the mark. A fresh start needs a plan that reads, since its
// copy is what the page shows until the revision ends. Returns the exit code.
export function markRevising(dir, minutesFlag, { adapter = plannerAdapter, err = (l) => console.error(l) } = {}) {
  const minutes = minutesFlag === undefined ? DEFAULT_MINUTES : Number(minutesFlag);
  if (revisionStatus(path.resolve(dir)).status !== 'holding') {
    try {
      adapter.render(adapter.load(path.resolve(dir)).model);
    } catch (e) {
      if (!adapter.isLoadError(e)) throw e;
      err(`Not marked: the plan can't be read now, so there is no complete version to show while you revise it. ${String(e.message).split('\n')[0]}`);
      return 1;
    }
  }
  const { how, status } = startRevision(dir, adapter, { minutes });
  const until = `until \`revised\`, or for ${minutes} minutes if nothing renews it (run revising again to renew)`;
  if (how === 'renewed') err(`Renewed the mark: the page shows the plan as it was at ${status.started}, ${until}.`);
  else err(`${how === 'restarted' ? 'The earlier mark had stopped holding, so this is a new copy. ' : ''}Marked: the review page shows the plan as it is now, ${until}.`);
  return 0;
}

// Ends the mark, then says how the files render now. Returns the exit code:
// 1 when the plan can't be read (the page then says so).
export function markRevised(dir, { adapter = plannerAdapter, err = (l) => console.error(l) } = {}) {
  const was = endRevision(dir);
  if (was.status === 'none') err('There was no revision mark.');
  else err(was.status === 'unfinished' ? `Ended the mark, which had stopped holding (${was.reason}).` : 'Ended the mark: the review page now offers the revised plan.');
  try {
    const { model, lines } = adapter.load(path.resolve(dir));
    adapter.render(model);
    for (const l of lines) err(l);
    return 0;
  } catch (e) {
    if (!adapter.isLoadError(e)) throw e;
    err(`The revised plan can't be read, and the page says so: ${String(e.message).split('\n')[0]}`);
    return 1;
  }
}

// ---- Command line ------------------------------------------------------------

// What a wake command is told about the session that started the server:
// REVIEW_SESSION_ID and REVIEW_SESSION_TITLE when given, and the folder the
// server was started in, REVIEW_ORIGIN_CWD.
function wakeEnvFrom(flags) {
  return {
    REVIEW_ORIGIN_CWD: process.cwd(),
    ...(flags['session-id'] ? { REVIEW_SESSION_ID: flags['session-id'] } : {}),
    ...(flags['session-title'] ? { REVIEW_SESSION_TITLE: flags['session-title'] } : {}),
  };
}

function usage() {
  return [
    'Usage:',
    '  node review-server.mjs <solution folder> [--port n] [--allow-host <hostname>]... [--wake-command "<command line>"] [--wake-timeout <seconds>] [--session-id <id>] [--session-title <title>] [--token <value> | --new-token]',
    '  node review-server.mjs watch <solution folder>',
    '  node review-server.mjs reply <solution folder> <id> (--text "..." | --file <path>) [--propose-verdict accept|overrule] [--propose-answer "..."] [--propose-comment "..."] [--propose-on-note <key>] [--drop-invalid-proposal]',
    '  node review-server.mjs outcome <solution folder> (--note <key> | --on <reference> | --at <address>) (--text "..." | --file <path>)',
    '  node review-server.mjs revising <solution folder> [--minutes n]',
    '  node review-server.mjs revised <solution folder>',
  ].join('\n');
}

function parseArgs(argv) {
  const args = argv.slice(2);
  const flags = { 'allow-host': [] };
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--allow-host') {
      if (i + 1 >= args.length) throw new Error(`${a} needs a value`);
      flags['allow-host'].push(args[++i]);
    } else if (['--port', '--text', '--file', '--note', '--on', '--at', '--wake-command', '--wake-timeout', '--session-id', '--session-title', '--token', '--minutes', '--as-of', ...Object.keys(PROPOSE_FLAGS).map((f) => `--${f}`)].includes(a)) {
      if (i + 1 >= args.length) throw new Error(`${a} needs a value`);
      flags[a.slice(2)] = args[++i];
    } else if (a === '--new-token' || a === '--drop-invalid-proposal' || a === '--dry-run') flags[a.slice(2)] = true;
    else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else rest.push(a);
  }
  return { flags, rest };
}

// Stops on Ctrl+C, on SIGTERM, and when stdin closes if stdin is a pipe (the
// parent that started the server has gone). A terminal or the null device
// as stdin doesn't count, or the server would stop at once.
function stopOn(close) {
  let stopping = false;
  const stop = (why) => {
    if (stopping) return;
    stopping = true;
    process.stderr.write(`Stopping (${why}).\n`);
    close().then(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGHUP', () => stop('SIGHUP'));
  let piped = false;
  try {
    const st = fstatSync(0);
    // on Windows isFIFO() is false for a pipe, though its mode says FIFO
    piped = st.isFIFO() || st.isSocket() || (st.mode & 0o170000) === 0o010000;
  } catch {}
  if (piped) {
    process.stdin.on('end', () => stop('stdin closed'));
    process.stdin.on('close', () => stop('stdin closed'));
    process.stdin.on('error', () => stop('stdin closed'));
    process.stdin.resume();
  }
}

async function main(argv) {
  let parsed;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    console.error(`${e.message}\n${usage()}`);
    return 2;
  }
  const { flags, rest } = parsed;
  if (rest[0] === 'reply') {
    const [, dir, id] = rest;
    if (!dir || !id || (flags.text === undefined) === (flags.file === undefined)) {
      console.error(usage());
      return 2;
    }
    try {
      const text = flags.file !== undefined ? readFileSync(flags.file, 'utf8') : flags.text;
      const proposal = proposalFrom(flags);
      const { question: q, dropped } = reply(dir, id, text, { proposal, dropInvalid: flags['drop-invalid-proposal'] === true });
      if (dropped) console.error(`Replied to ${q.id}, without the proposed answer: ${dropped}.`);
      else if (q.proposal) console.error(`Replied to ${q.id}, with a proposed answer on ${q.proposal.note != null ? `note ${q.proposal.note}` : q.proposal.on ?? q.proposal.at}.`);
      else console.error(`Replied to ${q.id}.`);
      return 0;
    } catch (e) {
      console.error(e instanceof FileError ? e.message : `Failed: ${e.message}`);
      return 1;
    }
  }
  if (rest[0] === 'outcome') {
    const [, dir] = rest;
    const named = ['note', 'on', 'at'].filter((k) => flags[k] !== undefined);
    if (!dir || rest.length > 2 || named.length !== 1 || (flags.text === undefined) === (flags.file === undefined)) {
      console.error(usage());
      return 2;
    }
    try {
      const text = flags.file !== undefined ? readFileSync(flags.file, 'utf8') : flags.text;
      const e = outcome(dir, { [named[0]]: flags[named[0]] }, text);
      console.error(`Wrote the outcome on ${e.note != null ? `note ${e.note}` : e.on ?? e.at}.`);
      return 0;
    } catch (e) {
      console.error(e instanceof FileError ? e.message : `Failed: ${e.message}`);
      return 1;
    }
  }
  if (rest[0] === 'revising' || rest[0] === 'revised') {
    const [cmd, dir] = rest;
    if (!dir || rest.length > 2 || (cmd === 'revised' && flags.minutes !== undefined)) {
      console.error(usage());
      return 2;
    }
    try {
      return cmd === 'revising' ? markRevising(dir, flags.minutes) : markRevised(dir);
    } catch (e) {
      console.error(e instanceof RevisionError ? e.message : `Failed: ${e.message}`);
      return 1;
    }
  }
  if (rest[0] === 'stamp-ticks') {
    const [, dir] = rest;
    if (!dir || rest.length > 2 || typeof flags['as-of'] !== 'string') {
      console.error(usage());
      return 2;
    }
    try {
      const refs = flags['as-of'].split(',').map((r) => r.trim()).filter(Boolean);
      const { stamped, left } = await stampLegacyTicks(dir, refs, { write: flags['dry-run'] !== true });
      for (const { on, ref } of stamped) console.error(`${flags['dry-run'] ? 'Would stamp' : 'Stamped'} ${on} as reviewed at ${ref}.`);
      for (const on of left) console.error(`Left ${on} unstamped: it exists at none of those commits.`);
      if (!stamped.length && !left.length) console.error('No tick without a record of what was reviewed.');
      return 0;
    } catch (e) {
      console.error(e instanceof FileError || e instanceof SourceError ? e.message : `Failed: ${e.message}`);
      return 1;
    }
  }
  if (rest[0] === 'watch') {
    const [, dir] = rest;
    if (!dir || rest.length > 2) {
      console.error(usage());
      return 2;
    }
    try {
      await watchServer(dir);
      return 0;
    } catch (e) {
      console.error(e instanceof WatchError ? e.message : `Failed: ${e.message}`);
      return 1;
    }
  }
  const [dir] = rest;
  if (!dir || rest.length > 1) {
    console.error(usage());
    return 2;
  }
  const port = flags.port === undefined ? 0 : Number(flags.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    console.error('--port must be a number from 0 to 65535');
    return 2;
  }
  const wakeCommand = flags['wake-command'] ?? (process.env[WAKE_ENV] || null);
  const wakeTimeout = flags['wake-timeout'] === undefined ? WAKE_TIMEOUT_MS / 1000 : Number(flags['wake-timeout']);
  if (!(wakeTimeout > 0)) {
    console.error('--wake-timeout must be a number of seconds above 0');
    return 2;
  }
  try {
    const s = await startServer(dir, { port, allowHosts: flags['allow-host'], wakeCommand, wakeEnv: wakeEnvFrom(flags), wakeTimeoutMs: wakeTimeout * 1000, token: flags.token, newToken: flags['new-token'] === true, serverFile: true });
    stopOn(s.close);
    return null; // keeps running
  } catch (e) {
    console.error(e instanceof StartError || e instanceof FileError ? e.message : `Failed: ${e.stack ?? e}`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv).then((code) => {
    if (code !== null) process.exitCode = code;
  });
}
