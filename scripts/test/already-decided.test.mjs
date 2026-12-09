// "Already decided, find where I said it" through the planner's adapter: a plan
// item's attention popup asks for a find-decision question, the planner's own
// reply command proposes a quote, and using it writes `told` into the plan's
// review/provenance.yaml and re-rates the item. The viewer's tests cover the
// flow on its stub; these check the planner's wiring (the rater found through
// ATTENTION_RATER_DIR, plan references as targets, the CLI's quote flags).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { proposalView, readQuestions } from 'review-viewer/review-files.mjs';
import adapter from '../review-adapter.mjs';
import { startServer } from '../review-server.mjs';
import { FIXTURE } from './helpers.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'review-server.mjs');
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
const temp = (p) => { const d = mkdtempSync(path.join(os.tmpdir(), p)); temps.push(d); return d; };

// A stand-in for the attention-rater skill, so the result doesn't hang on the
// real rule: decided yes skips, high impact reviews, else maybe.
const raterDir = temp('rater-');
mkdirSync(path.join(raterDir, 'scripts'));
writeFileSync(path.join(raterDir, 'scripts', 'rule.mjs'), `
export function rate(factors) {
  const v = (k) => (factors[k] && typeof factors[k] === 'object' ? factors[k].value : factors[k]);
  if (v('decided') === 'yes') return { level: 'skip', route: 'reviewer', step: 1 };
  return { level: v('impact') === 'high' ? 'review' : 'maybe', route: 'reviewer', step: 4 };
}
`);
writeFileSync(path.join(raterDir, 'scripts', 'calibration-log.mjs'), `
export const CORRECTABLE = ['decided', 'impact', 'leverage'];
export const correctionEntry = (e) => ({ kind: 'correction', ...e });
export const logPath = ({ reviewersRoot, reviewer }) => reviewersRoot + '/' + reviewer + '/calibration.jsonl';
export const appendEntries = (file, entries) => entries.length;
`);
process.env.ATTENTION_RATER_DIR = raterDir;
// this machine's own reviewer settings never reach the tests
process.env.REVIEW_VIEWER_SETTINGS = path.join(temp('settings-'), 'none.json');
delete process.env.REVIEWERS_ROOT;
delete process.env.REVIEWER;

const ITEM = 'solution-spec.components.billing-service';
const TARGET = `on:${ITEM}`;
const factors = (impact) => ({
  decided: { value: 'no', origin: 'own', why: 'No decision recorded' },
  uncertainty: { value: 'low', why: 'Plain' },
  impact: { value: impact, why: 'Others depend on it' },
  leverage: { value: 'high', why: 'The reviewer owns it' },
});

function folder() {
  const dir = temp('decided-');
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  writeFileSync(path.join(dir, 'review', 'attention.json'), JSON.stringify({
    version: 1, reviewer: 'test', skill: 'solution-planner', scope: 'fixture', rated: '2026-12-04',
    items: {
      [ITEM]: { factors: factors('high'), specialist: null, level: 'review', route: 'reviewer', step: 4 },
      'solution-spec.components.client-directory': { factors: factors('low'), specialist: null, level: 'maybe', route: 'reviewer', step: 4 },
    },
  }));
  writeFileSync(path.join(dir, 'review', 'provenance.yaml'), `# the planner's record\n${ITEM}:\n  origin: own\nsolution-spec.components.client-directory:\n  origin: own\n`);
  return dir;
}

