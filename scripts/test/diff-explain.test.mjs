// Every tag in the "what changed" view can say what changed, and what was
// taken out of a section is still shown there. REVIEW_REAL_CASE=<solution
// folder with uncommitted changes> also walks that folder's comparison; it
// is only read.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { flowChanges } from '../diff-explain.mjs';
import { compareModels } from '../diff-model.mjs';
import { buildComparison } from '../diff-page.mjs';
import { buildModel } from '../resolve.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));

// Everything the page puts a tag or a badge on, by the name its explanation has.
function taggedBy(c) {
  const out = Object.keys(c.items);
  for (const r of c.rows) {
    if (r.settled) continue;
    out.push(r.type === 'story' ? `story:${r.key}` : `${r.type}:${r.key}`);
    r.fields.find((f) => f.kind === 'cases')?.cases.forEach((x, i) => out.push(`case:${r.key}:${i}`));
  }
  for (const dom of Object.keys(c.sections)) out.push(`section:${dom}`);
  for (const [dom, m] of Object.entries(c.blocks)) {
    if (m.change === 'added' || m.change === 'changed') out.push(`block:${dom}`);
    for (const n of m.stepsAdded ?? []) out.push(`step:${dom}:${n}`);
  }
  return out;
}

const stated = (e) => /\S/.test(e.t) && (e.words ? e.words.some(([op]) => op !== '=') : true) && (e.sub ?? []).every(stated);

function assertExplained(c, name) {
  for (const id of taggedBy(c)) {
    const entries = c.explain[id];
    assert.ok(entries?.length, `${name}: ${id} is tagged with no stated change`);
    assert.ok(entries.every(stated), `${name}: ${id} has an empty statement: ${JSON.stringify(entries)}`);
  }
  for (const [dom, lines] of Object.entries(c.gone)) {
    for (const g of lines) assert.ok(g.label && g.full.length && g.full.every(Boolean), `${name}: an empty ghost line in ${dom}`);
  }
}

function compare(edit, opts = {}) {
  const a = fixtureLoaded();
  const b = fixtureLoaded();
  edit(b, a);
  return compareModels(buildModel(a), buildModel(b), { oldPresentation: a.presentation, newPresentation: b.presentation, ...opts });
}
const sectionTitled = (l, title) => l.presentation.story.find((s) => s.title === title);
const blockOf = (l, title, type) => sectionTitled(l, title).blocks.find((b) => b.block === type);
const note = (l, key) => l.presentation.notes.find((n) => n.key === key);
const without = (l, key) => { l.presentation.notes = l.presentation.notes.filter((n) => n.key !== key); };
const row = (c, type, key) => c.rows.find((r) => r.type === type && r.key === key);

test('the fixtures: every tag has a stated change', async () => {
  for (const dir of [FIXTURE, path.join(HERE, 'fixture-draft-presentation')]) {
    assertExplained(await buildComparison(dir, 'draft'), path.basename(dir));
  }
});

test('the real case, when one is named: every tag has a stated change', { skip: !process.env.REVIEW_REAL_CASE }, async () => {
  const dir = path.resolve(process.env.REVIEW_REAL_CASE);
  assert.ok(existsSync(dir), dir);
  const c = await buildComparison(dir, 'uncommitted');
  assert.ok(c.rows.length);
  assertExplained(c, 'real case');
});

test('every kind of edit at once: nothing is tagged without a stated change', () => {
  const c = compare((b, a) => {
    const s = b.presentation.story;
    // an older side with things the new one lacks, and the other way round
    a.presentation.story.push({ title: 'Gone later', blocks: [{ block: 'facts', fields: ['problem'] }] });
    s.push({ title: 'New here', text: 'Words.', blocks: [{ block: 'constraints' }] });
    sectionTitled(b, 'The problem').title = 'The problem';
    sectionTitled(b, 'The problem').blocks.reverse();
    const map = blockOf(b, 'The whole shape', 'map');
    map.layers[0] = [map.layers[0][1], map.layers[0][0], map.layers[0][2]];
    map.subtitles.bookkeeper = 'ends the round';
    map.labels['solution-spec.connections.script-sends-email'] = 'posts';
    map.arrows[0].label = 'kicks off';
    map.groups[0].title = 'What it asks';
    map.highlight = ['solution-spec.components.send-reminders'];
    map.some_new_setting = true;
    const flow = blockOf(b, 'One weekly round', 'flow');
    flow.steps[1].label = 'lists late invoices';
    flow.steps.splice(2, 1);
    flow.steps.push({ from: 'bookkeeper', to: 'bookkeeper', label: 'reads' });
    const reqs = blockOf(b, 'What each part must do', 'requirements');
    reqs.items.reverse();
    blockOf(b, 'Build order', 'order').steps[0].text = 'Different.';
    blockOf(b, 'The script and its neighbours', 'components').items.pop();
    sectionTitled(b, 'Rules and what is out').blocks.splice(0, 1);
    const [key] = Object.keys(b.spec.components);
    b.spec.components[key].purpose = 'Something else.';
    b.spec.components[key].owns = [...(b.spec.components[key].owns ?? [])].reverse();
    const [conn] = Object.keys(b.spec.connections);
    delete b.spec.connections[conn];
    b.spec.budget = 'Two days.';
    const [req] = [...b.requirements.values()];
    req.statement = `${req.statement} Always.`;
    req.tags = ['@new'];
    b.presentation.summary = 'Another summary.';
    b.presentation.attention.push({ on: `solution-spec.components.${key}`, level: 'high', why: 'Look.' });
    note(b, 'wording-is-a-skill').text = 'Reworded.';
    without(b, 'no-sms');
    [s[1], s[2]] = [s[2], s[1]];
  });
  assert.ok(c.rows.length > 10);
  assertExplained(c, 'edited fixture');
});

