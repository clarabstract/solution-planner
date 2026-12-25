// The decision block of a presentation: checked, put on the page, commented
// on and compared.
import assert from 'node:assert/strict';
import test from 'node:test';
import { compareModels } from '../diff-model.mjs';
import { toDoc } from '../doc-page.mjs';
import { outsideSystems } from '../outside-systems.mjs';
import { buildModel } from '../resolve.mjs';
import { targetsOf } from '../review-targets.mjs';
import { fixtureLoaded } from './helpers.mjs';

const chartIn = (l) => l.presentation.story[2].blocks[1];
const loaded = (edit = () => {}) => {
  const l = fixtureLoaded();
  edit(chartIn(l));
  return l;
};
const model = (edit) => buildModel(loaded(edit));
const said = (edit) => model(edit).problems.other.filter((p) => p.includes('(decision)')).map((p) => p.replace(/^.*\(decision\): /, ''));

test('it is drawn from its questions and outcomes, in order, and takes a comment of its own', () => {
  const m = model();
  const block = toDoc(m).sections.flatMap((s) => s.blocks).find((b) => b.diagram?.kind === 'decision');
  assert.deepEqual(block.diagram.questions[0], { id: 'paid', ask: 'Is the invoice paid?', yes: 'nothing', no: 'late' });
  assert.deepEqual(block.diagram.outcomes, [{ id: 'nothing', text: 'Nothing is sent' }, { id: 'send', text: 'A reminder is sent' }]);
  assert.equal(block.diagram.label, 'Who send-reminders reminds.');
  assert.match(block.caption, /\{send-reminders\}/);
  assert.equal(block.target, 'story.one-weekly-round.decision-1');
  assert.ok(targetsOf(m).walkthrough.some((w) => w.at === block.target));
});

test('the check results say what is wrong with one', () => {
  assert.deepEqual(said(), []);
  assert.deepEqual(said((b) => { b.questions.late.no = 'nothin'; }), ['the no of "late" goes to "nothin", which is not a question or an outcome here']);
  assert.deepEqual(said((b) => { b.questions.reminded.yes = 'paid'; }), ['the yes of "reminded" goes back to "paid": a decision chart can\'t loop']);
  assert.deepEqual(said((b) => { b.outcomes.spare = 'Never'; delete b.questions.paid.ask; }), ['"paid" has no ask', 'no answer leads to "spare", so it is not drawn']);
  assert.match(said((b) => { b.questions.paid = { ask: 'Is it paid', 'or written off?': null, yes: 'nothing', no: 'late' }; }).join(), /"paid" has an unknown field "or written off\?"/);
  assert.match(said((b) => { b.outcomes.send = { text: 'x' }; }).join(), /outcome "send" is not plain text/);
  assert.match(said((b) => { b.questions = { 2: { ask: 'x?', yes: 'send', no: 'nothing' }, ...b.questions }; }).join(), /only digits/);
  assert.ok(said((b) => { b.questions = null; b.outcomes = 'x'; }).length, 'one with no questions is said, and does not stop the page');
});

test('a system named in one has to be accounted for', () => {
  const names = outsideSystems(loaded((b) => { b.questions.paid.ask = 'Does it say so in Quillbase?'; b.outcomes.send = 'It goes to Quillpost Mail'; })).problems.map((p) => /"([^"]+)"/.exec(p)?.[1]).filter((n) => n?.startsWith('Quill'));
  assert.deepEqual(names.sort(), ['Quillbase', 'Quillpost Mail']);
});

test('what changed: each question and outcome in words, and what is gone', () => {
  const compare = (edit) => {
    const [a, b] = [loaded(), loaded(edit)];
    return compareModels(buildModel(a), buildModel(b), { oldPresentation: a.presentation, newPresentation: b.presentation });
  };
  const c = compare((b) => {
    b.questions.late.ask = 'Is it more than two weeks late?';
    b.questions.paid.no = 'reminded';
    b.questions.late.yes = 'send';
    b.outcomes.call = 'Somebody calls them';
    b.questions.reminded.no = 'call';
    delete b.outcomes.send;
  });
  const [dom] = Object.keys(c.blocks).filter((k) => c.blocks[k].change === 'changed');
  const lines = c.explain[`block:${dom}`].map((e) => e.t);
  assert.deepEqual(lines, [
    'outcome removed: A reminder is sent',
    '“Is the invoice paid?” no: Is it more than a week late? → Was the client reminded in the last week?',
    'question reworded',
    '“Is it more than two weeks late?” yes: Was the client reminded in the last week? → send',
    '“Was the client reminded in the last week?” no: A reminder is sent → Somebody calls them',
    'outcome added: Somebody calls them',
  ]);
  assert.ok(Object.values(c.gone).flat().some((g) => g.label === 'outcome removed: A reminder is sent'));
  assert.deepEqual(Object.keys(compare(() => {}).blocks), []);
  const renamed = compare((b) => {
    const { reminded, ...rest } = b.questions;
    b.questions = { ...rest, 'reminded-lately': { ...reminded, no: 'send-it' } };
    b.questions.late.yes = 'reminded-lately';
    b.outcomes = { nothing: b.outcomes.nothing, 'send-it': b.outcomes.send };
  });
  assert.deepEqual(renamed.explain[`block:${dom}`].map((e) => e.t), ['only the keys or the order in the file changed; the chart says the same']);
  assert.deepEqual(renamed.gone, {});
  const opened = compare((b) => { b.questions = { open: { ask: 'Is it open?', yes: 'paid', no: 'nothing' }, ...b.questions }; });
  assert.deepEqual(opened.explain[`block:${dom}`].map((e) => e.t), ['question added: Is it open? yes: Is the invoice paid?; no: Nothing is sent', 'now starts at “Is it open?”']);
  const restarted = compare((b) => { const { paid, ...rest } = b.questions; b.questions = { ...rest, paid }; });
  assert.deepEqual(restarted.explain[`block:${dom}`]?.map((e) => e.t), ['now starts at “Is it more than a week late?”']);
});
