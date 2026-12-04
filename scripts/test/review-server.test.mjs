// The review server, against a real server on port 0 and a temp copy of the
// fixture.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { render } from '../render-review.mjs';
import { MAX_BODY, startServer } from '../review-server.mjs';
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
  const headers = { 'X-Review-Token': s.token };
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

// Collects server-sent events until `until` matches one or the time runs out.
function events(s, until, ms = 4000) {
  return new Promise((resolve, reject) => {
    const seen = [];
    const req = http.get({ host: '127.0.0.1', port: s.port, path: '/api/events', headers: { 'X-Review-Token': s.token } }, (res) => {
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const chunk = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = /^event: (.*)$/m.exec(chunk)?.[1];
          if (!ev) continue;
          const data = /^data: (.*)$/m.exec(chunk)?.[1];
          const e = { event: ev, data: data ? JSON.parse(data) : null };
          seen.push(e);
          if (until(e)) {
            clearTimeout(timer);
            req.destroy();
            resolve(seen);
          }
        }
      });
    });
    req.on('error', () => {});
    const timer = setTimeout(() => {
      req.destroy();
      reject(new Error(`timed out; saw ${JSON.stringify(seen.map((e) => e.event))}`));
    }, ms);
    events.ready = new Promise((r) => req.on('response', r));
  });
}
const connected = async () => {
  await events.ready;
  await new Promise((r) => setTimeout(r, 100));
};

const answersFile = (s) => path.join(s.dir, 'review', 'answers.yaml');
const questionsFile = (s) => path.join(s.dir, 'review', 'questions.yaml');
const yamlOf = (f) => parse(readFileSync(f, 'utf8'));

// ---- The page ------------------------------------------------------------------

test('GET / renders the page fresh, with the client; the static export has none of it', async () => {
  const s = await serve();
  try {
    const r = await fetch(s.url);
    assert.equal(r.status, 200);
    const html = await r.text();
    assert.match(html, /window\.REVIEW_SERVER/);
    assert.match(html, /X-Review-Token/);
    assert.match(html, /data-note="wording-is-a-skill"/);
    assert.equal(s.out[0], `SERVING ${s.url}`);
    assert.match(s.url, /^http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]{20,}$/);
    const fixed = render(s.dir).html;
    assert.doesNotMatch(fixed, /REVIEW_SERVER|reviewServer|X-Review-Token/);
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
  return import('../page.mjs').then(({ renderPage: rp }) => {
    assert.equal(rp(r1.model), rp(r1.model));
  });
});

// ---- Locked down ---------------------------------------------------------------

test('security: a Host other than 127.0.0.1 or localhost on this port is refused, token or not', async () => {
  const s = await serve();
  try {
    for (const host of [`evil.example:${s.port}`, `127.0.0.1.nip.io:${s.port}`, `127.0.0.1:${s.port + 1}`, '127.0.0.1', `[::1]:${s.port}`]) {
      const r = await raw({ port: s.port, path: `/?token=${s.token}`, headers: { Host: host } });
      assert.equal(r.status, 421, host);
      assert.doesNotMatch(r.body, /<html/);
    }
    // Node's parser refuses an HTTP/1.1 request with no Host itself (400)
    const none = await raw({ port: s.port, path: `/?token=${s.token}` });
    assert.ok([400, 421].includes(none.status), `no Host at all: ${none.status}`);
    for (const host of [`127.0.0.1:${s.port}`, `localhost:${s.port}`]) {
      assert.equal((await raw({ port: s.port, path: `/?token=${s.token}`, headers: { Host: host } })).status, 200, host);
    }
  } finally {
    await s.close();
  }
});

test('security: --allow-host lets a forwarding proxy\'s hostname through, and nothing else; the token is still needed', async () => {
  const s = await serve(copyFixture(), { allowHosts: ['review.example.net'] });
  try {
    assert.ok(s.log.some((l) => /Also answering to review\.example\.net/.test(l)), 'printed at start-up');
    const get = (host, withToken = true) => raw({ port: s.port, path: withToken ? `/?token=${s.token}` : '/', headers: { Host: host } });
    assert.equal((await get('review.example.net')).status, 200);
    assert.equal((await get('Review.Example.Net:443')).status, 200, 'any port, any case');
    for (const host of ['evil.example', 'review.example.net.evil.example', 'xreview.example.net', 'review.example.net:443:1', 'example.net']) {
      assert.equal((await get(host)).status, 421, host);
    }
    assert.equal((await get('review.example.net', false)).status, 403, 'an allowed host without the token');
    const post = (origin, token = s.token) => raw({ port: s.port, method: 'POST', path: '/api/answer', headers: { Host: 'review.example.net', Origin: origin, 'Content-Type': 'application/json', 'X-Review-Token': token }, body: JSON.stringify({ note: 'no-sms', verdict: 'accept' }) });
    assert.equal((await post('https://review.example.net')).status, 200);
    assert.equal((await post('http://review.example.net')).status, 403, 'only https from the proxy');
    assert.equal((await post('https://evil.example')).status, 403);
    assert.equal((await post('https://review.example.net', 'wrong')).status, 403);
  } finally {
    await s.close();
  }
  await assert.rejects(() => startServer(copyFixture(), { allowHosts: ['http://x/'], out: () => {}, log: () => {} }), /takes a hostname/);
});

