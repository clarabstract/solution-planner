import { noteRest } from '../util.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildModel, makeIndex, pathStartsWith, problemLines, resolveRef } from '../resolve.mjs';
import { fixtureLoaded, rate } from './helpers.mjs';
import { targetsOf } from '../review-targets.mjs';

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

test('a choice says what it gets and costs, without bookkeeping; older ones are named together', () => {
  const said = (over) => withPresentation((p) => Object.assign(p.notes[0], over)).problems.other.join('\n');
  assert.equal(said({}), '');
  assert.match(said({ costs: undefined }), /note "wording-is-a-skill": costs is missing/);
  assert.match(said({ text: 'This is finding 5.' }), /text says "finding 5"/);
  const old = said({ gets: undefined, costs: undefined, alternative: 'A template.' });
  assert.match(old, /choices that don't say what the person gets.*: wording-is-a-skill\. Rewrite/);
  assert.doesNotMatch(old, /is missing/);
});

test('a note is named whole: by its title, or by its first sentence until it has one', () => {
  const long = 'When your sign-in runs out, the page offers to sign you in again in a small window. The rest stays.';
  const at = (over) => {
    const m = withPresentation((p) => Object.assign(p.notes[0], over));
    return { name: targetsOf(m).notes[0].name, wording: targetsOf(m).notes[0].wording, other: m.problems.other.join('\n') };
  };
  assert.equal(at({ text: long }).name, 'A skill words each reminder');
  const old = at({ text: long, title: undefined });
  assert.equal(old.name, 'When your sign-in runs out, the page offers to sign you in again in a small window');
  const named = (text) => at({ text, title: undefined }).name;
  assert.equal(named('Exports run e.g. nightly, not on request. More.'), 'Exports run e.g. nightly, not on request');
  assert.equal(named('One paragraph with no stop\n\nAnother one.'), 'One paragraph with no stop');
  assert.equal(noteRest({ text: 'Uses `pg` directly.' }), '');
  assert.equal(noteRest({ text: 'Uses {solution-spec} directly.' }), 'Uses {solution-spec} directly.');
  assert.match(old.other, /notes without a title: wording-is-a-skill\./);
  assert.deepEqual(old.wording, at({ text: long }).wording, 'adding a title asks nobody again');
  assert.match(at({ title: 'Each reminder is worded for its…' }).other, /cut off/);
  assert.match(at({ title: 'a b c d e f g h i j k' }).other, /11 words, over 10/);
});

test('a question decided somewhere else takes comments, not an answer, and says where', () => {
  const at = (key, over, level) => {
    const l = fixtureLoaded();
    const n = l.presentation.notes.find((x) => x.key === key);
    Object.assign(n, over);
    if (level) l.ratings = { ...l.ratings, items: { ...l.ratings?.items, [`notes.${key}`]: { level } } };
    const m = buildModel(l);
    return { m, accepts: targetsOf(m).notes.find((x) => x.note === key).accepts };
  };
  const elsewhere = { 'decided-in': "the billing service's own review" };
  assert.deepEqual(at('billing-roadmap-owner', {}).accepts, ['answer', 'comment']);
  assert.deepEqual(at('billing-roadmap-owner', elsewhere).accepts, ['comment']);
  assert.match(at('billing-roadmap-owner', elsewhere, 'maybe').m.problems.attention.join(), /billing-roadmap-owner is decided somewhere else .* rated maybe/);
  assert.doesNotMatch(at('billing-roadmap-owner', elsewhere, 'skip').m.problems.attention.join(), /somewhere else/);
  assert.match(at('no-sms', elsewhere).m.problems.other.join(), /only an unresolved note/);
});

test('rewording what a choice costs changes what was accepted; an older choice is accepted as before', () => {
  const wording = (over) => targetsOf(withPresentation((p) => Object.assign(p.notes[0], over))).notes[0].wording;
  assert.notDeepEqual(wording({}), wording({ costs: 'Two minutes each.' }));
  assert.deepEqual(wording({ text: 'A', gets: undefined, costs: undefined, alternative: 'B' }), ['choice', 'A', 'B']);
});

// ---- attention ------------------------------------------------------------------

test('attention: item levels come from the ratings file, and an unrated item is normal', () => {
  const m = buildModel(fixtureLoaded());
  const lvl = (list, key) => list.find((e) => e.key === key).lvl;
  assert.equal(lvl(m.components, 'billing-service'), 'high');
  assert.equal(lvl(m.components, 'client-directory'), 'low');
  assert.equal(lvl(m.components, 'send-reminders'), 'normal');
  assert.equal(lvl(m.requirements, 'remind.at-most-weekly'), 'high');
  assert.equal(lvl(m.requirements, 'remind.gentler-for-long-standing'), 'low');
  assert.equal(lvl(m.requirements, 'remind.after-a-week'), 'normal');
  assert.equal(lvl(m.noGos, 'multiple-contacts'), 'low');
  assert.equal(lvl(m.noGos, 'taking-payment'), 'high');
  assert.equal(lvl(m.constraints, 'existing-billing'), 'normal');
  // maybe is normal; changing a rating changes the level; no file means everything is normal
  const l = rate(fixtureLoaded(), { 'solution-spec.components.billing-service': 'maybe', 'solution-spec.constraints.existing-billing': 'review' });
  const m2 = buildModel(l);
  assert.equal(lvl(m2.components, 'billing-service'), 'normal');
  assert.equal(lvl(m2.constraints, 'existing-billing'), 'high');
  assert.equal(lvl(m2.components, 'client-directory'), 'normal');
  const none = fixtureLoaded();
  none.ratings = null;
  const m3 = buildModel(none);
  assert.ok([...m3.components, ...m3.requirements, ...m3.constraints, ...m3.noGos].every((x) => x.lvl === 'normal'));
});

test('attention: a Skip made of another text does not count, a higher level stays, and both are reported', () => {
  const l = fixtureLoaded();
  l.requirements.get('remind.gentler-for-long-standing').statement += ' Even on a holiday.';
  l.requirements.get('remind.at-most-weekly').statement += ' Even on a holiday.';
  l.presentation.notes.find((n) => n.key === 'small-enough').text = 'Something else.';
  delete l.ratings.items['solution-spec.no-gos.multiple-contacts'].of;
  const m = buildModel(l);
  const lvl = (list, key) => list.find((e) => e.key === key).lvl;
  assert.equal(lvl(m.requirements, 'remind.gentler-for-long-standing'), 'normal');
  assert.equal(lvl(m.requirements, 'remind.at-most-weekly'), 'high');
  assert.equal(lvl(m.notes, 'small-enough'), 'normal');
  assert.equal(lvl(m.noGos, 'multiple-contacts'), 'normal');
  assert.equal(lvl(m.notes, 'one-contact-per-client'), 'low');
  assert.match(problemLines(m).join('\n'), /Attention: \d+ ratings were made of another text .* unrated-items\.mjs/);
});

test('attention: a rating on a whole group does not reach the items under it', () => {
  const m = buildModel(rate(fixtureLoaded(), { 'requirements.remind': 'review' }));
  assert.ok(m.requirements.every((r) => r.lvl === 'normal'));
});

test('attention: the fixture folder review/attention.json is what the loader reads', () => {
  const l = fixtureLoaded();
  assert.equal(l.ratings.items['solution-spec.components.billing-service'].level, 'review');
});

test('attention: a note takes the rater\'s level; one in the presentation holds until it is rated, and is reported', () => {
  const m = buildModel(fixtureLoaded());
  const by = (id) => m.notes.find((n) => n.id === id);
  assert.equal(by('note-1').lvl, 'high');
  assert.equal(by('note-8').lvl, 'low');
  assert.equal(by('note-2').lvl, 'normal');
  const l = fixtureLoaded();
  l.presentation.notes[1].level = 'urgent';
  l.presentation.notes[0].level = 'low';
  l.presentation.notes[2].level = 'high';
  const held = buildModel(l);
  assert.equal(held.notes[0].lvl, 'high', 'the rating wins');
  assert.equal(held.notes[2].lvl, 'high', 'not rated yet');
  assert.match(held.problems.attention.join('\n'), /wording-is-a-skill's level comes from review\/attention\.json \(notes\.wording-is-a-skill\), not the presentation; remove it/);
  assert.match(held.problems.attention.join('\n'), /week-is-seven-days's level .* have the rater rate it/);
  assert.match(buildModel(l).problems.other.join('\n'), /note-2 has level "urgent"/);
});

test('check: an item-level attention entry is reported, and more than one item in five rated high', () => {
  assert.deepEqual(buildModel(fixtureLoaded()).problems.attention, []);
  const l = fixtureLoaded();
  l.presentation.attention.push({ on: 'solution-spec.components.send-reminders', level: 'high', why: 'x' });
  assert.match(buildModel(l).problems.attention.join(''), /attention\[0\] \(solution-spec\.components\.send-reminders\): item levels come from review\/attention\.json/);
  assert.equal(buildModel(l).components.find((c) => c.key === 'send-reminders').lvl, 'normal', 'the entry changes nothing');
  const many = rate(fixtureLoaded(), Object.fromEntries([['notes.wording-is-a-skill', 'review'], ...['billing-service', 'send-reminders', 'write-reminder', 'client-directory'].map((k) => [`solution-spec.components.${k}`, 'review']), ['solution-spec.connections.script-reads-billing', 'review'], ['solution-spec.connections.script-gets-wording', 'review']]));
  assert.match(problemLines(buildModel(many)).join(' '), /Attention: \d+ of 28 items are rated Look, more than one in five; aim for about one in seven/);
});