test('a section that only lost accepted notes is not tagged, and says so quietly', () => {
  const c = compare((b, a) => {
    // the old side showed an accepted note in a block of its own
    a.presentation.notes.push({ key: 'problem-wording', kind: 'inferred', on: 'solution-spec.problem', text: 'The wording of the problem is the planner’s.' });
    sectionTitled(a, 'The problem').blocks.push({ block: 'notes', kinds: ['inferred'], on: 'solution-spec.problem' });
  });
  assert.deepEqual(c.sections, {});
  assert.deepEqual(c.blocks, {});
  assert.equal(row(c, 'note', 'problem-wording').settled, true);
  assert.equal(c.items['note:problem-wording'], undefined);
  assert.equal(c.counts, 'No changes');
  assert.equal(c.total, 0);
  const [line] = c.gone['section-1'];
  assert.equal(line.label, '1 accepted note settled');
  assert.match(line.full[0], /wording of the problem/);
  assert.equal(line.after, 's1-b2');
});

test('settled: accepted by answers, or gone and of a kind that waits to be; an overruled one is a change', () => {
  const drop = (b) => { for (const k of ['no-sms', 'week-is-seven-days', 'due-rule-in-script']) without(b, k); };
  const plain = compare(drop);
  assert.deepEqual(['no-sms', 'week-is-seven-days', 'due-rule-in-script'].map((k) => Boolean(row(plain, 'note', k).settled)), [false, true, true]);
  const answered = compare(drop, { verdicts: { 'no-sms': 'accept', 'due-rule-in-script': 'overrule' } });
  assert.deepEqual(['no-sms', 'week-is-seven-days', 'due-rule-in-script'].map((k) => Boolean(row(answered, 'note', k).settled)), [true, true, false]);
  assert.equal(answered.counts.split(', ').filter((p) => /removed/.test(p)).join(), '1 note removed');
});

test('what was taken out of a section leaves a ghost line there', () => {
  const c = compare((b) => {
    without(b, 'no-sms');
    without(b, 'one-contact-per-client');
    without(b, 'wording-is-a-skill');
    blockOf(b, 'What each part must do', 'requirements').items.shift();
    blockOf(b, 'The script and its neighbours', 'components').items.pop();
    sectionTitled(b, 'Rules and what is out').blocks.pop();
  });
  const all = Object.values(c.gone).flat();
  const labels = all.map((g) => g.label).join('\n');
  assert.match(labels, /choice note removed: The wording is a skill/);
  assert.match(labels, /left out note removed: Reminders by SMS/);
  assert.match(labels, /requirement removed from this list: remind\.after-a-week/);
  assert.match(labels, /component removed from this list: email-provider/);
  assert.match(labels, /no-gos block removed/);
  assertExplained(c, 'removals');
});

test('taking one block out does not make the next of its type look changed', () => {
  const c = compare((b) => {
    sectionTitled(b, 'The script and its neighbours').blocks.shift();
  });
  assert.deepEqual(c.blocks, {});
  assert.deepEqual(c.rows.find((r) => r.type === 'story').fields.find((f) => f.field === 'blocks').added, ['map-1 removed']);
});

test('line flags and attention reasons are reported', () => {
  const key = 'send-reminders';
  const lines = (l) => l.spec.components[key].owns;
  const flag = (l, i, level, why) => l.presentation.attention.push({ on: `solution-spec.components.${key}.owns`, item: lines(l)[i], level, ...(why ? { why } : {}) });
  const c = compare((b, a) => {
    for (const l of [a, b]) l.spec.components[key].owns = ['first line', 'second line', 'third line'];
    flag(a, 0, 'high', 'Old reason.');
    flag(a, 1, 'low');
    flag(b, 0, 'high', 'New reason.');
    flag(b, 2, 'low');
    const why = (l, text) => { l.presentation.attention.find((e) => e.on === 'solution-spec.components.billing-service').why = text; };
    why(b, 'A different reason.');
  });
  const r = row(c, 'component', key);
  assert.equal(r.summary, 'line flags +1 −1 ~1');
  const said = c.explain[`component:${key}`].map((e) => e.t).join('\n');
  assert.match(said, /added on owns “third line”: routine/);
  assert.match(said, /removed from owns “second line”: was routine/);
  assert.match(said, /reason on owns “first line”: Old reason\. → New reason\./);
  assert.equal(row(c, 'component', 'billing-service').summary, 'attention reason changed');
});

test('a flow step is paired with at most one new wording: the one most like it', () => {
  const step = (label) => ({ from: 'a', to: 'b', label });
  const { added, removed } = flowChanges([step('commit, or roll back on any error')], [step('claim the key'), step('commit with the result, or roll back on any error')]);
  assert.deepEqual(added.map((s) => s.was?.label ?? null), [null, 'commit, or roll back on any error']);
  assert.equal(removed.length, 1);
});
