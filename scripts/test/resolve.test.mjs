import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel, makeIndex, pathStartsWith, problemLines, resolveRef } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

const L = fixtureLoaded();
const index = makeIndex(L.spec, L.requirements);
const R = (ref, local = false) => resolveRef(ref, index, { local });

test('resolves references from spec/', () => {
  assert.deepEqual(R('solution-spec.components.billing-service').anchor, { type: 'component', key: 'billing-service' });
  assert.deepEqual(R('requirements.remind.at-most-weekly').anchor, { type: 'requirement', key: 'remind.at-most-weekly' });
  assert.deepEqual(R('solution-spec.connections.script-reads-billing').anchor, { type: 'connection', key: 'script-reads-billing' });
  assert.deepEqual(R('solution-spec.constraints.existing-billing').anchor, { type: 'constraint', key: 'existing-billing' });
  assert.deepEqual(R('solution-spec.no-gos.taking-payment').anchor, { type: 'no-go', key: 'taking-payment' });
  assert.deepEqual(R('invoice-reminders:requirements.remind.at-most-weekly').anchor.key, 'remind.at-most-weekly');
});

test('resolves generically: fields, sections, groups and the spec itself', () => {
  assert.deepEqual(R('solution-spec.components.send-reminders.owns').anchor, { type: 'component', key: 'send-reminders' });
  assert.deepEqual(R('solution-spec.components').anchor, { type: 'section', key: 'components' });
  assert.deepEqual(R('requirements').anchor, { type: 'section', key: 'requirements' });
  assert.deepEqual(R('requirements.remind').anchor, { type: 'group', key: 'remind' });
  assert.deepEqual(R('solution-spec').anchor, { type: 'spec' });
  assert.deepEqual(R('solution-spec.problem').anchor, { type: 'field', key: 'problem' });
});

test('local references work inside the spec only', () => {
  assert.equal(R('components.send-reminders', true).anchor.key, 'send-reminders');
  assert.equal(R('components.send-reminders').ok, false);
});

test('rejects what does not resolve', () => {
  for (const bad of [
    'solution-spec.components.nope',
    'solution-spec.components.send-reminders.nonsense',
    'requirements.remind.nope',
    'requirements.nothing.here',
    'requirements.remind.at-most-weekly.extra',
    'solution-spec.requirements.remind',
    'other-solution:solution-spec.components.billing-service',
    'bogus.thing',
    '',
    'solution-spec..components',
  ]) {
    assert.equal(R(bad).ok, false, bad);
  }
  assert.match(R('solution-spec.components.nope').reason, /no component "nope"/);
});

test('pathStartsWith matches by whole parts', () => {
  assert.ok(pathStartsWith(['a', 'b', 'c'], ['a', 'b']));
  assert.ok(!pathStartsWith(['a', 'bb'], ['a', 'b']));
  assert.ok(!pathStartsWith(['a'], ['a', 'b']));
});

// ---- the model and its checks -------------------------------------------

const withPresentation = (edit) => {
  const l = fixtureLoaded();
  edit(l.presentation, l);
  return buildModel(l);
};
const block = (pres, section, type) => pres.story[section].blocks.find((b) => b.block === type);

test('the fixture only leaves the deliberately hidden no-go unshown', () => {
  const m = buildModel(fixtureLoaded());
  assert.deepEqual(m.problems.unresolved, []);
  assert.deepEqual(m.problems.upward, []);
  assert.deepEqual(m.problems.uncollected, []);
  assert.deepEqual(m.problems.other, []);
  assert.deepEqual(m.problems.unshown.map((u) => `${u.type}:${u.key}`), ['no-go:multiple-contacts']);
});

test('owners and connections come from the spec', () => {
  const m = buildModel(fixtureLoaded());
  assert.deepEqual(m.reqOwners.get('remind.at-most-weekly'), ['billing-service', 'send-reminders']);
  assert.equal(m.drawable.length, 4);
  assert.deepEqual(m.componentsByKey.get('send-reminders').requirementKeys.length, 3);
});

test('check: a reference that does not resolve', () => {
  const m = withPresentation((p) => {
    block(p, 1, 'map').layers[0].push('solution-spec.components.ghost');
    block(p, 4, 'requirements').items.push('solution-spec.components.billing-service');
    p.notes[0].on = 'requirements.nowhere.nothing';
  });
  const refs = m.problems.unresolved.map((u) => u.ref);
  assert.ok(refs.includes('solution-spec.components.ghost'));
  assert.ok(refs.includes('solution-spec.components.billing-service'), 'wrong kind');
  assert.ok(refs.includes('requirements.nowhere.nothing'));
  assert.match(problemLines(m).join('\n'), /Unresolved reference.*ghost/);
});

