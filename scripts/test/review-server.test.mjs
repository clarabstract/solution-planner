// The review server, against a real server on port 0 and a temp copy of the
// fixture.
import assert from 'node:assert/strict';
import { treeHtml } from './tree-html.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { render } from '../render-review.mjs';
import { GRAPHQL_MAX_BODY, startServer } from '../review-server.mjs';
import { query, subscribe } from './gql.mjs';
import { FIXTURE } from './helpers.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'review-server.mjs');
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'review-server-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}

async function serve(dir = copyFixture(), opts = {}) {
  const out = [];
  const log = [];
  const s = await startServer(dir, { out: (l) => out.push(l), log: (l) => log.push(l), ...opts });
  const base = `http://127.0.0.1:${s.port}`;
  const headers = {};
  const api = async (method, p, body, extra = {}) => {
    const r = await fetch(base + p, {
      method,
      headers: { ...headers, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...extra },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    return { status: r.status, headers: r.headers, body: await r.json().catch(() => null) };
  };
  return { ...s, dir, out, log, base, headers, api };
}

// A raw request, so nothing normalizes the path or fills in the Host.
function raw({ port, method = 'GET', path: p = '/', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: p, headers, setHost: false }, (res) => {
      let data = '';
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: data }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// The events subscription until `until` matches one or the time runs out;
// resolves with every event seen, as { event: 'state' | 'reload', data }
// ('reload' is FilesChanged).
const events_doc = () => `subscription { events { __typename ... on StateChanged { review { version notes { note } items { on dom } walkthrough answers { ${ANSWER_FIELDS} } questions { id status reply replyTree } } } ... on FilesChanged { unreadable } } }`;
function events(s, until, ms = 4000) {
  const sub = subscribe(s, events_doc());
  events.ready = (async () => { while (!sub.received.length) await new Promise((r) => setTimeout(r, 10)); })();
  const shaped = (v) => {
    const e = v.data?.events;
    return e?.__typename === 'StateChanged' ? { event: 'state', data: { ...e.review, answers: e.review.answers.map(entry) } }
      : e?.__typename === 'FilesChanged' ? { event: 'reload', data: e } : { event: 'heartbeat', data: e };
  };
  const seen = [];
  return sub
    .next((v) => {
      seen.push(shaped(v));
      return until(seen.at(-1));
    }, ms)
    .then(() => seen)
    .finally(() => sub.close());
}
const connected = async () => {
  await events.ready;
  await new Promise((r) => setTimeout(r, 100));
};

const answersFile = (s) => path.join(s.dir, 'review', 'answers.yaml');
const questionsFile = (s) => path.join(s.dir, 'review', 'questions.yaml');
const yamlOf = (f) => parse(readFileSync(f, 'utf8'));

// the review as the page reads it; answers as the file holds them (no nulls, no target)
const ANSWER_FIELDS = 'target note on at finding verdict answer comment cases missing casesChanged';
const REVIEW = `{ review { version notes { note } items { on dom } walkthrough answers { ${ANSWER_FIELDS} } questions { id status reply replyTree } stale { answers { reason } questions { id reason } } } }`;
const entry = ({ target, ...a }) => Object.fromEntries(Object.entries(a).filter(([, x]) => x != null));
async function state(s) {
  const r = await query(s, REVIEW);
  assert.equal(r.errors, null, JSON.stringify(r.errors));
  return { ...r.data.review, answers: r.data.review.answers.map(entry) };
}
const ANSWER = `mutation($input: AnswerInput!, $seen: String) { answer(input: $input, seenVersion: $seen) { ${ANSWER_FIELDS} } }`;
const answer = (s, input, seen) => query(s, ANSWER, { input, ...(seen ? { seen } : {}) });
const askAbout = (s, target, text) => query(s, 'mutation($t: ID!, $x: String!) { ask(target: $t, text: $x) { id } }', { t: target, x: text });
const answerBody = (input) => JSON.stringify({ query: ANSWER, variables: { input } });
const askBody = (target, text) => JSON.stringify({ query: 'mutation($t: ID!, $x: String!) { ask(target: $t, text: $x) { id } }', variables: { t: target, x: text } });
// the old body shape ({ note | on | at | finding, ...fields }) as a mutation's input
const asInput = ({ note, on, at, finding, ...rest }) => ({ target: note ? `note:${note}` : on ? `on:${on}` : at ? `at:${at}` : `finding:${finding}`, ...rest });
const codeOf = (r) => r.errors?.[0]?.extensions?.code;

// ---- The page ------------------------------------------------------------------

// what is on file, without the sum the server keeps with an accept (review-viewer v0.30.0)
const saidIn = (s) => yamlOf(answersFile(s)).answers.map(({ 'verdict-of': _, ...said }) => said);

test('GET / renders the page fresh, with the client; the static export has no server part', async () => {
  const s = await serve();
  try {
    const r = await fetch(s.url);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /window\.REVIEW_SERVER/);
    assert.doesNotMatch(html, /X-Review-Token|\?token=/, 'no token anywhere');
    assert.match(html, /data-target="note:wording-is-a-skill"/);
    assert.equal(s.out[0], `SERVING ${s.url}`);
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/[a-z0-9-]+\/$/);
    const fixed = render(s.dir).html;
    // the browser bundle is there, but not the review server's part
    assert.doesNotMatch(fixed, /window\.REVIEW_SERVER = |X-Review-Token/);
    // a change on disk shows on the next request, with no restart
    const pres = path.join(s.dir, 'review', 'presentation.yaml');
    writeFileSync(pres, readFileSync(pres, 'utf8').replace('title: Build order', 'title: Build order, renamed'));
    await new Promise((r) => setTimeout(r, 400));
    assert.match(await (await fetch(s.url)).text(), /Build order, renamed/);
  } finally {
    await s.close();
  }
});

test('a model renders the same twice (rendering leaves it alone)', () => {
  const r1 = render(FIXTURE);
  const { renderPage } = r1;
  assert.equal(renderPage, undefined);
  return import('../doc-page.mjs').then(({ renderDocPage: rp }) => {
    assert.equal(rp(r1.model), rp(r1.model));
  });
});

// ---- Locked down ---------------------------------------------------------------

test('security: a Host other than 127.0.0.1 or localhost on this port is refused', async () => {
  const s = await serve();
  try {
    for (const host of [`evil.example:${s.port}`, `127.0.0.1.nip.io:${s.port}`, `127.0.0.1:${s.port + 1}`, '127.0.0.1', `[::1]:${s.port}`]) {
      const r = await raw({ port: s.port, path: '/', headers: { Host: host } });
      assert.equal(r.status, 421, host);
      assert.doesNotMatch(r.body, /<html/);
    }
    // Node's parser refuses an HTTP/1.1 request with no Host itself (400)
    const none = await raw({ port: s.port, path: '/' });
    assert.ok([400, 421].includes(none.status), `no Host at all: ${none.status}`);
    for (const host of [`127.0.0.1:${s.port}`, `localhost:${s.port}`]) {
      assert.equal((await raw({ port: s.port, path: '/', headers: { Host: host } })).status, 200, host);
    }
  } finally {
    await s.close();
  }
});

test('security: --allow-host lets a Tailscale name through, and nothing else', async () => {
  const s = await serve(copyFixture(), { allowHosts: ['review.example.ts.net'] });
  try {
    assert.ok(s.log.some((l) => /Also answering to review\.example\.ts\.net/.test(l)), 'printed at start-up');
    const get = (host) => raw({ port: s.port, path: '/', headers: { Host: host } });
    assert.equal((await get('review.example.ts.net')).status, 200);
    assert.equal((await get('Review.Example.TS.Net:443')).status, 200, 'any port, any case');
    for (const host of ['evil.example', 'review.example.ts.net.evil.example', 'xreview.example.ts.net', 'review.example.ts.net:443:1', 'example.ts.net']) {
      assert.equal((await get(host)).status, 421, host);
    }
    const post = (origin) => raw({ port: s.port, method: 'POST', path: '/graphql', headers: { Host: 'review.example.ts.net', Origin: origin, 'Content-Type': 'application/json' }, body: answerBody({ target: 'note:no-sms', verdict: 'accept' }) });
    assert.equal((await post('https://review.example.ts.net')).status, 200);
    assert.equal((await post('http://review.example.ts.net')).status, 403, 'only https from tailscale serve');
    assert.equal((await post('https://evil.example')).status, 403);
  } finally {
    await s.close();
  }
  for (const h of ['http://x/', 'review.example.net']) await assert.rejects(() => startServer(copyFixture(), { allowHosts: [h], out: () => {}, log: () => {} }), /only takes a Tailscale name/);
});

test('security: the page and its API need no token, at / and at the plan\'s path; watching needs the secret', async () => {
  const s = await serve();
  try {
    assert.equal((await fetch(s.base + '/')).status, 200);
    assert.equal((await fetch(s.url)).status, 200);
    assert.equal((await fetch(s.base + '/api/state')).status, 404, 'the REST state is gone');
    assert.equal((await fetch(`${s.url}graphql`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"query":"{ review { version } }"}' })).status, 200);
    assert.equal((await fetch(`${s.url}graphql?query=%7Breview%7Bversion%7D%7D`)).status, 405, 'GraphQL is POST only');
    assert.equal((await fetch(s.base + '/nope')).status, 404);
    assert.equal((await fetch(s.base + '/api/watch/presence')).status, 403);
    assert.equal((await fetch(s.base + '/api/watch/presence', { headers: { 'X-Review-Secret': 'x'.repeat(32) } })).status, 403, 'a wrong secret');
    assert.equal((await fetch(s.base + '/api/watch/presence', { headers: { 'X-Review-Secret': s.secret } })).status, 200);
  } finally {
    await s.close();
  }
});

test('security: a cross-origin POST writes nothing', async () => {
  const s = await serve();
  try {
    const body = answerBody({ target: 'note:no-sms', verdict: 'overrule' });
    for (const type of ['application/json', 'text/plain']) {
      const r = await raw({ port: s.port, method: 'POST', path: '/graphql', headers: { Host: `127.0.0.1:${s.port}`, Origin: 'http://evil.example', 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }, body });
      assert.equal(r.status, type === 'text/plain' ? 415 : 403, type);
    }
    // nor through fetch from another origin
    const r = await s.api('POST', '/graphql', { query: ANSWER, variables: { input: { target: 'note:no-sms', verdict: 'overrule' } } }, { Origin: 'http://evil.example' });
    assert.equal(r.status, 403);
    // a same-origin one is fine
    assert.equal((await s.api('POST', '/graphql', { query: ANSWER, variables: { input: { target: 'note:no-sms', verdict: 'accept' } } }, { Origin: `http://localhost:${s.port}` })).status, 200);
    assert.deepEqual(saidIn(s), [{ note: 'no-sms', verdict: 'accept' }]);
  } finally {
    await s.close();
  }
});

test('security: a write must be JSON; no CORS headers anywhere; OPTIONS is not answered with any', async () => {
  const s = await serve();
  try {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx']) {
      const r = await s.api('POST', '/graphql', answerBody({ target: 'note:no-sms', verdict: 'accept' }), { 'Content-Type': type });
      assert.equal(r.status, 415, type);
    }
    assert.equal((await s.api('POST', '/graphql', '{not json')).status, 400);
    // a mutation over GET is refused, and writes nothing
    const viaGet = await fetch(`${s.url}graphql?query=${encodeURIComponent('mutation { answer(input: { target: "note:no-sms", verdict: "accept" }) { target } }')}`);
    assert.equal(viaGet.status, 405);
    assert.ok(!existsSync(answersFile(s)));
    const opt = await raw({ port: s.port, method: 'OPTIONS', path: '/graphql', headers: { Host: `127.0.0.1:${s.port}`, Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST'} });
    assert.equal(opt.status, 405);
    const all = [opt, await raw({ port: s.port, path: '/', headers: { Host: `127.0.0.1:${s.port}`, Origin: 'http://evil.example' } })];
    all.push(await raw({ port: s.port, path: '/graphql?query=%7Breview%7Bversion%7D%7D', headers: { Host: `127.0.0.1:${s.port}`} }));
    for (const r of all) assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith('access-control')), []);
    assert.match(all[1].headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(all[1].headers['referrer-policy'], 'no-referrer');
  } finally {
    await s.close();
  }
});

test('security: a body over 1 MB is refused, by its length or as it streams', async () => {
  const s = await serve();
  try {
    const big = answerBody({ target: 'note:no-sms', verdict: 'accept', comment: 'x'.repeat(GRAPHQL_MAX_BODY) });
    const r1 = await s.api('POST', '/graphql', big);
    assert.equal(r1.status, 413);
    // chunked, with no length up front
    const r2 = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/graphql', headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', () => resolve('reset'));
      const chunk = 'x'.repeat(64 * 1024);
      for (let i = 0; i < Math.ceil(GRAPHQL_MAX_BODY / chunk.length) + 1; i++) req.write(chunk);
      req.end();
    });
    assert.equal(r2, 413);
    assert.ok(!existsSync(answersFile(s)));
    assert.ok(!existsSync(questionsFile(s)));
    // just under the cap is fine
    const ok = await s.api('POST', '/graphql', answerBody({ target: 'note:no-sms', verdict: 'accept', comment: 'y'.repeat(7000) }));
    assert.equal(ok.status, 200);
    assert.equal(ok.body.errors, undefined);
  } finally {
    await s.close();
  }
});

test('security: nothing is served or written from a path in the request', async () => {
  const s = await serve();
  try {
    await s.api('POST', '/graphql', answerBody({ target: 'note:no-sms', verdict: 'accept' }));
    const host = { Host: `127.0.0.1:${s.port}`};
    for (const p of ['/../spec/solution-spec.draft.yaml', '/%2e%2e/review/presentation.yaml', '/api/../review/answers.yaml', '/review/answers.yaml', '/spec/solution-spec.draft.yaml', '//api/state', '/api/state/../../spec', '/index.html', '/..%5c..%5cspec%5csolution-spec.draft.yaml', `/../../../../Windows/win.ini`]) {
      const r = await raw({ port: s.port, path: p, headers: host });
      assert.equal(r.status, 404, p);
      assert.doesNotMatch(r.body, /verdict|solution:|summary:|\[fonts\]/, p);
    }
    // a target that isn't a reference is refused, and only the two files are ever written
    for (const on of ['../../etc/passwd', '..\\..\\x', 'solution-spec.components.../x', 'C:/Windows/win.ini']) {
      const a = await s.api('POST', '/graphql', answerBody({ target: `on:${on}`, comment: 'x' }));
      assert.equal(a.body.errors[0].extensions.code, 'BAD_INPUT', on);
      const q = await s.api('POST', '/graphql', askBody(`on:${on}`, 'x'));
      assert.equal(q.body.errors[0].extensions.code, 'BAD_INPUT', on);
    }
    for (const target of ['at:../answers', 'note:../../x']) {
      const r = await s.api('POST', '/graphql', answerBody({ target, verdict: 'accept', comment: 'x' }));
      assert.equal(r.body.errors[0].extensions.code, 'BAD_INPUT', target);
    }
    assert.deepEqual(readdirSync(path.join(s.dir, 'review')).sort(), ['answers.yaml', 'attention.json', 'presentation.yaml']);
  } finally {
    await s.close();
  }
});

// ---- Answers ---------------------------------------------------------------------

test('answers: each kind of target round-trips through the file and survives a restart', async () => {
  const dir = copyFixture();
  let s = await serve(dir);
  try {
    const ok = async (body) => {
      const r = await answer(s, asInput(body));
      assert.equal(r.errors, null, JSON.stringify(r.errors));
      return entry(r.data.answer);
    };
    await ok({ note: 'wording-is-a-skill', verdict: 'overrule', comment: '  Use a template.  ' });
    await ok({ note: 'billing-roadmap-owner', answer: 'The billing team.' });
    await ok({ on: 'requirements.remind.after-a-week', cases: 'reviewed', missing: ['an invoice due on a holiday', ' '] });
    // any form of reference that resolves is stored canonically
    assert.deepEqual(await ok({ on: 'solution-spec.components.send-reminders.owns', comment: 'Fine.' }), { on: 'solution-spec.components.send-reminders', comment: 'Fine.' });
    await ok({ on: 'solution-spec.connections.script-reads-billing', comment: 'c' });
    await ok({ on: 'solution-spec.constraints.existing-billing', comment: 'c' });
    await ok({ on: 'solution-spec.no-gos.taking-payment', comment: 'c' });
    await ok({ at: 'summary', comment: 'Too long.' });
    await ok({ at: 'story.whole-shape', comment: 'Good.' });
    await ok({ at: 'story.whole-shape.map-1', comment: 'Busy.' });
    await ok({ at: 'story.one-weekly-round.flow-1', comment: 'Clear.' });
    // the same target again replaces the entry; an empty one removes it
    await ok({ note: 'wording-is-a-skill', verdict: 'accept' });
    await ok({ at: 'story.one-weekly-round.flow-1', comment: '' });
    const expected = [
      { note: 'wording-is-a-skill', verdict: 'accept' },
      { note: 'billing-roadmap-owner', answer: 'The billing team.' },
      { on: 'requirements.remind.after-a-week', missing: ['an invoice due on a holiday'] },
      { on: 'solution-spec.components.send-reminders', comment: 'Fine.' },
      { on: 'solution-spec.connections.script-reads-billing', comment: 'c' },
      { on: 'solution-spec.constraints.existing-billing', comment: 'c' },
      { on: 'solution-spec.no-gos.taking-payment', comment: 'c' },
      { at: 'summary', comment: 'Too long.' },
      { at: 'story.whole-shape', comment: 'Good.' },
      { at: 'story.whole-shape.map-1', comment: 'Busy.' },
    ];
    assert.deepEqual(saidIn(s), expected);
    assert.match(readFileSync(answersFile(s), 'utf8'), /^# .*\n# Write an outcome with/);
    // the tick is in a record of its own (review-viewer v0.21.0), joined into the answer by the server
    assert.deepEqual(yamlOf(path.join(s.dir, 'review', 'ticks.yaml')).ticks, [{ on: 'requirements.remind.after-a-week', cases: 'reviewed' }]);
    // a tick sent without the page version it was made on records nothing of what was read, so the page asks again
    const shown = expected.map((e) => (e.on === 'requirements.remind.after-a-week' ? { on: e.on, cases: 'reviewed', missing: e.missing, casesChanged: 'unrecorded' } : e));
    assert.deepEqual((await state(s)).answers, shown);
    await s.close();
    s = await serve(dir);
    assert.deepEqual((await state(s)).answers, shown, 'loaded on start');
  } finally {
    await s.close();
  }
});

test('answers: what each target can hold', async () => {
  const s = await serve();
  try {
    const bad = async (body, pattern) => {
      const r = await answer(s, asInput(body));
      assert.equal(codeOf(r), 'BAD_INPUT', JSON.stringify(body));
      assert.match(r.errors[0].message, pattern);
    };
    await bad({ note: 'billing-roadmap-owner', verdict: 'accept' }, /verdict is not something an answer on a unresolved note/);
    await bad({ note: 'wording-is-a-skill', answer: 'x' }, /answer is not something/);
    await bad({ note: 'wording-is-a-skill', verdict: 'maybe' }, /accept or overrule/);
    await bad({ on: 'solution-spec.components.send-reminders', cases: 'reviewed' }, /cases is not something an answer on a component/);
    await bad({ on: 'requirements.remind.after-a-week', cases: 'done' }, /cases can only be reviewed/);
    await bad({ at: 'story.whole-shape.map-1', verdict: 'accept' }, /verdict is not something an answer on part of the walkthrough/);
    await bad({ note: 'gone', verdict: 'accept' }, /there is no note "gone"/);
    await bad({ on: 'requirements.remind', comment: 'x' }, /is not a component, requirement/);
    await bad({ on: 'solution-spec.components.gone', comment: 'x' }, /there is no component "gone"/);
    await bad({ at: 'story.nowhere', comment: 'x' }, /no part of the walkthrough/);
    await bad({ target: 'nothing:x', comment: 'x' }, /target/);
    assert.ok(!existsSync(answersFile(s)));
  } finally {
    await s.close();
  }
});

test('answers: entries for things that no longer exist are kept and reported', async () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'answers.yaml'), 'answers:\n  - note: gone-note\n    verdict: accept\n  - on: solution-spec.components.gone\n    comment: old\n  - note: no-sms\n    answer: wrong field for a left-out note\n');
  const s = await serve(dir);
  try {
    const st = await state(s);
    assert.deepEqual(st.stale.answers.map((x) => x.reason), ['there is no note "gone-note"', 'solution-spec.components.gone: there is no component "gone"', 'answer is not something an answer on a left-out note can hold (it can hold verdict, comment)']);
    assert.ok(s.log.some((l) => /answers\.yaml: kept an entry .*gone-note/.test(l)));
    await answer(s, { target: 'note:wording-is-a-skill', verdict: 'accept' });
    const kept = yamlOf(answersFile(s)).answers;
    assert.equal(kept.length, 4);
    assert.deepEqual(kept[0], { note: 'gone-note', verdict: 'accept' });
    // and a new valid answer for the same note replaces the misfit
    await answer(s, { target: 'note:no-sms', verdict: 'accept' });
    assert.deepEqual(saidIn(s)[2], { note: 'no-sms', verdict: 'accept' });
  } finally {
    await s.close();
  }
});

