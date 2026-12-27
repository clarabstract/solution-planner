// The semantic comparison of two models.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareCases, compareModels, seqDiff, similarity, wordDiff } from '../diff-model.mjs';
import { toDocComparison } from '../diff-doc.mjs';
import { parseFeature } from '../load.mjs';
import { buildModel } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

// Every comparison is also checked in the doc page's shape (diff-doc.mjs).
function compare(edit, opts = {}) {
  const a = fixtureLoaded();
  const b = fixtureLoaded();
  edit(b, a);
  const newModel = buildModel(b);
  const c = compareModels(buildModel(a), newModel, { oldPresentation: a.presentation, newPresentation: b.presentation, ...opts });
  checkDocShape(c, newModel);
  return c;
}

// The doc page's comparison says the same: every item row that isn't settled
// is a row there (gone when removed), on the classic id, with its explain
// entries as fields; the counts add up.
function checkDocShape(c, newModel) {
  const d = toDocComparison(c, newModel);
  const items = c.rows.filter((r) => !r.settled && ['component', 'requirement', 'connection', 'constraint', 'no-go', 'note'].includes(r.type));
  for (const r of items) {
    const key = `${r.type}:${r.key}`;
    if (r.change === 'removed') {
      const { was } = d.gone.find((g) => g.key === key) ?? assert.fail(key);
      // what it was, for a preview of it
      assert.equal(was.kindSlug, r.type);
      const said = r.old.statement ?? r.old.purpose ?? r.old.text;
      if (said) assert.ok(was.body, key);
      if (r.type === 'connection') assert.deepEqual(was.fields.slice(0, 2).map((f) => f.value), [r.old.from, r.old.to]);
      continue;
    }
    const row = d.items.find((x) => x.key === key);
    assert.ok(row, key);
    assert.equal(row.change, r.change, key);
    assert.ok(row.dom, key);
    assert.deepEqual(row.fields.map((f) => f.label), (c.explain[key] ?? []).map((e) => e.t), key);
    assert.equal(row.kind, r.type, key);
    if (r.summary && r.summary !== r.change) assert.equal(row.summary, r.summary, key);
    const cases = (r.fields ?? []).find((f) => f.kind === 'cases')?.cases ?? [];
    if (r.change === 'changed') assert.deepEqual((row.cases ?? []).map((x) => x.label), cases.map((x) => x.label), key);
  }
  assert.equal(d.items.length + d.gone.length, items.length);
  assert.deepEqual(d.counts, { added: d.items.filter((x) => x.change === 'added').length, changed: d.items.filter((x) => x.change === 'changed').length, removed: d.gone.length, text: c.counts });
  for (const s of d.sections) assert.ok(s.change === 'removed' ? s.dom === null : /^section-\d+$/.test(s.dom), s.key);
  assert.ok(!c.rows.some((r) => r.settled && d.items.concat(d.gone).some((x) => x.key === `${r.type}:${r.key}`)));
}
const row = (c, type, key) => c.rows.find((r) => r.type === type && r.key === key);
const firstComp = (l) => Object.keys(l.spec.components)[0];

test('the same plan compares as no changes', () => {
  const c = compare(() => {});
  assert.deepEqual(c.rows, []);
  assert.equal(c.counts, 'No changes');
});

test('small diffs: words, sequences, similarity', () => {
  assert.deepEqual(wordDiff('a client gets a reminder', 'a client  gets one reminder'), [['=', 'a client gets'], ['-', 'a'], ['+', 'one'], ['=', 'reminder']]);
  assert.deepEqual(seqDiff(['a', 'b', 'c'], ['a', 'c', 'd']), [['=', 'a'], ['-', 'b'], ['=', 'c'], ['+', 'd']]);
  assert.equal(similarity('one two three', 'one two three'), 1);
  assert.ok(similarity('one two three', 'four five six') === 0);
});

test('components: added, removed, field changes with item-level lists', () => {
  let key;
  const c = compare((b) => {
    key = firstComp(b);
    const comp = b.spec.components[key];
    comp.purpose = `${comp.purpose} Quickly.`;
    comp.owns = [...(comp.owns ?? []).slice(1), 'a brand new thing'];
    b.spec.components['totally-new'] = { kind: 'library', action: 'build', purpose: 'Something unrelated entirely here.', owns: ['zeta'], 'does-not': ['omega'] };
  });
  const r = row(c, 'component', key);
  assert.equal(r.change, 'changed');
  assert.equal(r.group, 2);
  const purpose = r.fields.find((f) => f.field === 'purpose');
  assert.ok(purpose.words.some(([op, t]) => op === '+' && /Quickly/.test(t)));
  const owns = r.fields.find((f) => f.field === 'owns');
  assert.deepEqual(owns.added, ['a brand new thing']);
  assert.equal(owns.removed.length, 1);
  assert.equal(row(c, 'component', 'totally-new').change, 'added');
  assert.equal(c.items[`component:${key}`], 'changed');
  assert.match(c.counts, /1 component changed, 1 added/);
});

