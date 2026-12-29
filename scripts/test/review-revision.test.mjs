// A revision in progress: the server keeps showing the plan as it was when
// `revising` ran, until `revised`, or until the mark expires.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { treeHtml } from './tree-html.mjs';
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { markRevised, markRevising, outcome, reply, startServer } from '../review-server.mjs';
import { MARK, SNAPSHOT, endRevision, revisionNote, revisionStatus, startRevision } from 'review-viewer/review-revision.mjs';
import { turnMessage } from 'review-viewer/warm-claude-code.mjs';
import adapter from '../review-adapter.mjs';
import { loadSolution } from '../load.mjs';
import { itemSums } from '../unrated-items.mjs';
import { FIXTURE } from './helpers.mjs';
import { query, subscribe } from './gql.mjs';

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'review-revision-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}

// rates every item and note as it reads now, the levels it has kept, as `revised` wants
function rateAll(dir) {
  const file = path.join(dir, 'review', 'attention.json');
  const was = JSON.parse(readFileSync(file, 'utf8'));
  writeFileSync(file, JSON.stringify({ ...was, items: Object.fromEntries([...itemSums(loadSolution(dir))].map(([ref, of]) => [ref, { level: was.items[ref]?.level ?? 'maybe', of }])) }));
}

async function serve(dir = copyFixture(), opts = {}) {
  const log = [];
  const s = await startServer(dir, { out: () => {}, log: (l) => log.push(l), revisionPollMs: 50, ...opts });
  const page = async () => (await fetch(s.url)).text();
  return { ...s, dir, log, page };
}

const REVIEW = `{ review {
  version
  revision { status started reason newChecks }
  items { on }
  answers { target note outcomeTree }
  stale { answers { entry reason } questions { id reason } }
} }`;
const state = async (s) => {
  const r = await query(s, REVIEW);
  assert.equal(r.errors, null, JSON.stringify(r.errors));
  return r.data.review;
};
const answer = (s, input) => query(s, 'mutation($input: AnswerInput!) { answer(input: $input) { target } }', { input });
const ask = (s, target, text) => query(s, 'mutation($target: ID!, $text: String!) { ask(target: $target, text: $text) { id } }', { target, text });
const changeSources = async (s) => {
  const r = await query(s, '{ changeSources { repo custom sources { id } } }');
  assert.equal(r.errors, null, JSON.stringify(r.errors));
  return r.data.changeSources;
};

// The events subscription: `opened` once the first event has come; `done`
// resolves with the first event that `until` matches, as { event, data }
// ('state' with the review, 'reload' for FilesChanged).
function events(s, until, ms = 4000) {
  const sub = subscribe(s, 'subscription { events { __typename ... on StateChanged { review { version revision { status reason newChecks } } } ... on FilesChanged { unreadable } } }');
  const opened = (async () => {
    const stop = Date.now() + ms;
    while (!sub.received.length && Date.now() < stop) await new Promise((r) => setTimeout(r, 10));
  })();
  const shaped = (v) => {
    const e = v.data?.events;
    return e?.__typename === 'StateChanged' ? { event: 'state', data: e.review } : { event: 'reload', data: e };
  };
  const done = sub.next((v) => until(shaped(v)), ms).then(shaped).finally(() => sub.close());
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
    const before = (await state(s));
    assert.equal(before.revision, null);
    const { opened, done } = events(s, (e) => e.event === 'state' && e.data.revision?.status === 'holding');
    await opened;
    startRevision(s.dir, adapter);
    await done; // the open page learns of it without a reload, and shows the banner
    retitle(s.dir, 'Half-edited order');
    await wait(400);
    const held = (await state(s));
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
    const a = await answer(s, { target: 'note:no-sms', verdict: 'overrule', comment: 'keep it' });
    assert.equal(a.errors, null, JSON.stringify(a.errors));
    const q = await ask(s, 'on:requirements.report.what-went-out', 'Still needed?');
    assert.equal(q.errors, null, JSON.stringify(q.errors));
    // a target only the half-edited files have is not in the held version
    assert.equal((await answer(s, { target: 'note:no-sms-renamed', verdict: 'accept' })).errors[0].extensions.code, 'BAD_INPUT');
    const st = (await state(s));
    assert.deepEqual(st.stale.answers, []);
    // outcomes written meanwhile show up at once
    outcome(s.dir, { note: 'no-sms' }, 'Kept, as you asked.');
    await wait(400);
    const after = (await state(s));
    assert.match(treeHtml(after.answers.find((x) => x.target === 'note:no-sms').outcomeTree), /Kept, as you asked/);
  } finally {
    await s.close();
  }
});