test('check: a reference that does not resolve inside the spec', () => {
  const l = fixtureLoaded();
  l.spec.connections['script-reads-billing'].to = 'components.missing';
  l.spec.components['write-reminder'].requirements.push('requirements.remind.no-file');
  const m = buildModel(l);
  const where = m.problems.unresolved.map((u) => u.where);
  assert.ok(where.includes('connections.script-reads-billing.to'));
  assert.ok(where.includes('components.write-reminder.requirements'));
});

test('check: an arrow that would cross a layer upwards', () => {
  const m = withPresentation((p) => {
    const map = block(p, 1, 'map');
    map.layers.reverse();
  });
  assert.equal(m.problems.upward.length, 4);
  assert.ok(m.problems.upward.some((u) => u.connection === 'script-sends-email'));
});

test('check: a note no notes block collects', () => {
  const m = withPresentation((p) => {
    p.story.pop();
  });
  const ids = m.problems.uncollected.map((u) => u.note.id);
  assert.ok(ids.includes('note-5'), 'the note on the whole plan');
  assert.ok(!ids.includes('note-6'), 'collected by the no-gos block');
  assert.ok(!ids.includes('note-1'));
});

test('check: items the story never shows', () => {
  const m = withPresentation((p) => {
    block(p, 3, 'components').items = ['solution-spec.components.send-reminders'];
    block(p, 4, 'requirements').items.pop();
    block(p, 6, 'constraints').items = [];
    p.story[1].blocks = [];
    p.story[2].blocks = [];
  });
  const un = m.problems.unshown.map((u) => `${u.type}:${u.key}`);
  assert.ok(un.includes('component:email-provider'));
  assert.ok(un.includes('component:client-directory'));
  assert.ok(un.includes('constraint:existing-billing'));
  assert.ok(un.includes('no-go:multiple-contacts'));
  assert.ok(!un.includes('component:send-reminders'));
  // billing-service's card is gone, but its requirement is still shown by the requirements block
  assert.ok(!un.includes('requirement:report.what-went-out'));
});

test('a requirement shown only by one component card counts as shown', () => {
  const m = withPresentation((p) => {
    block(p, 4, 'requirements').items = [];
  });
  const un = m.problems.unshown.map((u) => u.key);
  assert.ok(!un.includes('remind.after-a-week'), 'on the send-reminders card');
});

test('notes: on can be anything a reference can name', () => {
  const m = buildModel(fixtureLoaded());
  const by = (id) => m.notes.find((n) => n.id === id);
  assert.deepEqual(by('note-9').on.anchor, { type: 'spec' });
  assert.deepEqual(by('note-8').on.anchor, { type: 'section', key: 'components' });
  assert.deepEqual(by('note-10').on.anchor, { type: 'group', key: 'remind' });
  assert.deepEqual(by('note-11').on.anchor, { type: 'component', key: 'send-reminders' });
  assert.deepEqual(by('note-6').on.anchor, { type: 'no-go', key: 'multiple-contacts' });
  assert.deepEqual(by('note-4').on.anchor, { type: 'constraint', key: 'existing-billing' });
  assert.equal(by('note-5').on, null);
  assert.equal(m.notesByAnchor.get('component:send-reminders').length, 1);
});

// what a notes block's filter matches, before notes placed earlier are taken out
const matched = (m, section) => m.sections[section].blocks.filter((b) => b.type === 'notes').flatMap((b) => b.matches.map((n) => n.id));
const collected = (m, section) => m.sections[section].blocks.filter((b) => b.type === 'notes').flatMap((b) => b.notes.map((n) => n.id));

test('notes block: on matches the item and everything under it', () => {
  const m = buildModel(fixtureLoaded());
  // section 4: on solution-spec.components, kinds choice/provisional/inferred
  assert.deepEqual(matched(m, 3).sort(), ['note-1', 'note-11', 'note-7', 'note-8'].sort());
  assert.deepEqual(collected(m, 3), ['note-8'], 'the rest are placed after the components block just above');
  const m2 = withPresentation((p) => {
    p.story[0].blocks.push({ block: 'notes', on: 'solution-spec' });
    p.story[0].blocks.push({ block: 'notes', on: 'solution-spec.components.billing-service' });
    p.story[0].blocks.push({ block: 'notes', on: 'solution-spec.components.send-reminders' });
  });
  const blocks = m2.sections[0].blocks.filter((b) => b.type === 'notes');
  assert.equal(blocks[1].notes.length, 8, 'solution-spec: every note under it, not those on requirement files');
  assert.deepEqual(blocks[2].notes.map((n) => n.id), ['note-7'], 'not the section note above it');
  assert.deepEqual(blocks[3].notes.map((n) => n.id), ['note-11'], 'a field note is under its component');
});