test('security: the token is needed on every request, in the URL only for the page', async () => {
  const s = await serve();
  try {
    assert.equal((await fetch(s.base + '/')).status, 403);
    assert.equal((await fetch(s.base + '/?token=wrong')).status, 403);
    assert.equal((await fetch(`${s.base}/?token=${s.token}x`)).status, 403);
    assert.equal((await fetch(`${s.base}/api/state?token=${s.token}`)).status, 403, 'not in the URL for the API');
    assert.equal((await fetch(s.base + '/api/state')).status, 403);
    assert.equal((await fetch(s.base + '/api/events')).status, 403);
    assert.equal((await fetch(s.base + '/api/state', { headers: s.headers })).status, 200);
    assert.equal((await fetch(s.base + '/nope')).status, 403, 'even an unknown path asks for the token first');
  } finally {
    await s.close();
  }
});

test('security: a cross-origin POST without the token writes nothing', async () => {
  const s = await serve();
  try {
    const body = JSON.stringify({ note: 'no-sms', verdict: 'overrule' });
    for (const type of ['application/json', 'text/plain']) {
      const r = await raw({ port: s.port, method: 'POST', path: '/api/answer', headers: { Host: `127.0.0.1:${s.port}`, Origin: 'http://evil.example', 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }, body });
      assert.equal(r.status, 403);
    }
    // and with the token but from another origin, also refused
    const r = await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'overrule' }, { Origin: 'http://evil.example' });
    assert.equal(r.status, 403);
    // a same-origin one is fine
    assert.equal((await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'accept' }, { Origin: `http://localhost:${s.port}` })).status, 200);
    assert.deepEqual(yamlOf(answersFile(s)).answers, [{ note: 'no-sms', verdict: 'accept' }]);
  } finally {
    await s.close();
  }
});

test('security: a write must be JSON; no CORS headers anywhere; OPTIONS is not answered with any', async () => {
  const s = await serve();
  try {
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data; boundary=x', 'application/jsonx']) {
      const r = await s.api('POST', '/api/answer', JSON.stringify({ note: 'no-sms', verdict: 'accept' }), { 'Content-Type': type });
      assert.equal(r.status, 415, type);
    }
    assert.equal((await s.api('POST', '/api/answer', '{not json')).status, 400);
    assert.ok(!existsSync(answersFile(s)));
    const opt = await raw({ port: s.port, method: 'OPTIONS', path: '/api/answer', headers: { Host: `127.0.0.1:${s.port}`, Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST', 'X-Review-Token': s.token } });
    assert.equal(opt.status, 405);
    const all = [opt, await raw({ port: s.port, path: `/?token=${s.token}`, headers: { Host: `127.0.0.1:${s.port}`, Origin: 'http://evil.example' } })];
    all.push(await raw({ port: s.port, path: '/api/state', headers: { Host: `127.0.0.1:${s.port}`, 'X-Review-Token': s.token } }));
    for (const r of all) assert.deepEqual(Object.keys(r.headers).filter((h) => h.startsWith('access-control')), []);
    assert.match(all[1].headers['content-security-policy'], /frame-ancestors 'none'/);
    assert.equal(all[1].headers['referrer-policy'], 'no-referrer');
  } finally {
    await s.close();
  }
});

test('security: a body over 64 KB is refused, by its length or as it streams', async () => {
  const s = await serve();
  try {
    const big = JSON.stringify({ note: 'no-sms', verdict: 'accept', comment: 'x'.repeat(MAX_BODY) });
    const r1 = await s.api('POST', '/api/answer', big);
    assert.equal(r1.status, 413);
    // chunked, with no length up front
    const r2 = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: s.port, method: 'POST', path: '/api/question', headers: { 'X-Review-Token': s.token, 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', () => resolve('reset'));
      const chunk = 'x'.repeat(16 * 1024);
      for (let i = 0; i < 8; i++) req.write(chunk);
      req.end();
    });
    assert.equal(r2, 413);
    assert.ok(!existsSync(answersFile(s)));
    assert.ok(!existsSync(questionsFile(s)));
    // just under the cap is fine
    const ok = await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'accept', comment: 'y'.repeat(7000) });
    assert.equal(ok.status, 200);
  } finally {
    await s.close();
  }
});