async function serve(dir) {
  const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  const api = async (method, p, body) => {
    const r = await fetch(`http://127.0.0.1:${s.port}${p}`, { method, headers: { 'X-Review-Token': s.token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  return { ...s, api };
}
const replyCmd = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, 'reply', dir, ...args], { encoding: 'utf8', env: process.env });
const answersOf = (dir) => {
  const f = path.join(dir, 'review', 'answers.yaml');
  return existsSync(f) ? parse(readFileSync(f, 'utf8')).answers : [];
};
const provenanceOf = (dir) => readFileSync(path.join(dir, 'review', 'provenance.yaml'), 'utf8');
const viewOf = (dir, id) => proposalView(adapter.targets(adapter.load(dir).model), answersOf(dir), readQuestions(path.join(dir, 'review')).find((q) => q.id === id));

test('a plan item rated by the stand-in rater can be corrected', async () => {
  const s = await serve(folder());
  try {
    const { body } = await s.api('GET', '/api/state');
    assert.equal(body.attention.canCorrect, true, 'the rater was found through ATTENTION_RATER_DIR');
    assert.equal(body.attention.items[TARGET].level, 'review');
  } finally {
    await s.close();
  }
});

test('a rated note gets its level from the rater, and can be corrected', async () => {
  const dir = folder();
  const file = path.join(dir, 'review', 'attention.json');
  const r = JSON.parse(readFileSync(file, 'utf8'));
  r.items['notes.week-is-seven-days'] = { factors: factors('high'), specialist: null, level: 'review', route: 'reviewer', step: 4 };
  writeFileSync(file, JSON.stringify(r));
  const s = await serve(dir);
  try {
    const target = 'note:week-is-seven-days';
    const { body } = await s.api('GET', '/api/state');
    assert.equal(body.attention.items[target].level, 'review');
    assert.equal(body.notes.find((n) => n.note === 'week-is-seven-days').level, 'high');
    const c = await s.api('POST', '/api/factors', { target, factor: 'impact', value: 'low' });
    assert.equal(c.status, 200, JSON.stringify(c.body));
    assert.equal(c.body.attention.level, 'maybe');
    assert.deepEqual(answersOf(dir), [{ note: 'week-is-seven-days', factors: { impact: 'low' } }]);
  } finally {
    await s.close();
  }
});

test('find where I said it: the planner\'s reply command proposes the quote, and using it records told', async () => {
  const dir = folder();
  const s = await serve(dir);
  try {
    let r = await s.api('POST', '/api/decided', { target: TARGET, action: 'find', text: 'when we talked about invoices' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const qid = r.body.question.id;
    assert.equal(r.body.question.kind, 'find-decision');
    assert.match(r.body.question.text, /Where I think I said it: when we talked about invoices/);
    // nothing is recorded until the reviewer uses the quote
    assert.doesNotMatch(provenanceOf(dir), /told/);

    // a verdict is not an answer to a find-decision question, and a quote is not one to any other
    const verdict = replyCmd(dir, qid, '--text', 'Found it.', '--propose-verdict', 'accept');
    assert.notEqual(verdict.status, 0);
    assert.match(verdict.stderr, /quote/);
    const plain = (await s.api('POST', '/api/question', { on: 'solution-spec.components.client-directory', text: 'Why this one?' })).body.question.id;
    const misplaced = replyCmd(dir, plain, '--text', 'x', '--propose-quote', 'y');
    assert.notEqual(misplaced.status, 0);
    assert.match(misplaced.stderr, /find-decision/);
    // a quote that is two paragraphs is refused, and nothing is written
    const long = replyCmd(dir, qid, '--text', 'x', '--propose-quote', 'one\n\ntwo');
    assert.notEqual(long.status, 0);
    assert.match(long.stderr, /paragraph/);

    const ok = replyCmd(dir, qid, '--text', 'You said it while we discussed invoices, 2 Dec.', '--propose-quote', 'billing stays the one place invoices live', '--propose-date', '2026-12-02');
    assert.equal(ok.status, 0, ok.stderr);
    const view = viewOf(dir, qid);
    assert.equal(view.kind, 'decision');
    assert.equal(view.status, 'open');

    r = await s.api('POST', '/api/proposal', { question: qid, action: 'use', fp: view.fp });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const prov = provenanceOf(dir);
    assert.match(prov, /# the planner's record/, 'the rest of the record is kept as written');
    assert.deepEqual(parse(prov)[ITEM], { origin: 'told', quote: 'billing stays the one place invoices live', date: '2026-12-02' });
    assert.deepEqual(parse(prov)['solution-spec.components.client-directory'], { origin: 'own' });
    assert.deepEqual(answersOf(dir).find((a) => a.on === ITEM), { on: ITEM, factors: { decided: 'yes' }, decision: { quote: 'billing stays the one place invoices live', date: '2026-12-02', how: 'found', question: qid } });
    const st = (await s.api('GET', '/api/state')).body;
    assert.equal(st.attention.items[TARGET].level, 'skip', 're-rated with decided corrected to yes');
    assert.equal(viewOf(dir, qid).status, 'used');
  } finally {
    await s.close();
  }
});

test('the reviewer can type the decision on a plan item instead', async () => {
  const dir = folder();
  const s = await serve(dir);
  try {
    assert.equal((await s.api('POST', '/api/decided', { target: 'on:solution-spec.components.nowhere', action: 'say', text: 'x' })).status, 400);
    const r = await s.api('POST', '/api/decided', { target: TARGET, action: 'say', text: 'Invoices only ever live in billing' });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const prov = parse(provenanceOf(dir))[ITEM];
    assert.equal(prov.origin, 'told');
    assert.equal(prov.quote, 'Invoices only ever live in billing');
    assert.match(prov.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(answersOf(dir).find((a) => a.on === ITEM).decision.how, 'typed');
    assert.equal((await s.api('GET', '/api/state')).body.attention.items[TARGET].level, 'skip');
  } finally {
    await s.close();
  }
});