test('answers: a file that is not YAML stops the server from starting rather than being overwritten', async () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'answers.yaml'), 'answers: [unclosed\n');
  await assert.rejects(() => startServer(dir, { out: () => {}, log: () => {} }), /Cannot parse .*answers\.yaml/);
  assert.equal(readFileSync(path.join(dir, 'review', 'answers.yaml'), 'utf8'), 'answers: [unclosed\n');
});

// ---- Questions ---------------------------------------------------------------------

test('questions: stored as open, and one QUESTION line each on stdout', async () => {
  const s = await serve();
  try {
    const ask = async (body) => {
      const r = await askAbout(s, asInput({ ...body, text: undefined }).target, body.text);
      assert.equal(r.errors, null, JSON.stringify(r.errors));
      return JSON.parse(s.out.at(-1).replace(/^QUESTION /, ''));
    };
    assert.deepEqual(await ask({ on: 'solution-spec.components.write-reminder', text: 'Why a skill?' }), { id: 'q1', on: 'solution-spec.components.write-reminder', name: 'write-reminder', text: 'Why a skill?' });
    assert.deepEqual(await ask({ note: 'wording-is-a-skill', text: 'Is tone really per client?' }), { id: 'q2', note: 'wording-is-a-skill', kind: 'choice', about: 'solution-spec.components.write-reminder', name: 'The wording is a skill rather than a template in the script, so tone can be j...', text: 'Is tone really per client?' });
    assert.deepEqual(await ask({ at: 'story.one-weekly-round.flow-1', text: 'Who starts it?\nOn Mondays?' }), { id: 'q3', at: 'story.one-weekly-round.flow-1', section: 'One weekly round', block: 'flow', name: 'One weekly round.', text: 'Who starts it?\nOn Mondays?' });
    assert.deepEqual(await ask({ at: 'story.the-problem', text: 'x' }), { id: 'q4', at: 'story.the-problem', section: 'The problem', name: 'The problem', text: 'x' });
    const lines = s.out.filter((l) => l.startsWith('QUESTION '));
    assert.equal(lines.length, 4);
    for (const l of lines) assert.doesNotMatch(l, /\n/, 'one line each');
    const qs = yamlOf(questionsFile(s)).questions;
    assert.deepEqual(qs.map((q) => [q.id, q.status]), [['q1', 'open'], ['q2', 'open'], ['q3', 'open'], ['q4', 'open']]);
    assert.match(qs[0].asked, /^\d{4}-\d\d-\d\dT/);
    assert.equal(codeOf(await askAbout(s, 'on:solution-spec.components.write-reminder', '  ')), 'BAD_INPUT');
    assert.equal(s.out.filter((l) => l.startsWith('QUESTION ')).length, 4, 'a refused question prints nothing');
  } finally {
    await s.close();
  }
});