test('security: nothing is served or written from a path in the request', async () => {
  const s = await serve();
  try {
    await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'accept' });
    const host = { Host: `127.0.0.1:${s.port}`, 'X-Review-Token': s.token };
    for (const p of ['/../spec/solution-spec.draft.yaml', '/%2e%2e/review/presentation.yaml', '/api/../review/answers.yaml', '/review/answers.yaml', '/spec/solution-spec.draft.yaml', '//api/state', '/api/state/../../spec', '/index.html', '/..%5c..%5cspec%5csolution-spec.draft.yaml', `/../../../../Windows/win.ini`]) {
      const r = await raw({ port: s.port, path: p, headers: host });
      assert.equal(r.status, 404, p);
      assert.doesNotMatch(r.body, /verdict|solution:|summary:|\[fonts\]/, p);
    }
    // a target that isn't a reference is refused, and only the two files are ever written
    for (const on of ['../../etc/passwd', '..\\..\\x', 'solution-spec.components.../x', 'C:/Windows/win.ini']) {
      assert.equal((await s.api('POST', '/api/answer', { on, comment: 'x' })).status, 400, on);
      assert.equal((await s.api('POST', '/api/question', { on, text: 'x' })).status, 400, on);
    }
    assert.equal((await s.api('POST', '/api/answer', { at: '../answers', comment: 'x' })).status, 400);
    assert.equal((await s.api('POST', '/api/answer', { note: '../../x', verdict: 'accept' })).status, 400);
    assert.deepEqual(readdirSync(path.join(s.dir, 'review')).sort(), ['answers.yaml', 'attention.json', 'presentation.yaml', 'server-token', 'server.json']);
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
      const r = await s.api('POST', '/api/answer', body);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      return r.body.entry;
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
      { on: 'requirements.remind.after-a-week', cases: 'reviewed', missing: ['an invoice due on a holiday'] },
      { on: 'solution-spec.components.send-reminders', comment: 'Fine.' },
      { on: 'solution-spec.connections.script-reads-billing', comment: 'c' },
      { on: 'solution-spec.constraints.existing-billing', comment: 'c' },
      { on: 'solution-spec.no-gos.taking-payment', comment: 'c' },
      { at: 'summary', comment: 'Too long.' },
      { at: 'story.whole-shape', comment: 'Good.' },
      { at: 'story.whole-shape.map-1', comment: 'Busy.' },
    ];
    assert.deepEqual(yamlOf(answersFile(s)).answers, expected);
    assert.match(readFileSync(answersFile(s), 'utf8'), /^# .*\n# Working file: the planner applies it and deletes it/);
    // a tick sent without the page version it was made on records nothing of what was read, so the page asks again
    const shown = expected.map((e) => (e.cases ? { ...e, casesChanged: 'unrecorded' } : e));
    assert.deepEqual((await s.api('GET', '/api/state')).body.answers, shown);
    await s.close();
    s = await serve(dir);
    assert.deepEqual((await s.api('GET', '/api/state')).body.answers, shown, 'loaded on start');
  } finally {
    await s.close();
  }
});

