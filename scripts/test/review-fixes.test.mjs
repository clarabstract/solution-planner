// Checks added after the first review: each one was silent before.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderPage } from '../page.mjs';
import { buildModel, makeIndex, problemLines, resolveRef } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

const C = (k) => `solution-spec.components.${k}`;

test('a key inherited from Object is not an item', () => {
  const l = fixtureLoaded();
  const index = makeIndex(l.spec, l.requirements);
  for (const ref of [C('toString'), C('constructor'), 'solution-spec.toString', `${C('send-reminders')}.toString`]) {
    assert.equal(resolveRef(ref, index).ok, false, ref);
  }
  assert.equal(resolveRef('constructor.x', index, { local: true }).ok, false);
  // a components block naming one used to throw and write no page
  l.presentation.story[0].blocks.push({ block: 'components', items: [C('constructor')] });
  const m = buildModel(l);
  assert.ok(m.problems.unresolved.some((u) => u.ref === C('constructor')));
  assert.doesNotThrow(() => renderPage(m));
});

test('check: a reference in an order step\'s text', () => {
  const l = fixtureLoaded();
  l.presentation.story[0].blocks.push({ block: 'order', steps: [{ title: 'x', components: [C('send-reminders')], text: `then {${C('nope')}}` }] });
  assert.ok(buildModel(l).problems.unresolved.some((u) => u.ref === C('nope') && /steps\[0\]\.text/.test(u.where)));
});

test('check: an attention entry that rates nothing', () => {
  const l = fixtureLoaded();
  l.presentation.attention.push({ on: `${C('billing-service')}.owns`, level: 'high', why: 'x' });
  l.presentation.attention.push({ on: 'solution-spec.connections', level: 'low' });
  const lines = problemLines(buildModel(l)).join('\n');
  assert.match(lines, /\(solution-spec\.components\.billing-service\.owns\) covers no component/);
  assert.match(lines, /\(solution-spec\.connections\) covers no component/);
  assert.doesNotMatch(problemLines(buildModel(fixtureLoaded())).join('\n'), /covers no component/);
});

test('map: an extra arrow between two components is reported and not drawn', () => {
  const l = fixtureLoaded();
  const map = { block: 'map', layers: [[C('billing-service'), C('client-directory')]], arrows: [{ from: C('client-directory'), to: C('billing-service'), label: 'made up' }] };
  l.presentation.story[0].blocks.push(map);
  const m = buildModel(l);
  assert.match(m.problems.other.join('\n'), /arrows\[0\] joins two components \(client-directory to billing-service\)/);
  const rb = m.sections[0].blocks.at(-1);
  assert.deepEqual(rb.arrows, []);
  assert.doesNotMatch(renderPage(m), /made up/);
});

test('map: a group with another box between its members is reported', () => {
  const l = fixtureLoaded();
  l.presentation.story[0].blocks.push({
    block: 'map',
    layers: [[C('billing-service'), C('write-reminder'), null, C('client-directory')]],
    groups: [{ title: 'g', items: [C('billing-service'), C('client-directory')] }, { title: 'ok', items: [C('write-reminder')] }],
  });
  const other = buildModel(l).problems.other.join('\n');
  assert.match(other, /group "g" has write-reminder between its members/);
  assert.doesNotMatch(other, /group "ok"/);
});
