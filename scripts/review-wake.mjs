// Getting a question answered when nobody is watching the review server.
//
// The server counts a watcher (`review-server.mjs watch`) as present while
// its heartbeats keep coming. A question asked with no watcher present goes
// to the wake command, if the server was given one: a child process, run
// once per question, one at a time, in the order asked, that is expected to
// write the reply with the reply command. See
// references/review-answers-format.md.

import { spawn, spawnSync } from 'node:child_process';
import { readQuestions, writeQuestions } from './review-files.mjs';
import { isObject } from './util.mjs';

export const PRESENCE_MS = 60 * 1000;
export const WAKE_TIMEOUT_MS = 5 * 60 * 1000;
const STDERR_LINES = 20;
const STDERR_CHARS = 2000;

export class CommandLineError extends Error {}

// Splits a command line into argv, without a shell. Whitespace separates
// arguments; "double" and 'single' quotes group, and can sit inside an
// argument (a"b c"d is one). Inside double quotes \" is a quote; every other
// backslash is kept as it is, so Windows paths need no doubling.
export function splitCommandLine(line) {
  if (typeof line !== 'string') throw new CommandLineError('the command line must be text');
  const args = [];
  let cur = '';
  let started = false;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote === "'") {
      if (c === "'") quote = null;
      else cur += c;
    } else if (quote === '"') {
      if (c === '\\' && line[i + 1] === '"') cur += line[++i];
      else if (c === '"') quote = null;
      else cur += c;
    } else if (/\s/.test(c)) {
      if (started) args.push(cur);
      cur = '';
      started = false;
    } else if (c === '"' || c === "'") {
      quote = c;
      started = true;
    } else {
      cur += c;
      started = true;
    }
  }
  if (quote) throw new CommandLineError(`the command line has an unclosed ${quote}`);
  if (started) args.push(cur);
  if (!args.length) throw new CommandLineError('the command line is empty');
  return args;
}

// One argument for a command line a person or an agent will paste: forward
// slashes, and quotes only when it needs them.
const arg = (s) => {
  const t = String(s).replace(/\\/g, '/');
  return /^[\w@%+=:,./-]+$/.test(t) ? t : `"${t.replace(/"/g, '\\"')}"`;
};

// The reply command for one question, without its --text or --file. `cli`
// is the script the server's commands are run with (the adapter's cli).
export const replyCommandFor = (cli, dir, id) => `node ${arg(cli)} reply ${arg(dir)} ${arg(id)}`;

// The last lines of what a run wrote to stderr, for the next agent.
function tail(text) {
  const lines = text.replace(/\r\n?/g, '\n').trimEnd().split('\n').slice(-STDERR_LINES).join('\n');
  return lines.length > STDERR_CHARS ? lines.slice(-STDERR_CHARS) : lines;
}

// Kills a child process (or a pid) and everything it started.
export function killTree(child) {
  const pid = typeof child === 'number' ? child : child.pid;
  if (typeof child !== 'number' && (child.exitCode !== null || child.signalCode !== null)) return;
  if (!pid) return;
  try {
    if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    else process.kill(-pid, 'SIGKILL');
  } catch {
    try { process.kill(pid, 'SIGKILL'); } catch {}
  }
}

