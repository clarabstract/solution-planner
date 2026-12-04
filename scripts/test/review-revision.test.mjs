// A revision in progress: the server keeps showing the plan as it was when
// `revising` ran, until `revised`, or until the mark expires.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { parse } from 'yaml';
import { markRevised, markRevising, outcome, reply, startServer } from '../review-server.mjs';
import { MARK, SNAPSHOT, endRevision, revisionNote, revisionStatus, startRevision } from 'review-viewer/review-revision.mjs';
import { turnMessage } from 'review-viewer/warm-claude-code.mjs';
import adapter from '../review-adapter.mjs';
import { FIXTURE } from './helpers.mjs';

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'review-revision-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}

async function serve(dir = copyFixture(), opts = {}) {
  const log = [];
  const s = await startServer(dir, { out: () => {}, log: (l) => log.push(l), revisionPollMs: 50, ...opts });
  const base = `http://127.0.0.1:${s.port}`;
  const api = async (method, p, body) => {
    const r = await fetch(base + p, {
      method,
      headers: { 'X-Review-Token': s.token, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const page = async () => (await fetch(s.url)).text();
  return { ...s, dir, log, api, page };
}

// Collects server-sent events until `until` matches one.
function events(s, until, ms = 4000) {
  let ready;
  const opened = new Promise((r) => { ready = r; });
  const done = new Promise((resolve, reject) => {
    const seen = [];
    const req = http.get({ host: '127.0.0.1', port: s.port, path: '/api/events', headers: { 'X-Review-Token': s.token } }, (res) => {
      ready();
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
          seen.push({ event: ev, data: data ? JSON.parse(data) : null });
          if (until(seen.at(-1))) {
            clearTimeout(timer);
            req.destroy();
            resolve(seen);
          }
        }
      });
    });
    req.on('error', () => {});
    const timer = setTimeout(() => { req.destroy(); reject(new Error(`timed out; saw ${JSON.stringify(seen.map((e) => e.event))}`)); }, ms);
  });
  return { opened, done };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const pres = (dir) => path.join(dir, 'review', 'presentation.yaml');
const retitle = (dir, to) => writeFileSync(pres(dir), readFileSync(pres(dir), 'utf8').replace('title: Build order', `title: ${to}`));
const reqFile = (dir, group, name) => path.join(dir, 'spec', 'requirements', group, `${name}.feature`);
const NEW_REQ = 'Feature: A new requirement\n  Something the revision adds.\n\n  Scenario: it happens\n    Given a thing\n    Then it happens\n';
const hasItem = (st, on) => st.items.some((i) => i.on === on);

test('hold: the page and its state stay at the version from before the revision, with the banner', async () => {
  const s = await serve();
  try {
    const before = (await s.api('GET', '/api/state')).body;
    assert.equal(before.revision, null);
    const { opened, done } = events(s, (e) => e.event === 'state' && e.data.revision?.status === 'holding');
    await opened;
    startRevision(s.dir, adapter);
    await done; // the open page learns of it without a reload, and shows the banner
    retitle(s.dir, 'Half-edited order');
    await wait(400);
    const held = (await s.api('GET', '/api/state')).body;
    assert.equal(held.version, before.version);
    assert.equal(held.revision.status, 'holding');
    const html = await s.page();
    assert.match(html, /Build order/);
    assert.doesNotMatch(html, /Half-edited order/);
    // the copy holds the page's files and nothing private
    const copied = readdirSync(path.join(s.dir, 'review', SNAPSHOT, 'review'));
    assert.deepEqual(copied.sort(), ['attention.json', 'presentation.yaml']);
    assert.equal(existsSync(path.join(s.dir, 'review', SNAPSHOT, 'review', 'server-token')), false);
  } finally {
    await s.close();
  }
});

test('save during hold: checked against the held version, so a target the files have just lost still takes it', async () => {
  const s = await serve();
  try {
    startRevision(s.dir, adapter);
    // mid-edit: the note and a requirement file are gone from the files
    writeFileSync(pres(s.dir), readFileSync(pres(s.dir), 'utf8').replace('key: no-sms', 'key: no-sms-renamed'));
    unlinkSync(reqFile(s.dir, 'report', 'what-went-out'));
    await wait(300);
    const a = await s.api('POST', '/api/answer', { note: 'no-sms', verdict: 'overrule', comment: 'keep it' });
    assert.equal(a.status, 200, JSON.stringify(a.body));
    const q = await s.api('POST', '/api/question', { on: 'requirements.report.what-went-out', text: 'Still needed?' });
    assert.equal(q.status, 200, JSON.stringify(q.body));
    // a target only the half-edited files have is not in the held version
    assert.equal((await s.api('POST', '/api/answer', { note: 'no-sms-renamed', verdict: 'accept' })).status, 400);
    const st = (await s.api('GET', '/api/state')).body;
    assert.deepEqual(st.stale.answers, []);
    // outcomes written meanwhile show up at once
    outcome(s.dir, { note: 'no-sms' }, 'Kept, as you asked.');
    await wait(400);
    const after = (await s.api('GET', '/api/state')).body;
    assert.match(after.answers.find((x) => x.note === 'no-sms').outcomeHtml, /Kept, as you asked/);
  } finally {
    await s.close();
  }
});

test('restart during hold: a new server, and a page loaded then, still show the held version', async () => {
  const dir = copyFixture();
  const s1 = await serve(dir);
  const v0 = (await s1.api('GET', '/api/state')).body.version;
  startRevision(dir, adapter);
  retitle(dir, 'Half-edited order');
  await s1.close();
  const s2 = await serve(dir);
  try {
    const st = (await s2.api('GET', '/api/state')).body;
    assert.equal(st.version, v0);
    assert.equal(st.revision.status, 'holding');
    assert.doesNotMatch(await s2.page(), /Half-edited order/);
    assert.ok(s2.log.some((l) => /Revision in progress/.test(l)));
  } finally {
    await s2.close();
  }
});

test('new and deleted requirement files during hold show only once it ends; the end sends the usual reload', async () => {
  const s = await serve();
  try {
    const v0 = (await s.api('GET', '/api/state')).body.version;
    startRevision(s.dir, adapter);
    unlinkSync(reqFile(s.dir, 'report', 'what-went-out'));
    writeFileSync(reqFile(s.dir, 'report', 'new-thing'), NEW_REQ);
    await wait(300);
    const held = (await s.api('GET', '/api/state')).body;
    assert.ok(hasItem(held, 'requirements.report.what-went-out'));
    assert.ok(!hasItem(held, 'requirements.report.new-thing'));
    assert.doesNotMatch(await s.page(), /A new requirement/);
    // the changes view is the held version's too
    const sources = (await s.api('GET', '/api/changes/sources')).body;
    assert.ok(sources.sources.some((x) => x.id === 'draft'));

    const { opened, done } = events(s, (e) => e.event === 'reload');
    await opened;
    assert.equal(markRevised(s.dir, { err: () => {} }), 0);
    await done;
    const now = (await s.api('GET', '/api/state')).body;
    assert.notEqual(now.version, v0); // the page compares, and says "The plan has changed."
    assert.ok(!hasItem(now, 'requirements.report.what-went-out'));
    assert.ok(hasItem(now, 'requirements.report.new-thing'));
    assert.equal(now.revision.status, 'finished');
    assert.ok(Array.isArray(now.revision.newChecks));
    assert.equal(existsSync(path.join(s.dir, 'review', MARK)), false);
    assert.equal(existsSync(path.join(s.dir, 'review', SNAPSHOT)), false);
  } finally {
    await s.close();
  }
});

test('end with new check results: the state lists only the ones the held version did not have', async () => {
  const s = await serve();
  try {
    const before = (await s.api('GET', '/api/state')).body;
    startRevision(s.dir, adapter);
    await s.api('GET', '/api/state');
    // a component now names a requirement that has no file
    const spec = path.join(s.dir, 'spec', 'solution-spec.draft.yaml');
    writeFileSync(spec, readFileSync(spec, 'utf8').replace('      - requirements.remind.after-a-week', '      - requirements.remind.after-a-week\n      - requirements.remind.no-such-file'));
    endRevision(s.dir);
    await wait(400);
    const st = (await s.api('GET', '/api/state')).body;
    assert.notEqual(st.version, before.version);
    assert.equal(st.revision.status, 'finished');
    assert.equal(st.revision.newChecks.length, 1, JSON.stringify(st.revision.newChecks));
    assert.match(st.revision.newChecks[0], /no-such-file/);
  } finally {
    await s.close();
  }
});

test('broken files at end: the state says why the plan can\'t be read, and revised exits 1', async () => {
  const s = await serve();
  try {
    startRevision(s.dir, adapter);
    writeFileSync(path.join(s.dir, 'spec', 'solution-spec.draft.yaml'), 'components: [unclosed\n');
    await wait(300);
    assert.equal((await s.api('GET', '/api/state')).status, 200); // still held
    const lines = [];
    assert.equal(markRevised(s.dir, { err: (l) => lines.push(l) }), 1);
    assert.ok(lines.some((l) => /can't be read/.test(l)));
    await wait(300);
    const r = await s.api('GET', '/api/state');
    assert.equal(r.status, 503);
    assert.match(r.body.error, /can't be read/);
  } finally {
    await s.close();
  }
});

test('expiry: a forgotten mark stops holding; the page says the revision did not finish cleanly', async () => {
  const s = await serve();
  try {
    startRevision(s.dir, adapter, { minutes: 0.02 }); // 1.2 seconds
    retitle(s.dir, 'Half-edited order');
    await wait(300);
    assert.equal((await s.api('GET', '/api/state')).body.revision.status, 'holding');
    const { opened, done } = events(s, (e) => e.event === 'reload', 5000);
    await opened;
    await done;
    const st = (await s.api('GET', '/api/state')).body;
    assert.equal(st.revision.status, 'unfinished');
    assert.match(st.revision.reason, /nothing renewed it/);
    assert.match(await s.page(), /Half-edited order/);
    // revising again after expiry takes a new copy, of the files as they are now
    startRevision(s.dir, adapter);
    await wait(300);
    assert.equal((await s.api('GET', '/api/state')).body.revision.status, 'holding');
    assert.match(await s.page(), /Half-edited order/);
  } finally {
    await s.close();
  }
});

test('revising again renews the mark and keeps the copy', () => {
  const dir = copyFixture();
  const t0 = new Date(Date.now() - 20 * 60000);
  assert.equal(startRevision(dir, adapter, { now: t0 }).how, 'started');
  retitle(dir, 'Half-edited order');
  const r = startRevision(dir, adapter);
  assert.equal(r.how, 'renewed');
  assert.equal(r.status.started, t0.toISOString());
  assert.ok(Date.parse(r.status.expires) > Date.now() + 29 * 60000);
  assert.match(readFileSync(path.join(dir, 'review', SNAPSHOT, 'review', 'presentation.yaml'), 'utf8'), /title: Build order/);
  // a mark 31 minutes old has expired
  const old = new Date(Date.now() - 31 * 60000);
  endRevision(dir);
  startRevision(dir, adapter, { now: old });
  assert.equal(revisionStatus(dir).status, 'unfinished');
  endRevision(dir);
  assert.equal(revisionStatus(dir).status, 'none');
});

test('revising refuses a plan that can\'t be read, since there is no complete version to hold', () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'spec', 'solution-spec.draft.yaml'), 'components: [unclosed\n');
  const lines = [];
  assert.equal(markRevising(dir, undefined, { err: (l) => lines.push(l) }), 1);
  assert.match(lines[0], /^Not marked/);
  assert.equal(revisionStatus(dir).status, 'none');
});

test('answerers are pointed at the held version while it holds', () => {
  const dir = copyFixture();
  assert.equal(revisionNote(dir, adapter), null);
  startRevision(dir, adapter);
  const note = revisionNote(dir, adapter);
  assert.match(note, /revising-snapshot/);
  assert.match(turnMessage({ question: '{}', nonce: 'n', first: false, dir, adapter }), /revising-snapshot/);
  // a proposal with a reply is checked against the held version too
  writeFileSync(pres(dir), readFileSync(pres(dir), 'utf8').replace('key: no-sms', 'key: no-sms-renamed'));
  writeFileSync(path.join(dir, 'review', 'questions.yaml'), 'questions:\n  - id: q1\n    note: no-sms\n    text: Why?\n    asked: 2026-11-28T00:00:00.000Z\n    status: open\n');
  const { question } = reply(dir, 'q1', 'Because.', { proposal: { verdict: 'accept' } });
  assert.equal(question.proposal.note, 'no-sms');
  assert.equal(parse(readFileSync(path.join(dir, 'review', 'questions.yaml'), 'utf8')).questions[0].status, 'answered');
  endRevision(dir);
  assert.equal(revisionNote(dir, adapter), null);
});