test('the reply command writes the reply, and the running server pushes it to the page', async () => {
  const s = await serve();
  try {
    await askAbout(s, 'on:solution-spec.components.write-reminder', 'Why a skill?');
    await askAbout(s, 'at:summary', 'Shorter?');
    const got = events(s, (e) => e.event === 'state' && e.data.questions[0].status === 'answered');
    await connected();
    const r = spawnSync(process.execPath, [SCRIPT, 'reply', s.dir, 'q1', '--text', 'Because tone needs judgement; see {solution-spec.components.send-reminders} and `tone`.'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const seen = await got;
    const q = seen.at(-1).data.questions[0];
    assert.equal(q.reply, 'Because tone needs judgement; see {solution-spec.components.send-reminders} and `tone`.');
    assert.match(treeHtml(q.replyTree), /<a class="ref" href="#component-send-reminders"[^>]*><code>send-reminders<\/code><\/a>/);
    assert.match(treeHtml(q.replyTree), /<code>tone<\/code>/);
    assert.equal(seen.at(-1).data.questions[1].status, 'open', 'the other still waits');
    const file = yamlOf(questionsFile(s)).questions[0];
    assert.equal(file.status, 'answered');
    assert.match(file.replied, /^\d{4}-/);
    // --file, and the errors
    const f = path.join(s.dir, 'reply.txt');
    writeFileSync(f, 'From a file.\n\nTwo paragraphs.\n');
    assert.equal(spawnSync(process.execPath, [SCRIPT, 'reply', s.dir, 'q2', '--file', f]).status, 0);
    assert.equal(yamlOf(questionsFile(s)).questions[1].reply, 'From a file.\n\nTwo paragraphs.');
    const unknown = spawnSync(process.execPath, [SCRIPT, 'reply', s.dir, 'q9', '--text', 'x'], { encoding: 'utf8' });
    assert.equal(unknown.status, 1);
    assert.match(unknown.stderr, /no question q9/);
    assert.equal(spawnSync(process.execPath, [SCRIPT, 'reply', s.dir, 'q1']).status, 2, 'needs --text or --file');
    // a question asked after a reply keeps the reply (the server re-reads the file)
    await askAbout(s, 'at:summary', 'Third.');
    assert.deepEqual(yamlOf(questionsFile(s)).questions.map((x) => [x.id, x.status]), [['q1', 'answered'], ['q2', 'answered'], ['q3', 'open']]);
  } finally {
    await s.close();
  }
});

// ---- Live reload -------------------------------------------------------------------

test('reload: a change in spec/ or to the presentation sends one reload event', async () => {
  const s = await serve();
  try {
    let got = events(s, (e) => e.event === 'reload');
    await connected();
    const spec = path.join(s.dir, 'spec', 'solution-spec.draft.yaml');
    writeFileSync(spec, readFileSync(spec, 'utf8') + '\n');
    await got;
    got = events(s, (e) => e.event === 'reload');
    await connected();
    const req = path.join(s.dir, 'spec', 'requirements', 'remind', 'after-a-week.feature');
    writeFileSync(req, readFileSync(req, 'utf8') + '\n');
    await got;
    got = events(s, (e) => e.event === 'reload');
    await connected();
    writeFileSync(path.join(s.dir, 'review', 'presentation.draft.yaml'), readFileSync(path.join(s.dir, 'review', 'presentation.yaml'), 'utf8'));
    await got;
    // several saves at once are one reload
    const burst = [];
    const stop = events(s, (e) => { burst.push(e); return false; }, 900).catch(() => {});
    await connected();
    for (let i = 0; i < 5; i++) writeFileSync(spec, readFileSync(spec, 'utf8') + '\n');
    await stop;
    assert.equal(burst.filter((e) => e.event === 'reload').length, 1);
  } finally {
    await s.close();
  }
});

test('reload: a render error shows an error page that also reloads, and fixing it reloads again', async () => {
  const s = await serve();
  try {
    const spec = path.join(s.dir, 'spec', 'solution-spec.draft.yaml');
    const good = readFileSync(spec, 'utf8');
    let got = events(s, (e) => e.event === 'reload');
    await connected();
    writeFileSync(spec, 'solution: [unclosed\n');
    await got;
    const r = await fetch(s.url);
    assert.equal(r.status, 500);
    const page = await r.text();
    assert.match(page, /can’t be rendered/);
    assert.match(page, /Cannot parse the solution spec/);
    assert.match(page, /window\.REVIEW_SERVER = \{"error":true,/);
    assert.equal(codeOf(await query(s, REVIEW)), 'UNAVAILABLE');
    assert.equal(codeOf(await answer(s, { target: 'note:no-sms', verdict: 'accept' })), 'UNAVAILABLE');
    // the stream starts with FilesChanged while the files can't be read; the fix is the one that says they can
    got = events(s, (e) => e.event === 'reload' && e.data.unreadable == null);
    await connected();
    writeFileSync(spec, good);
    await got;
    assert.equal((await fetch(s.url)).status, 200);
  } finally {
    await s.close();
  }
});

test('state events: an answer from one browser reaches another', async () => {
  const s = await serve();
  try {
    const got = events(s, (e) => e.event === 'state' && e.data.answers.length === 1);
    await connected();
    await answer(s, { target: 'note:no-sms', verdict: 'accept' });
    const st = (await got).at(-1).data;
    assert.deepEqual(st.answers, [{ note: 'no-sms', verdict: 'accept' }]);
    assert.equal(st.notes.length, 11);
    assert.ok(st.walkthrough.some((w) => w.at === 'story.whole-shape.map-1' && w.dom === 's2-b1'));
    assert.ok(st.items.some((i) => i.on === 'requirements.remind.after-a-week' && i.dom === 'requirement-remind.after-a-week'));
    // the plan's version, which a page compares after reconnecting, changes only with the plan
    assert.match(st.version, /^[\w-]{16}$/);
    const again = await state(s);
    assert.equal(again.version, st.version, 'an answer does not change it');
    const pres = path.join(s.dir, 'review', 'presentation.yaml');
    const got2 = events(s, (e) => e.event === 'reload');
    await connected();
    writeFileSync(pres, readFileSync(pres, 'utf8').replace('title: Build order', 'title: Build order, again'));
    await got2;
    assert.notEqual((await state(s)).version, st.version);
  } finally {
    await s.close();
  }
});

// ---- As a process ------------------------------------------------------------------

function startProcess(dir) {
  const child = spawn(process.execPath, [SCRIPT, dir], { stdio: ['pipe', 'pipe', 'pipe'] });
  let stdout = '';
  const lines = [];
  const waiters = [];
  child.stdout.on('data', (c) => {
    stdout += c;
    let i;
    while ((i = stdout.indexOf('\n')) >= 0) {
      lines.push(stdout.slice(0, i).replace(/\r$/, ''));
      stdout = stdout.slice(i + 1);
      for (const w of waiters.splice(0)) w();
    }
  });
  child.stderr.resume();
  const line = async (re) => {
    for (let t = 0; t < 100; t++) {
      const l = lines.find((x) => re.test(x));
      if (l) return l;
      await new Promise((r) => { waiters.push(r); setTimeout(r, 100); });
    }
    throw new Error(`no line like ${re}; got ${JSON.stringify(lines)}`);
  };
  const exited = new Promise((r) => child.on('exit', (code) => r(code)));
  return { child, lines, line, exited };
}

test('as a process: prints the URL, then a QUESTION line, and stops when stdin closes', async () => {
  const dir = copyFixture();
  const p = startProcess(dir);
  try {
    const first = await p.line(/^SERVING /);
    assert.equal(p.lines[0], first, 'the URL is the first line');
    const url = new URL(first.slice('SERVING '.length));
    assert.match(url.pathname, /^\/[a-z0-9-]+\/$/, 'the plan by its path');
    const r = await fetch(new URL('graphql', url), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: askBody('on:solution-spec.components.write-reminder', 'Why?') });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).errors, undefined);
    const q = await p.line(/^QUESTION /);
    assert.deepEqual(JSON.parse(q.slice(9)), { id: 'q1', on: 'solution-spec.components.write-reminder', name: 'write-reminder', text: 'Why?' });
    assert.deepEqual(p.lines.filter((l) => l).map((l) => l.split(' ')[0]), ['SERVING', 'QUESTION'], 'nothing else on stdout');
    p.child.stdin.end();
    assert.equal(await p.exited, 0);
  } finally {
    p.child.kill();
  }
});

test('as a process: a bad folder or option fails at once', () => {
  const r = spawnSync(process.execPath, [SCRIPT, path.join(os.tmpdir(), 'no-such-solution-folder')], { encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /no spec\/ folder/);
  assert.equal(spawnSync(process.execPath, [SCRIPT, FIXTURE, '--port', 'x']).status, 2);
  assert.equal(spawnSync(process.execPath, [SCRIPT, FIXTURE, '--colour']).status, 2);
});