// Tracks watcher presence and runs the wake command.
//   dir, reviewDir      the folder under review and its review/
//   cli                 the script the server's commands run with (the reply command)
//   command             the wake command line, or null for none
//   env                 more environment variables for every run
//   timeoutMs           how long one run may take
//   presenceMs          how long a heartbeat counts for
//   log(line)           notices, for the server's stderr
//   onChange()          presence or a question's answering state changed
//   onUnanswered(info)  a run ended without a reply while a watcher is present
// asked(info) takes the QUESTION line's object for a question just asked.
export function createWaker({ dir, reviewDir, cli, command = null, env = {}, timeoutMs = WAKE_TIMEOUT_MS, presenceMs = PRESENCE_MS, log = () => {}, onChange = () => {}, onUnanswered = () => {}, now = Date.now }) {
  const argv = command ? splitCommandLine(command) : null;
  let lastBeat = -Infinity;
  let wasPresent = false;
  let closed = false;
  const infos = new Map(); // id -> QUESTION info, for questions asked in this run of the server
  const attempted = new Set();
  let queue = [];
  let running = null; // { id, child }

  const present = () => now() - lastBeat < presenceMs;

  const isOpen = (id) => {
    try {
      const q = readQuestions(reviewDir).find((x) => isObject(x) && x.id === id);
      return Boolean(q && q.status !== 'answered');
    } catch {
      return false; // a file that can't be read: leave it alone
    }
  };

  // A watcher's heartbeat. Questions still queued are left to the watcher;
  // a run already going is let finish.
  function heartbeat() {
    lastBeat = now();
    const dropped = queue.length > 0;
    queue = [];
    if (!wasPresent || dropped) {
      wasPresent = true;
      onChange();
    }
  }

  // The last watcher went away (its stream closed): presence ends now.
  function gone() {
    lastBeat = -Infinity;
    check();
  }

  // Called now and then: notices presence ending, and then wakes for the
  // questions asked in this run that nobody has tried to answer yet.
  function check() {
    const p = present();
    if (p === wasPresent) return;
    wasPresent = p;
    if (!p && argv) {
      for (const [id, info] of infos) {
        if (!attempted.has(id) && running?.id !== id && !queue.some((x) => x.id === id) && isOpen(id)) queue.push(info);
      }
      pump();
    }
    onChange();
  }

  function asked(info) {
    infos.set(info.id, info);
    if (!argv || present()) return;
    queue.push(info);
    pump();
  }

  function pump() {
    while (!closed && !running && queue.length && !present()) {
      const info = queue.shift();
      if (isOpen(info.id)) return run(info);
    }
  }

  function run(info) {
    attempted.add(info.id);
    const question = JSON.stringify(info);
    const replyCommand = replyCommandFor(cli, dir, info.id);
    let child;
    try {
      child = spawn(argv[0], argv.slice(1), {
        cwd: dir,
        env: { ...process.env, ...env, REVIEW_QUESTION: question, REVIEW_QUESTION_ID: info.id, REVIEW_SOLUTION_DIR: dir, REVIEW_REPLY_COMMAND: replyCommand },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32', // its own group, so a timeout kills everything it started
      });
    } catch (e) {
      return finish(info, { reason: `the wake command couldn't start: ${e.message}` });
    }
    running = { id: info.id, child };
    log(`Waking for ${info.id}: ${argv.join(' ')}`);
    onChange();
    let stderr = '';
    let timedOut = false;
    let spawnError = null;
    child.stdout.resume();
    child.stderr.on('data', (c) => {
      stderr += c;
      if (stderr.length > 64 * 1024) stderr = stderr.slice(-32 * 1024);
    });
    child.stdin.on('error', () => {}); // a command that doesn't read stdin
    child.stdin.end(question);
    const timer = setTimeout(() => {
      timedOut = true;
      killTree(child);
    }, timeoutMs);
    child.on('error', (e) => { spawnError = e; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      if (closed) return;
      let reason = null;
      if (spawnError) reason = `the wake command couldn't start: ${spawnError.message}`;
      else if (timedOut) reason = `it took longer than ${Math.round(timeoutMs / 1000)}s and was stopped`;
      else if (code !== 0) reason = signal ? `it was stopped by ${signal}` : `it exited with code ${code}`;
      else if (isOpen(info.id)) reason = 'it finished without writing a reply';
      finish(info, reason ? { reason, stderr: tail(stderr) } : null);
    });
  }

  function finish(info, failure) {
    running = null;
    if (failure) {
      log(`Wake for ${info.id} failed: ${failure.reason}. It stays open for the next session.`);
      recordFailure(info.id, failure);
      if (present()) onUnanswered(info);
    } else log(`Wake for ${info.id}: replied.`);
    onChange();
    pump();
  }

  // Kept on the question for the next agent; the page only learns that it failed.
  function recordFailure(id, { reason, stderr }) {
    try {
      const qs = readQuestions(reviewDir);
      const i = qs.findIndex((q) => isObject(q) && q.id === id);
      if (i < 0 || qs[i].status === 'answered') return;
      const next = qs.slice();
      next[i] = { ...qs[i], wake: { failed: new Date(now()).toISOString(), reason, ...(stderr ? { stderr } : {}) } };
      writeQuestions(reviewDir, next);
    } catch (e) {
      log(`Couldn't record the failed wake on ${id}: ${e.message}`);
    }
  }

  // What the page is told about an open question: who is answering it, if
  // anyone, and whether a wake has failed on it.
  function answering(q) {
    if (!isObject(q) || q.status === 'answered') return null;
    if (running?.id === q.id || queue.some((x) => x.id === q.id)) return 'waking';
    if (present()) return 'watcher';
    return null;
  }

  function close() {
    closed = true;
    queue = [];
    if (running) killTree(running.child);
    running = null;
  }

  return { heartbeat, gone, check, asked, answering, present, close, runningId: () => running?.id ?? null, enabled: Boolean(argv) };
}

export const WAKE_ENV = 'REVIEW_WAKE_COMMAND';