test('restart during hold: a new server, and a page loaded then, still show the held version', async () => {
  const dir = copyFixture();
  const s1 = await serve(dir);
  const v0 = (await state(s1)).version;
  startRevision(dir, adapter);
  retitle(dir, 'Half-edited order');
  await s1.close();
  const s2 = await serve(dir);
  try {
    const st = (await state(s2));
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
    const v0 = (await state(s)).version;
    startRevision(s.dir, adapter);
    unlinkSync(reqFile(s.dir, 'report', 'what-went-out'));
    writeFileSync(reqFile(s.dir, 'report', 'new-thing'), NEW_REQ);
    await wait(300);
    const held = (await state(s));
    assert.ok(hasItem(held, 'requirements.report.what-went-out'));
    assert.ok(!hasItem(held, 'requirements.report.new-thing'));
    assert.doesNotMatch(await s.page(), /A new requirement/);
    // the changes view is the held version's too
    const sources = await changeSources(s);
    assert.ok(sources.sources.some((x) => x.id === 'draft'));

    const { opened, done } = events(s, (e) => e.event === 'reload');
    await opened;
    rateAll(s.dir);
    assert.equal(markRevised(s.dir, { err: () => {} }), 0);
    await done;
    const now = (await state(s));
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
    const before = (await state(s));
    startRevision(s.dir, adapter);
    await state(s);
    // a component now names a requirement that has no file
    const spec = path.join(s.dir, 'spec', 'solution-spec.draft.yaml');
    writeFileSync(spec, readFileSync(spec, 'utf8').replace('      - requirements.remind.after-a-week', '      - requirements.remind.after-a-week\n      - requirements.remind.no-such-file'));
    endRevision(s.dir);
    await wait(400);
    const st = (await state(s));
    assert.notEqual(st.version, before.version);
    assert.equal(st.revision.status, 'finished');
    assert.equal(st.revision.newChecks.length, 1, JSON.stringify(st.revision.newChecks));
    assert.match(st.revision.newChecks[0], /no-such-file/);
  } finally {
    await s.close();
  }
});

test('broken files at end: revised says why the plan can\'t be read, exits 1 and leaves the version from before', async () => {
  const s = await serve();
  try {
    startRevision(s.dir, adapter);
    writeFileSync(path.join(s.dir, 'spec', 'solution-spec.draft.yaml'), 'components: [unclosed\n');
    await wait(300);
    assert.equal((await query(s, REVIEW)).errors, null); // still held
    const lines = [];
    assert.equal(markRevised(s.dir, { err: (l) => lines.push(l) }), 1);
    assert.ok(lines.some((l) => /can't be read/.test(l)));
    await wait(300);
    assert.equal((await query(s, REVIEW)).errors, null);
  } finally {
    await s.close();
  }
});

test('revised is refused, by its command too, while an item has no rating made of what it says now', async () => {
  const s = await serve();
  const held = () => existsSync(path.join(s.dir, 'review', 'revising.json'));
  const command = () => spawnSync(process.execPath, [fileURLToPath(new URL('../review-server.mjs', import.meta.url)), 'revised', s.dir], { encoding: 'utf8' });
  try {
    rateAll(s.dir);
    startRevision(s.dir, adapter);
    const spec = ['solution-spec.draft.yaml', 'solution-spec.yaml'].map((f) => path.join(s.dir, 'spec', f)).find(existsSync);
    writeFileSync(spec, readFileSync(spec, 'utf8').replace('Taking payment from within a reminder', 'Something else'));
    const r = command();
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stderr, /^Not ended: 1 of .*\n {2}solution-spec\.no-gos\.taking-payment\n$/);
    assert.ok(held());
    rateAll(s.dir);
    assert.equal(command().status, 0);
    assert.ok(!held());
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
    assert.equal((await state(s)).revision.status, 'holding');
    const { opened, done } = events(s, (e) => e.event === 'reload', 5000);
    await opened;
    await done;
    const st = (await state(s));
    assert.equal(st.revision.status, 'unfinished');
    assert.match(st.revision.reason, /nothing renewed it/);
    assert.match(await s.page(), /Half-edited order/);
    // revising again after expiry takes a new copy, of the files as they are now
    startRevision(s.dir, adapter);
    await wait(300);
    assert.equal((await state(s)).revision.status, 'holding');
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

test('a reply written during a revision names what only the new plan has, and links it once revised', async () => {
  const s = await serve();
  try {
    markRevising(s.dir);
    writeFileSync(path.join(s.dir, 'spec', 'requirements', 'remind', 'added-now.feature'), 'Feature: Added now\n  Added by the revision.\n\n  Scenario: it happens\n    Given a thing\n    Then it happens\n');
    outcome(s.dir, { on: 'requirements.remind.after-a-week' }, 'See {requirements.remind.added-now} and {name}.');
    const tree = async () => treeHtml((await state(s)).answers[0]?.outcomeTree ?? []);
    for (const stop = Date.now() + 4000; !(await tree()).includes('See') && Date.now() < stop;) await new Promise((r) => setTimeout(r, 50));
    assert.equal(await tree(), '<p>See <code>remind.added-now</code> (not on this page) and {name}.</p>');
    rateAll(s.dir);
    markRevised(s.dir);
    const until = Date.now() + 4000;
    while (!(await tree()).includes('href="#requirement-remind.added-now"') && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
    assert.match(await tree(), /<a [^>]*href="#requirement-remind\.added-now"/);
  } finally { await s.close(); }
});
