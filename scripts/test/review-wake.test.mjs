// Waking a session when nobody watches: the argv splitter, watcher presence,
// the wake queue (with a fake wake command), the watch subcommand, and the
// command line wake-claude-code.mjs builds (printed, never run).
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { startServer } from '../review-server.mjs';
import { splitCommandLine } from 'review-viewer/review-wake.mjs';
import { FIXTURE } from './helpers.mjs';
import { query } from './gql.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, '..', 'review-server.mjs');
const WAKE_CC = path.join(HERE, '..', 'wake-claude-code.mjs');
const FAKE = path.join(HERE, 'fake-wake.mjs');
const ON = 'solution-spec.components.write-reminder';
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function tempDir(prefix) {
  const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
  temps.push(dir);
  return dir;
}
function copyFixture() {
  const dir = tempDir('review-wake-');
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(50);
  }
}

// A server with the fake wake command in `mode`; `log` lists the runs.
async function serve({ mode = null, delay = 0, ...opts } = {}) {
  const dir = copyFixture();
  const logFile = path.join(tempDir('wake-log-'), 'runs.log');
  const log = [];
  const wakeCommand = mode ? `"${process.execPath}" "${FAKE}" ${mode} ${delay} "${logFile}"` : null;
  const s = await startServer(dir, { out: () => {}, log: (l) => log.push(l), watchFiles: false, wakeCommand, ...opts });
  const api = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${s.port}${p}`, {
      method,
      headers: { ...(p.startsWith('/api/watch') ? { 'X-Review-Secret': s.secret } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const ask = async (text) => {
    const r = await query(s, 'mutation($t: ID!, $x: String!) { ask(target: $t, text: $x) { id } }', { t: `on:${ON}`, x: text });
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    return r.data.ask.id;
  };
  const state = async () => {
    const r = await query(s, '{ review { questions { id status answering wakeFailed reply } } }');
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    return r.data.review;
  };
  const question = async (id) => (await state()).questions.find((q) => q.id === id);
  const onDisk = (id) => parse(readFileSync(path.join(dir, 'review', 'questions.yaml'), 'utf8')).questions.find((q) => q.id === id);
  const runs = () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').trim().split('\n') : []);
  const beat = () => api('POST', '/api/watch/heartbeat', {});
  return { ...s, dir, log, api, ask, state, question, onDisk, runs, beat };
}

// ---- The splitter --------------------------------------------------------------

test('splitCommandLine: whitespace, both quotes, Windows paths, and what it refuses', () => {
  assert.deepEqual(splitCommandLine('node  wake.mjs --session abc'), ['node', 'wake.mjs', '--session', 'abc']);
  assert.deepEqual(splitCommandLine('"C:\\Program Files\\node.exe" C:\\x\\y.mjs'), ['C:\\Program Files\\node.exe', 'C:\\x\\y.mjs']);
  assert.deepEqual(splitCommandLine(`a 'b "c" d' "e 'f'" g"h i"j ""`), ['a', 'b "c" d', "e 'f'", 'gh ij', '']);
  assert.deepEqual(splitCommandLine('say "a \\"quoted\\" word" \\n'), ['say', 'a "quoted" word', '\\n']);
  assert.deepEqual(splitCommandLine('x; rm -rf / | y && z'), ['x;', 'rm', '-rf', '/', '|', 'y', '&&', 'z'], 'no shell: operators are plain arguments');
  assert.throws(() => splitCommandLine('a "b'), /unclosed "/);
  assert.throws(() => splitCommandLine("a 'b"), /unclosed '/);
  assert.throws(() => splitCommandLine('   '), /empty/);
});

test('a bad --wake-command stops the server from starting', async () => {
  await assert.rejects(startServer(copyFixture(), { out: () => {}, log: () => {}, watchFiles: false, wakeCommand: 'node "x' }), /--wake-command: .*unclosed/);
});

// ---- Waking ----------------------------------------------------------------------

test('no watcher: the wake command runs with the question, and its reply reaches the page', async () => {
  const s = await serve({ mode: 'reply', delay: 300 });
  try {
    const id = await s.ask('Why a skill?');
    assert.equal((await s.question(id)).answering, 'waking');
    await until(async () => (await s.question(id)).status === 'answered', 'the reply');
    const q = await s.question(id);
    assert.equal(q.reply, 'Answer to q1.');
    assert.equal(q.answering, null);
    assert.deepEqual(s.runs(), ['q1 true', 'q1 end'], 'stdin, env and cwd carried the question');
  } finally {
    await s.close();
  }
});

test('a watcher present: no wake, and the page says the planner is answering', async () => {
  const s = await serve({ mode: 'reply' });
  try {
    assert.equal((await s.beat()).status, 200);
    const id = await s.ask('Why a skill?');
    assert.equal((await s.question(id)).answering, 'watcher');
    await sleep(600);
    assert.deepEqual(s.runs(), []);
    assert.equal(s.onDisk(id).status, 'open');
  } finally {
    await s.close();
  }
});

test('no wake command and no watcher: the question just waits, as before', async () => {
  const s = await serve();
  try {
    const q = await s.question(await s.ask('Why?'));
    assert.equal(q.answering, null);
    assert.equal(q.wakeFailed, false);
  } finally {
    await s.close();
  }
});

test('timeout: the run is killed and the question stays open for the next session', async () => {
  const s = await serve({ mode: 'hang', wakeTimeoutMs: 500 });
  try {
    const id = await s.ask('Why?');
    await until(() => s.onDisk(id).wake, 'the failure record');
    assert.match(s.onDisk(id).wake.reason, /longer than 1s|longer than 0s/);
    const q = await s.question(id);
    assert.equal(q.status, 'open');
    assert.equal(q.answering, null);
    assert.equal(q.wakeFailed, true);
  } finally {
    await s.close();
  }
});

test('failure: a non-zero exit keeps the tail of stderr in questions.yaml, and the page gets none of it', async () => {
  const s = await serve({ mode: 'fail' });
  try {
    const id = await s.ask('Why?');
    await until(() => s.onDisk(id).wake, 'the failure record');
    const wake = s.onDisk(id).wake;
    assert.equal(wake.reason, 'it exited with code 3');
    assert.match(wake.failed, /^\d{4}-\d\d-\d\dT/);
    assert.match(wake.stderr, /SECRET-DETAIL/);
    assert.equal(wake.stderr.split('\n').length, 20, 'the last 20 lines');
    assert.doesNotMatch(wake.stderr, /trace line 1\n/);
    const st = await s.state();
    assert.doesNotMatch(JSON.stringify(st), /SECRET-DETAIL|trace line|exited with code/);
    assert.equal(st.questions[0].wakeFailed, true);
    assert.ok(s.log.some((l) => /Wake for q1 failed/.test(l)));
  } finally {
    await s.close();
  }
});

test('failure: a run that exits 0 without writing a reply counts as one', async () => {
  const s = await serve({ mode: 'noreply' });
  try {
    const id = await s.ask('Why?');
    await until(() => s.onDisk(id).wake, 'the failure record');
    assert.equal(s.onDisk(id).wake.reason, 'it finished without writing a reply');
  } finally {
    await s.close();
  }
});

test('several questions: one run at a time, in the order asked', async () => {
  const s = await serve({ mode: 'reply', delay: 150 });
  try {
    const ids = [await s.ask('One?'), await s.ask('Two?'), await s.ask('Three?')];
    const st = await s.state();
    assert.deepEqual(st.questions.map((q) => q.answering), ['waking', 'waking', 'waking'], 'queued ones are waking too');
    await until(async () => (await s.state()).questions.every((q) => q.status === 'answered'), 'all three replies');
    assert.deepEqual(s.runs(), ids.flatMap((id) => [`${id} true`, `${id} end`]), 'never two at once');
  } finally {
    await s.close();
  }
});

test('a heartbeat mid-wake: the run finishes, the queued question is left to the watcher', async () => {
  const s = await serve({ mode: 'reply', delay: 800 });
  try {
    const q1 = await s.ask('One?');
    const q2 = await s.ask('Two?');
    assert.equal((await s.question(q2)).answering, 'waking');
    await s.beat();
    assert.equal((await s.question(q2)).answering, 'watcher');
    await until(async () => (await s.question(q1)).status === 'answered', 'the first reply');
    await sleep(500);
    assert.deepEqual(s.runs(), ['q1 true', 'q1 end']);
    assert.equal(s.onDisk(q2).status, 'open');
    // and no wake starts while the watcher stays
    const q3 = await s.ask('Three?');
    await sleep(300);
    assert.equal((await s.question(q3)).answering, 'watcher');
    assert.deepEqual(s.runs(), ['q1 true', 'q1 end']);
  } finally {
    await s.close();
  }
});

test('heartbeats that stop: presence ends after the window, and the unanswered questions are woken', async () => {
  const s = await serve({ mode: 'reply', presenceMs: 400 });
  try {
    await s.beat();
    const id = await s.ask('Why?');
    assert.equal((await s.question(id)).answering, 'watcher');
    await until(async () => (await s.question(id)).status === 'answered', 'the wake after presence lapsed');
    assert.deepEqual(s.runs(), ['q1 true', 'q1 end']);
  } finally {
    await s.close();
  }
});

// ---- The watch subcommand -------------------------------------------------------------

function startWatch(dir) {
  const child = spawn(process.execPath, [SCRIPT, 'watch', dir], { stdio: ['ignore', 'pipe', 'pipe'] });
  const lines = [];
  let buf = '';
  child.stdout.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      lines.push(buf.slice(0, i).replace(/\r$/, ''));
      buf = buf.slice(i + 1);
    }
  });
  let stderr = '';
  child.stderr.on('data', (c) => (stderr += c));
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  return { child, lines, exited, stderr: () => stderr };
}

test('watch: finds the server by review/server.json, prints open and new questions, counts as a watcher', async () => {
  const s = await serve({ mode: 'reply', serverFile: true });
  let w;
  try {
    const file = path.join(s.dir, 'review', 'server.json');
    const info = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual([info.port, info.secret, info.base, info.pid], [s.port, s.secret, `/${s.name}/`, process.pid]);
    await s.beat(); // keeps the first question from being woken before the watch connects
    const q1 = await s.ask('Asked before the watch?');
    w = startWatch(s.dir);
    await until(() => w.lines.length >= 1, 'the open question');
    assert.deepEqual(JSON.parse(w.lines[0].replace(/^QUESTION /, '')), { id: q1, on: ON, name: 'write-reminder', text: 'Asked before the watch?' });
    const q2 = await s.ask('And after?');
    await until(() => w.lines.length >= 2, 'the new question');
    assert.match(w.lines[1], /^QUESTION \{"id":"q2"/);
    assert.equal((await s.question(q2)).answering, 'watcher');
    assert.ok(w.lines.every((l) => l.startsWith('QUESTION ')), 'nothing else on stdout');
    await sleep(300);
    assert.deepEqual(s.runs(), [], 'no wake while watched');
    // the watch stops: presence ends at once, and the questions asked while it watched are woken
    w.child.kill();
    await w.exited;
    await until(async () => (await s.state()).questions.every((q) => q.status === 'answered'), 'the wakes after the watch went');
    assert.deepEqual(s.runs(), ['q1 true', 'q1 end', 'q2 true', 'q2 end']);
    await s.close();
    assert.equal(existsSync(file), false, 'removed on close');
  } finally {
    w?.child.kill();
    await s.close();
  }
});

test('watch: exits 0 when the server stops, and 1 when there is no server', async () => {
  const s = await serve({ serverFile: true });
  const w = startWatch(s.dir);
  await until(() => /Watching/.test(w.stderr()), 'the watch to connect');
  await s.close();
  assert.equal(await w.exited, 0);
  const none = spawnSync(process.execPath, [SCRIPT, 'watch', copyFixture()], { encoding: 'utf8' });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /no longer running|No review server is running/);
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'server.json'), JSON.stringify({ port: 1, secret: 'x', pid: 2 ** 30 }));
  const stale = spawnSync(process.execPath, [SCRIPT, 'watch', dir], { encoding: 'utf8' });
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /no longer running/);
});

// ---- wake-claude-code.mjs, with a stand-in claude (the real one is never run) ----

const FAKE_CLAUDE = path.join(HERE, 'fake-claude.mjs');
const fakeClaude = (mode) => `"${process.execPath}" "${FAKE_CLAUDE}" ${mode}`;
const REPLY_CMD = 'node C:/s/review-server.mjs reply C:/sol q4';

// A Claude config folder with transcripts: [{ slug, id, cwd, title, size, age }]
function claudeConfig(transcripts) {
  const config = tempDir('claude-config-');
  for (const t of transcripts) {
    const d = path.join(config, 'projects', t.slug);
    mkdirSync(d, { recursive: true });
    const file = path.join(d, `${t.id}.jsonl`);
    let text = `{"type":"summary"}\n${JSON.stringify({ cwd: t.cwd })}\n`;
    if (t.title) text += `${JSON.stringify({ type: 'ai-title', aiTitle: 'Old name', sessionId: t.id })}\n${JSON.stringify({ type: 'custom-title', customTitle: t.title, sessionId: t.id })}\n`;
    if (t.size) text += 'x'.repeat(t.size);
    writeFileSync(file, text);
    if (t.age) utimesSync(file, new Date(Date.now() - t.age), new Date(Date.now() - t.age));
  }
  return config;
}

function printed(config, extra = [], { mode = 'fork', origin = FIXTURE } = {}) {
  const env = { ...process.env, CLAUDE_CONFIG_DIR: config, REVIEW_QUESTION: '{"id":"q4","text":"Why?"}', REVIEW_QUESTION_ID: 'q4', REVIEW_SOLUTION_DIR: FIXTURE, REVIEW_REPLY_COMMAND: REPLY_CMD, REVIEW_ORIGIN_CWD: origin };
  for (const k of ['CLAUDE_CODE_SESSION_ID', 'REVIEW_SESSION_ID', 'REVIEW_SESSION_TITLE']) delete env[k];
  const r = spawnSync(process.execPath, [WAKE_CC, '--fork', '--print-command', '--claude', fakeClaude(mode), ...extra], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}
const argOf = (argv, flag) => argv[argv.indexOf(flag) + 1];
const ID = '0e03dd6e-1200-4833-97d6-563d407af157';

test('wake-claude-code: an id it finds is forked, never resumed in place, with read-only tools only', () => {
  const cwd = tempDir('session-cwd-');
  const { found, attempts } = printed(claudeConfig([{ slug: 'anything', id: ID, cwd }]), ['--session-id', ID]);
  assert.equal(found.how, 'id');
  assert.equal(attempts.length, 2, 'a fresh session if the fork fails');
  const [fork, fresh] = attempts;
  assert.equal(fork.cwd, cwd);
  assert.equal(fork.first, '(Forked from the planning session.)');
  const a = fork.argv;
  assert.equal(argOf(a, '--resume'), ID);
  assert.ok(a.includes('--fork-session'));
  assert.ok(!a.includes('--continue') && !a.includes('-c'));
  assert.equal(argOf(a, '--model'), 'sonnet');
  assert.equal(argOf(a, '--tools'), 'Read,Glob,Grep');
  assert.deepEqual(JSON.parse(argOf(a, '--settings')).permissions.allow, ['Read', 'Glob', 'Grep']);
  assert.equal(argOf(a, '--permission-mode'), 'dontAsk');
  assert.match(argOf(a, '-p'), /"id":"q4"/);
  assert.match(argOf(a, '-p'), /node C:\/s\/review-server\.mjs reply C:\/sol q4/, 'the reply command as context');
  assert.ok(!fresh.argv.includes('--resume'));
  assert.match(fresh.first, /new session .*fork.*failed/);
});

test('wake-claude-code: an id it can not find falls back to the newest transcript with the title, in the origin folder projects', () => {
  const origin = tempDir('origin-');
  const slug = origin.replace(/[^A-Za-z0-9]/g, '-');
  const config = claudeConfig([
    { slug, id: 'aaaaaaaa-0000-4000-8000-000000000001', cwd: origin, title: 'Plan the thing', age: 60000 },
    { slug, id: 'aaaaaaaa-0000-4000-8000-000000000002', cwd: origin, title: 'Plan the thing' },
    { slug, id: 'aaaaaaaa-0000-4000-8000-000000000003', cwd: origin, title: 'Something else' },
    { slug: 'other-project', id: 'aaaaaaaa-0000-4000-8000-000000000004', cwd: origin, title: 'Plan the thing' },
  ]);
  const { found, attempts } = printed(config, ['--session-id', ID, '--session-title', 'plan the thing'], { origin });
  assert.equal(found.how, 'title');
  assert.equal(found.id, 'aaaaaaaa-0000-4000-8000-000000000002');
  assert.equal(argOf(attempts[0].argv, '--resume'), 'aaaaaaaa-0000-4000-8000-000000000002');
});

test('wake-claude-code: neither found, an oversize transcript, or no --fork-session: a fresh session that says why', () => {
  const none = printed(claudeConfig([]), ['--session-id', ID, '--session-title', 'Nope', '--model', 'haiku']);
  assert.equal(none.attempts.length, 1);
  const [f] = none.attempts;
  assert.equal(f.cwd, FIXTURE);
  assert.ok(!f.argv.includes('--resume'));
  assert.equal(argOf(f.argv, '--model'), 'haiku');
  assert.match(f.first, /^\(From a new session that knows only what's on disk: the planning session's transcript wasn't found\.\)$/);
  const p = argOf(f.argv, '-p');
  assert.match(p, /review-answers-format\.md/);
  assert.match(p, /presentation\.yaml/);
  assert.match(p, /[\\/]spec\b/);

  const big = claudeConfig([{ slug: 'p', id: ID, cwd: FIXTURE, size: 2 * 1024 * 1024 }]);
  const over = printed(big, ['--session-id', ID, '--max-fork-mb', '1']);
  assert.equal(over.attempts.length, 1);
  assert.ok(!over.attempts[0].argv.includes('--resume'));
  assert.match(over.attempts[0].first, /2\.0 MB, over the 1 MB fork limit/);
  assert.equal(printed(big, ['--session-id', ID]).attempts.length, 2, 'under the 5 MB default it forks');

  const old = printed(claudeConfig([{ slug: 'p', id: ID, cwd: FIXTURE }]), ['--session-id', ID], { mode: 'nofork' });
  assert.equal(old.attempts.length, 1);
  assert.match(old.attempts[0].first, /no --fork-session/);
});

// The whole wake through the server, with the stand-in claude printing the reply.
async function wakeWith(mode, extra) {
  const dir = copyFixture();
  const config = claudeConfig([{ slug: 'p', id: ID, cwd: dir }]);
  const prev = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = config;
  const claude = fakeClaude(mode).replace(/"/g, '\\"');
  const t = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false, wakeCommand: `"${process.execPath}" "${WAKE_CC}" --fork --claude "${claude}" ${extra}`, wakeEnv: { REVIEW_SESSION_ID: ID } });
  try {
    const r = await query(t, 'mutation($t: ID!) { ask(target: $t, text: "Why?") { id } }', { t: `on:${ON}` });
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    const file = path.join(dir, 'review', 'questions.yaml');
    return await until(() => parse(readFileSync(file, 'utf8')).questions[0].reply, 'the reply', 20000);
  } finally {
    await t.close();
    if (prev === undefined) delete process.env.CLAUDE_CONFIG_DIR;
    else process.env.CLAUDE_CONFIG_DIR = prev;
  }
}

test('wake-claude-code as the wake command: the script writes the reply, saying how it was answered and by which model', async () => {
  assert.equal(await wakeWith('fork', '--model haiku'), `(Forked from the planning session.)\n\nBody from a fork of ${ID}.\n\n(Answered by haiku.)`);
  assert.equal(await wakeWith('forkfails', ''), "(From a new session that knows only what's on disk: forking the planning session failed.)\n\nBody from a fresh session.\n\n(Answered by sonnet.)");
});

test('wake-claude-code: the prompt says how to point at a note, and to sign nothing', () => {
  const p = argOf(printed(claudeConfig([])).attempts[0].argv, '-p');
  assert.match(p, /To point at a note, write \{note\.<key>\}, and never write a note's key as code: keys are internal/);
  assert.match(p, /Do not add a sign-off, an attribution, or any statement of which session or model you are/);
  assert.doesNotMatch(p, /Answered by|Forked from|From a new session/);
});

test('wake-claude-code: attribution the model wrote at either end is dropped before the script adds its own', () => {
  const dir = tempDir('echo-');
  const out = path.join(dir, 'reply.txt');
  const capture = path.join(dir, 'capture.cjs');
  writeFileSync(capture, "require('fs').copyFileSync(process.argv.at(-1), process.argv[2]);\n");
  const answer = (reply) => {
    const env = { ...process.env, CLAUDE_CONFIG_DIR: dir, REVIEW_QUESTION: '{"id":"q1"}', REVIEW_SOLUTION_DIR: dir, REVIEW_REPLY_COMMAND: `node "${capture}" "${out}"`, FAKE_REPLY: reply };
    for (const k of ['CLAUDE_CODE_SESSION_ID', 'REVIEW_SESSION_ID', 'REVIEW_SESSION_TITLE']) delete env[k];
    const r = spawnSync(process.execPath, [WAKE_CC, '--one-shot', '--claude', fakeClaude('echo')], { encoding: 'utf8', env });
    assert.equal(r.status, 0, r.stderr);
    return readFileSync(out, 'utf8');
  };
  const wrapped = (body) => `(From a new session that knows only what's on disk.)\n\n${body}\n\n(Answered by sonnet.)`;
  const forms = [
    '(Answered by sonnet.)',
    'Answered by sonnet.',
    "Answered by a new session that knows only what's on disk. Model: sonnet.",
    "(From a new session that knows only what's on disk.)",
    "From a new session that knows only what's on disk.",
    '(Forked from the planning session.)',
    'Forked from the planning session.',
    "(From a warm new session that knows only what's on disk.)",
    'From a warm session.',
    'Model: claude-sonnet',
    '(Model: sonnet)',
    '*(Answered by sonnet.)*',
  ];
  for (const f of forms) {
    assert.equal(answer(`${f}\n\nThe body.`), wrapped('The body.'), `at the start: ${f}`);
    assert.equal(answer(`The body.\n\n${f}`), wrapped('The body.'), `at the end: ${f}`);
  }
  assert.equal(answer('Forked from the planning session.\n\nThe body.\n\n---\n\nModel: sonnet\n\n(Answered by sonnet.)'), wrapped('The body.'));
  // the same words in the body, a code block or a long paragraph stay
  for (const body of [
    'It is answered by sonnet, and the Model: line says so.',
    'First.\n\nAnswered by the queue, not the caller.\n\nLast.',
    'Like this:\n\n```\n\nModel: invoice\n```',
    `Model: ${'each tenant has its own table. '.repeat(10).trim()}`,
    'One.\n\n---\n\nTwo.',
  ]) assert.equal(answer(body), wrapped(body), body);
});