test('notes block: kinds and on combine, either alone works', () => {
  const m = buildModel(fixtureLoaded());
  // section 5: on requirements.remind or connections, kinds choice/inferred
  assert.deepEqual(matched(m, 4).sort(), ['note-10', 'note-2']);
  assert.deepEqual(collected(m, 4), ['note-10'], 'the connection note is placed in section 4');
  const m2 = withPresentation((p) => {
    p.story[0].blocks = [
      { block: 'notes', kinds: ['unresolved'] },
      { block: 'notes', on: 'requirements' },
      { block: 'notes', kinds: ['unresolved'], on: 'solution-spec.constraints' },
    ];
  });
  const [a, b, c] = m2.sections[0].blocks.map((x) => x.notes.map((n) => n.id));
  assert.deepEqual(a, ['note-4', 'note-9']);
  assert.deepEqual(b, ['note-3', 'note-10']);
  assert.deepEqual(c, ['note-4']);
});

test('problems about notes themselves', () => {
  const m = withPresentation((p) => {
    p.notes.push({ kind: 'choice', text: 'no alternative' }, { kind: 'whim', text: 'x' });
  });
  const other = m.problems.other.join('\n');
  assert.match(other, /a choice needs an alternative/);
  assert.match(other, /unknown kind "whim"/);
});

// ---- attention ------------------------------------------------------------------

test('attention: the most specific entry decides, and normal takes an item back out', () => {
  const m = buildModel(fixtureLoaded());
  const lvl = (list, key) => {
    const x = list.find((e) => e.key === key);
    return `${x.lvl}${x.why ? ': ' + x.why : ''}`;
  };
  assert.equal(lvl(m.components, 'billing-service'), 'high: It changes a service other things already depend on.');
  assert.equal(lvl(m.components, 'client-directory'), 'low');
  assert.equal(lvl(m.components, 'send-reminders'), 'normal');
  // requirements.remind is low; one entry under it is high, another takes itself back to normal
  assert.equal(lvl(m.requirements, 'remind.gentler-for-long-standing'), 'low');
  assert.match(lvl(m.requirements, 'remind.at-most-weekly'), /^high: Defines the weekly limit/);
  assert.equal(lvl(m.requirements, 'remind.after-a-week'), 'normal');
  assert.equal(lvl(m.requirements, 'report.what-went-out'), 'normal');
  assert.equal(lvl(m.noGos, 'multiple-contacts'), 'low');
  assert.match(lvl(m.noGos, 'taking-payment'), /^high: Moving money/);
  assert.equal(lvl(m.constraints, 'existing-billing'), 'normal');
});

test('attention: the order of entries does not matter, only how specific they are', () => {
  const l = fixtureLoaded();
  l.presentation.attention.reverse();
  const m = buildModel(l);
  assert.equal(m.requirements.find((r) => r.key === 'remind.at-most-weekly').lvl, 'high');
  assert.equal(m.requirements.find((r) => r.key === 'remind.after-a-week').lvl, 'normal');
  assert.equal(m.requirements.find((r) => r.key === 'remind.gentler-for-long-standing').lvl, 'low');
  const wide = fixtureLoaded();
  wide.presentation.attention = [{ on: 'solution-spec', level: 'low' }, { on: 'solution-spec.components', level: 'high', why: 'x' }, { on: 'solution-spec.components.send-reminders', level: 'normal' }];
  const w = buildModel(wide);
  assert.equal(w.components.find((c) => c.key === 'billing-service').lvl, 'high');
  assert.equal(w.components.find((c) => c.key === 'send-reminders').lvl, 'normal');
  assert.equal(w.constraints[0].lvl, 'low', 'the whole spec');
  assert.equal(w.requirements[0].lvl, 'normal', 'requirements are not under solution-spec');
});

test('attention: a note carries its own level', () => {
  const m = buildModel(fixtureLoaded());
  const by = (id) => m.notes.find((n) => n.id === id);
  assert.equal(by('note-1').lvl, 'high');
  assert.equal(by('note-8').lvl, 'low');
  assert.equal(by('note-2').lvl, 'normal');
  const l = fixtureLoaded();
  l.presentation.notes[1].level = 'urgent';
  assert.match(buildModel(l).problems.other.join('\n'), /note-2 has level "urgent"/);
});

test('check: a high entry without a why, and more than one item in five rated high', () => {
  assert.deepEqual(buildModel(fixtureLoaded()).problems.attention, []);
  const l = fixtureLoaded();
  l.presentation.attention.push({ on: 'solution-spec.components.send-reminders', level: 'high' });
  assert.match(buildModel(l).problems.attention.join('\n'), /attention\[7\] \(solution-spec\.components\.send-reminders\): a high entry needs a why/);
  const many = fixtureLoaded();
  many.presentation.attention.push({ on: 'solution-spec.components', level: 'high', why: 'all of it' });
  assert.match(problemLines(buildModel(many)).join('\n'), /Attention: \d+ of 24 items are rated high, more than one in five; aim for about one in seven/);
  const bad = fixtureLoaded();
  bad.presentation.attention.push({ on: 'solution-spec.components.ghost', level: 'sideways' });
  const b = buildModel(bad);
  assert.ok(b.problems.unresolved.some((u) => u.ref.endsWith('ghost')));
  assert.match(b.problems.other.join('\n'), /level must be high, normal or low/);
});