test('a workflow that moves somewhere else is a changed component', () => {
  const on = (l, where) => Object.assign(l.spec.components['send-reminders'], { kind: 'workflow', 'runs-on': where });
  const c = compare((b, a) => { on(a, 'my computer'); on(b, 'a cloud job runner'); });
  assert.deepEqual(c.rows.find((r) => r.type === 'component').fields.map((f) => [f.field, f.old, f.new]), [['runs-on', 'my computer', 'a cloud job runner']]);
});

test('a ui that becomes a mobile app is a changed component, and a removed one keeps its icon', () => {
  const ui = (l, platform) => Object.assign(l.spec.components['send-reminders'], { kind: 'ui', ...(platform ? { platform } : {}) });
  const c = compare((b, a) => { ui(a); ui(b, 'mobile'); });
  assert.deepEqual(c.rows.find((r) => r.type === 'component').fields.map((f) => [f.field, f.new]), [['platform', 'mobile']]);
  assert.deepEqual(compare((b, a) => { ui(a); ui(b, 'web'); }).rows, [], 'saying it is a web page changes nothing');
  let model;
  const gone = compare((b, a) => { ui(a, 'mobile'); delete b.spec.components['send-reminders']; model = b; });
  const was = toDocComparison(gone, buildModel(model)).gone.find((g) => g.key === 'component:send-reminders').was;
  assert.deepEqual(was.tags, [{ icon: 'mobile', text: 'mobile app', title: 'component' }]);
});

test('a removed component is kept as a ghost, and a renamed one is flagged, not paired', () => {
  let key;
  const c = compare((b) => {
    key = firstComp(b);
    b.spec.components[`${key}-renamed`] = b.spec.components[key];
    delete b.spec.components[key];
  });
  const gone = row(c, 'component', key);
  assert.equal(gone.change, 'removed');
  assert.equal(gone.group, 1);
  assert.equal(gone.renamed.to, `${key}-renamed`);
  assert.equal(row(c, 'component', `${key}-renamed`).renamed.from, key);
  assert.ok(c.ghosts.component.some((g) => g.key === key && g.purpose));
});

test('requirements: statement old and new, owners, cases by title and by content', () => {
  const a = fixtureLoaded();
  const b = fixtureLoaded();
  const key = [...b.requirements.keys()][0];
  const req = b.requirements.get(key);
  req.statement = `${req.statement} Even on holidays.`;
  // drop one owner
  const owner = Object.entries(b.spec.components).find(([, v]) => (v.requirements ?? []).some((r) => r.endsWith(key)));
  owner[1].requirements = owner[1].requirements.filter((r) => !r.endsWith(key));
  const c = compareModels(buildModel(a), buildModel(b), { oldPresentation: a.presentation, newPresentation: b.presentation });
  const r = row(c, 'requirement', key);
  const st = r.fields.find((f) => f.field === 'statement');
  assert.equal(st.old, a.requirements.get(key).statement.replace(/\s+/g, ' ').trim());
  assert.match(st.new, /Even on holidays/);
  assert.deepEqual(r.fields.find((f) => f.field === 'owners').removed, [owner[0]]);
});

test('cases: added, removed, changed steps and table rows; matched by title or content', () => {
  const old = parseFeature(`Feature: a.b

A thing.

Scenario: titled one
Given x
Then y

Example:
Given a client with two overdue invoices
When the round runs
Then the client gets one reminder for each

Example:
Given something to be removed entirely
Then gone

Scenario Outline: table
Given <n>
Examples:
| n |
| 1 |
| 2 |
`);
  const now = parseFeature(`Feature: a.b

A thing.

Scenario: titled one
Given x
Then z

Example:
Given a client with two overdue invoices
When the round runs
Then the client gets exactly one reminder for each

Scenario Outline: table
Given <n>
Examples:
| n |
| 1 |
| 3 |

Example:
Given a fresh case
Then new
`);
  const f = compareCases(old, now);
  assert.deepEqual(f.matched, { title: 2, content: 1 });
  const by = (label) => f.cases.find((x) => x.label === label);
  const titled = by('Scenario: titled one');
  assert.equal(titled.matchedBy, 'title');
  assert.deepEqual(titled.steps.filter(([op]) => op !== '='), [['-', 'Then y'], ['+', 'Then z']]);
  const untitled = f.cases.find((x) => x.matchedBy === 'content');
  assert.ok(untitled.steps.some(([op, t]) => op === '+' && /exactly/.test(t)));
  const table = by('Scenario Outline: table');
  assert.deepEqual(table.tables[0].rows.filter(([op]) => op !== '='), [['-', '2'], ['+', '3']]);
  assert.equal(f.cases.filter((x) => x.change === 'added').length, 1);
  assert.equal(f.cases.filter((x) => x.change === 'removed').length, 1);
});

