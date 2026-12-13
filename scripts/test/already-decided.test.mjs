// "Already decided, find where I said it" through the planner's adapter: a plan
// item's attention popup asks for a find-decision question, the planner's own
// reply command proposes a quote, and using it writes `told` into the plan's
// review/provenance.yaml and re-rates the item. The viewer's tests cover the
// flow on its stub; these check the planner's wiring (the rater found through
// ATTENTION_RATER_DIR, plan references as targets, the CLI's quote flags).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { proposalView, readQuestions } from 'review-viewer/review-files.mjs';
import adapter from '../review-adapter.mjs';
import { startServer } from '../review-server.mjs';
import { query } from './gql.mjs';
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
  const ATTENTION = '{ review { attention { canCorrect items { target level } } notes { note level } } }';
  const review = async () => (await query(s, ATTENTION)).data.review;
  const levelOf = async (target) => (await review()).attention.items.find((r) => r.target === target)?.level;
  const ask = (target, text) => query(s, 'mutation($target: ID!, $text: String!) { ask(target: $target, text: $text) { id } }', { target, text });
  const factor = (target, f, value) => query(s, 'mutation($target: ID!, $f: String!, $value: String!) { setFactor(target: $target, factor: $f, value: $value) { answer { target } rating { level } } }', { target, f, value });
  const find = (target, hint) => query(s, 'mutation($target: ID!, $hint: String) { findDecision(target: $target, hint: $hint) { on question { id kind text } } }', { target, hint });
  const say = (target, text) => query(s, 'mutation($target: ID!, $text: String!) { sayDecision(target: $target, text: $text) { answer { target } rating { level } } }', { target, text });
  const act = (v) => query(s, 'mutation($question: ID!, $action: ProposalAction!, $fp: String!) { actOnProposal(question: $question, action: $action, fp: $fp) { question { id proposalView { status } } answer { target } } }', v);
  return { ...s, review, levelOf, ask, factor, find, say, act };
}
// run without blocking: the server under test is in this process, and a
// blocked event loop lets its keep-alive timer drop a connection fetch is
// about to reuse (ECONNRESET on the next request when the machine is busy)
const replyCmd = (dir, ...args) => new Promise((resolve) => {
  execFile(process.execPath, [SCRIPT, 'reply', dir, ...args], { encoding: 'utf8', env: process.env }, (error, stdout, stderr) => {
    resolve({ status: error ? (typeof error.code === 'number' ? error.code : 1) : 0, stdout, stderr });
  });
});
const answersOf = (dir) => {
  const f = path.join(dir, 'review', 'answers.yaml');
  return existsSync(f) ? parse(readFileSync(f, 'utf8')).answers : [];
};
const provenanceOf = (dir) => readFileSync(path.join(dir, 'review', 'provenance.yaml'), 'utf8');
const viewOf = (dir, id) => proposalView(adapter.targets(adapter.load(dir).model), answersOf(dir), readQuestions(path.join(dir, 'review')).find((q) => q.id === id));

test('a plan item rated by the stand-in rater can be corrected', async () => {
  const s = await serve(folder());
  try {
    const { attention } = await s.review();
    assert.equal(attention.canCorrect, true, 'the rater was found through ATTENTION_RATER_DIR');
    assert.equal(await s.levelOf(TARGET), 'review');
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
    const st = await s.review();
    assert.equal(await s.levelOf(target), 'review');
    assert.equal(st.notes.find((n) => n.note === 'week-is-seven-days').level, 'high');
    const c = await s.factor(target, 'impact', 'low');
    assert.equal(c.errors, null, JSON.stringify(c.errors));
    assert.equal(c.data.setFactor.rating.level, 'maybe');
    assert.deepEqual(answersOf(dir), [{ note: 'week-is-seven-days', factors: { impact: 'low' } }]);
  } finally {
    await s.close();
  }
});

test('find where I said it: the planner\'s reply command proposes the quote, and using it records told', async () => {
  const dir = folder();
  const s = await serve(dir);
  try {
    let r = await s.find(TARGET, 'when we talked about invoices');
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    const asked = r.data.findDecision.question;
    const qid = asked.id;
    assert.equal(asked.kind, 'find-decision');
    assert.match(asked.text, /Where I think I said it: when we talked about invoices/);
    // nothing is recorded until the reviewer uses the quote
    assert.doesNotMatch(provenanceOf(dir), /told/);

    // a verdict is not an answer to a find-decision question, and a quote is not one to any other
    const verdict = await replyCmd(dir, qid, '--text', 'Found it.', '--propose-verdict', 'accept');
    assert.notEqual(verdict.status, 0);
    assert.match(verdict.stderr, /quote/);
    const plain = (await s.ask('on:solution-spec.components.client-directory', 'Why this one?')).data.ask.id;
    const misplaced = await replyCmd(dir, plain, '--text', 'x', '--propose-quote', 'y');
    assert.notEqual(misplaced.status, 0);
    assert.match(misplaced.stderr, /find-decision/);
    // a quote that is two paragraphs is refused, and nothing is written
    const long = await replyCmd(dir, qid, '--text', 'x', '--propose-quote', 'one\n\ntwo');
    assert.notEqual(long.status, 0);
    assert.match(long.stderr, /paragraph/);

    const ok = await replyCmd(dir, qid, '--text', 'You said it while we discussed invoices, 2 Dec.', '--propose-quote', 'billing stays the one place invoices live', '--propose-date', '2026-12-02');
    assert.equal(ok.status, 0, ok.stderr);
    const view = viewOf(dir, qid);
    assert.equal(view.kind, 'decision');
    assert.equal(view.status, 'open');

    r = await s.act({ question: qid, action: 'use', fp: view.fp });
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    const prov = provenanceOf(dir);
    assert.match(prov, /# the planner's record/, 'the rest of the record is kept as written');
    assert.deepEqual(parse(prov)[ITEM], { origin: 'told', quote: 'billing stays the one place invoices live', date: '2026-12-02' });
    assert.deepEqual(parse(prov)['solution-spec.components.client-directory'], { origin: 'own' });
    assert.deepEqual(answersOf(dir).find((a) => a.on === ITEM), { on: ITEM, factors: { decided: 'yes' }, decision: { quote: 'billing stays the one place invoices live', date: '2026-12-02', how: 'found', question: qid } });
    assert.equal(await s.levelOf(TARGET), 'skip', 're-rated with decided corrected to yes');
    assert.equal(viewOf(dir, qid).status, 'used');
  } finally {
    await s.close();
  }
});

test('the reviewer can type the decision on a plan item instead', async () => {
  const dir = folder();
  const s = await serve(dir);
  try {
    assert.equal((await s.say('on:solution-spec.components.nowhere', 'x')).errors[0].extensions.code, 'BAD_INPUT');
    const r = await s.say(TARGET, 'Invoices only ever live in billing');
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    const prov = parse(provenanceOf(dir))[ITEM];
    assert.equal(prov.origin, 'told');
    assert.equal(prov.quote, 'Invoices only ever live in billing');
    assert.match(prov.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(answersOf(dir).find((a) => a.on === ITEM).decision.how, 'typed');
    assert.equal(await s.levelOf(TARGET), 'skip');
  } finally {
    await s.close();
  }
});