test('answers: what each target can hold', async () => {
  const s = await serve();
  try {
    const bad = async (body, pattern) => {
      const r = await s.api('POST', '/api/answer', body);
      assert.equal(r.status, 400, JSON.stringify(body));
      assert.match(r.body.error, pattern);
    };
    await bad({ note: 'billing-roadmap-owner', verdict: 'accept' }, /verdict is not something an answer on a unresolved note/);
    await bad({ note: 'wording-is-a-skill', answer: 'x' }, /answer is not something/);
    await bad({ note: 'wording-is-a-skill', verdict: 'maybe' }, /accept or overrule/);
    await bad({ on: 'solution-spec.components.send-reminders', cases: 'reviewed' }, /cases is not something an answer on a component/);
    await bad({ on: 'requirements.remind.after-a-week', cases: 'done' }, /cases can only be reviewed/);
    await bad({ on: 'requirements.remind.after-a-week', missing: 'one' }, /missing must be a list/);
    await bad({ at: 'story.whole-shape.map-1', verdict: 'accept' }, /verdict is not something an answer on part of the walkthrough/);
    await bad({ note: 'gone', verdict: 'accept' }, /there is no note "gone"/);
    await bad({ on: 'requirements.remind', comment: 'x' }, /is not a component, requirement/);
    await bad({ on: 'solution-spec.components.gone', comment: 'x' }, /there is no component "gone"/);
    await bad({ at: 'story.nowhere', comment: 'x' }, /no part of the walkthrough/);
    await bad({ note: 'no-sms', on: 'solution-spec', comment: 'x' }, /exactly one of note, on, at and finding/);
    await bad({ comment: 'x' }, /exactly one of note, on, at and finding/);
    await bad(['x'], /must be a mapping/);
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
    const st = (await s.api('GET', '/api/state')).body;
    assert.deepEqual(st.stale.answers.map((x) => x.reason), ['there is no note "gone-note"', 'solution-spec.components.gone: there is no component "gone"', 'answer is not something an answer on a left-out note can hold (it can hold verdict, comment)']);
    assert.ok(s.log.some((l) => /answers\.yaml: kept an entry .*gone-note/.test(l)));
    await s.api('POST', '/api/answer', { note: 'wording-is-a-skill', verdict: 'accept' });
    const kept = yamlOf(answersFile(s)).answers;
    assert.equal(kept.length, 4);
    assert.deepEqual(kept[0], { note: 'gone-note', verdict: 'accept' });
    // and a new valid answer for the same note replaces the misfit
    await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'accept' });
    assert.deepEqual(yamlOf(answersFile(s)).answers[2], { note: 'no-sms', verdict: 'accept' });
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
      const r = await s.api('POST', '/api/question', body);
      assert.equal(r.status, 200, JSON.stringify(r.body));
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
    assert.equal((await s.api('POST', '/api/question', { on: 'solution-spec.components.write-reminder', text: '  ' })).status, 400);
    assert.equal((await s.api('POST', '/api/question', { on: 'solution-spec.components.write-reminder', text: 'x', status: 'answered' })).status, 400);
    assert.equal(s.out.filter((l) => l.startsWith('QUESTION ')).length, 4, 'a refused question prints nothing');
  } finally {
    await s.close();
  }
});

test('the reply command writes the reply, and the running server pushes it to the page', async () => {
  const s = await serve();
  try {
    await s.api('POST', '/api/question', { on: 'solution-spec.components.write-reminder', text: 'Why a skill?' });
    await s.api('POST', '/api/question', { at: 'summary', text: 'Shorter?' });
    const got = events(s, (e) => e.event === 'state' && e.data.questions[0].status === 'answered');
    await connected();
    const r = spawnSync(process.execPath, [SCRIPT, 'reply', s.dir, 'q1', '--text', 'Because tone needs judgement; see {solution-spec.components.send-reminders} and `tone`.'], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const seen = await got;
    const q = seen.at(-1).data.questions[0];
    assert.equal(q.reply, 'Because tone needs judgement; see {solution-spec.components.send-reminders} and `tone`.');
    assert.match(q.replyHtml, /<a class="ref" href="#component-send-reminders"[^>]*><code>send-reminders<\/code><\/a>/);
    assert.match(q.replyHtml, /<code>tone<\/code>/);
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
    await s.api('POST', '/api/question', { at: 'summary', text: 'Third.' });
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
    assert.match(page, /can't be rendered/);
    assert.match(page, /Cannot parse the solution spec/);
    assert.match(page, /window\.REVIEW_SERVER = \{"error":true\}/);
    assert.equal((await s.api('GET', '/api/state')).status, 503);
    assert.equal((await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'accept' })).status, 503);
    got = events(s, (e) => e.event === 'reload');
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
    await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'accept' });
    const st = (await got).at(-1).data;
    assert.deepEqual(st.answers, [{ note: 'no-sms', verdict: 'accept' }]);
    assert.equal(st.notes.length, 11);
    assert.ok(st.walkthrough.some((w) => w.at === 'story.whole-shape.map-1' && w.dom === 's2-b1'));
    assert.ok(st.items.some((i) => i.on === 'requirements.remind.after-a-week' && i.dom === 'requirement-remind.after-a-week'));
    // the plan's version, which a page compares after reconnecting, changes only with the plan
    assert.match(st.version, /^[\w-]{16}$/);
    const again = (await s.api('GET', '/api/state')).body;
    assert.equal(again.version, st.version, 'an answer does not change it');
    const pres = path.join(s.dir, 'review', 'presentation.yaml');
    const got2 = events(s, (e) => e.event === 'reload');
    await connected();
    writeFileSync(pres, readFileSync(pres, 'utf8').replace('title: Build order', 'title: Build order, again'));
    await got2;
    assert.notEqual((await s.api('GET', '/api/state')).body.version, st.version);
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
    const token = url.searchParams.get('token');
    const r = await fetch(new URL('/api/question', url), { method: 'POST', headers: { 'X-Review-Token': token, 'Content-Type': 'application/json' }, body: JSON.stringify({ on: 'solution-spec.components.write-reminder', text: 'Why?' }) });
    assert.equal(r.status, 200);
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