test('cases only reordered is one line', () => {
  const src = (a, b) => `Feature: a.b\n\nS.\n\nScenario: ${a}\nGiven ${a}\n\nScenario: ${b}\nGiven ${b}\n`;
  const f = compareCases(parseFeature(src('one', 'two')), parseFeature(src('two', 'one')));
  assert.equal(f.reordered, true);
  assert.deepEqual(f.cases, []);
});

test('connections, constraints, no-gos and top-level fields', () => {
  const c = compare((b) => {
    const [ck] = Object.keys(b.spec.connections);
    b.spec.connections[ck].uses = ['something else'];
    b.spec.problem = `${b.spec.problem} And more.`;
    if (b.spec.constraints) {
      const [k] = Object.keys(b.spec.constraints);
      b.spec.constraints[k].statement = 'Use a different system altogether.';
    }
    b.spec['no-gos'] = { ...(b.spec['no-gos'] ?? {}), 'no-new-thing': { statement: 'No new thing.' } };
  });
  assert.ok(c.rows.some((r) => r.type === 'connection' && r.change === 'changed' && r.fields[0].field === 'uses'));
  assert.ok(row(c, 'field', 'problem').fields[0].words.length);
  assert.equal(row(c, 'no-go', 'no-new-thing').change, 'added');
});

test('presentation: notes by key, attention levels, story sections and blocks, reordering as one line', () => {
  let note;
  const c = compare((b) => {
    note = b.presentation.notes[0];
    note.text = `${note.text} Changed.`;
    b.presentation.notes.push({ key: 'brand-new-note', kind: 'inferred', text: 'Something new.' });
    b.presentation.notes.splice(1, 1);
    b.ratings = { items: { [`requirements.${[...b.requirements.keys()][0]}`]: { level: 'skip' } } };
    const s = b.presentation.story;
    [s[1], s[2]] = [s[2], s[1]];
    s[0].text = `${s[0].text ?? ''} More words.`;
  });
  const n = row(c, 'note', note.key);
  assert.equal(n.group, 4);
  assert.ok(n.fields.find((f) => f.field === 'text').words.some(([op]) => op === '+'));
  assert.equal(row(c, 'note', 'brand-new-note').change, 'added');
  // a note is named by what it says, never by its key
  assert.equal(row(c, 'note', 'brand-new-note').label, 'Something new');
  assert.ok(c.rows.filter((r) => r.type === 'note').every((r) => r.label !== r.key));
  assert.ok(c.rows.some((r) => r.type === 'note' && r.change === 'removed'));
  assert.ok(c.rows.some((r) => r.type === 'requirement' && r.fields.some((f) => f.field === 'attention')));
  const order = c.rows.filter((r) => r.type === 'story' && r.key === 'order');
  assert.equal(order.length, 1);
  assert.equal(c.rows.filter((r) => r.type === 'story' && r.change === 'changed' && r.key !== 'order').length, 1);
  // presentation-only rows come last
  const groups = c.rows.map((r) => r.group);
  assert.deepEqual(groups, [...groups].sort());
});

test('a changed story block is summarised by name, not as a count of additions', () => {
  const c = compare((b) => {
    const s = b.presentation.story.find((x) => (x.blocks ?? []).some((bl) => bl.block === 'map'));
    const m = s.blocks.find((bl) => bl.block === 'map');
    m.caption = `${m.caption ?? ''} Reworded caption.`;
  });
  const r = c.rows.find((x) => x.type === 'story' && x.change === 'changed');
  assert.equal(r.summary, 'map 1 changed');
});

test('an old state that failed to load leaves that part out and says so', () => {
  const c = compare((b) => {
    b.spec.components[firstComp(b)].purpose = 'Different.';
    b.presentation.notes[0].text = 'Different.';
  }, { skip: { spec: 'did not parse at abc1234' } });
  assert.ok(!c.rows.some((r) => r.type === 'component'));
  assert.ok(c.rows.some((r) => r.type === 'note'));
  assert.match(c.problems.join('\n'), /old spec could not be compared \(did not parse at abc1234\)/);
});

test('high-attention changes sort first within their group', () => {
  const c = compare((b) => {
    for (const k of Object.keys(b.spec.components)) b.spec.components[k].purpose = `${b.spec.components[k].purpose} X.`;
  });
  const comps = c.rows.filter((r) => r.type === 'component');
  const firstNormal = comps.findIndex((r) => r.level !== 'high');
  assert.ok(comps.slice(firstNormal).every((r) => r.level !== 'high'));
});
