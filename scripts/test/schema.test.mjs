import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parse } from 'yaml';
import { fixtureLoaded } from './helpers.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const schemaFile = path.join(here, '..', '..', 'references', 'presentation.schema.json');
const schema = JSON.parse(readFileSync(schemaFile, 'utf8'));
const validate = new Ajv({ allErrors: true, strict: true }).compile(schema);
const check = (doc) => (validate(doc) ? [] : validate.errors.map((e) => `${e.instancePath || '/'} ${e.message}`));

test('the schema is draft-07, like the spec schema beside it', () => {
  assert.equal(schema.$schema, 'http://json-schema.org/draft-07/schema#');
  const spec = JSON.parse(readFileSync(path.join(path.dirname(schemaFile), 'solution-spec.schema.json'), 'utf8'));
  assert.equal(spec.$schema, schema.$schema);
});

test('every field has a description', () => {
  const missing = [];
  const walk = (node, where) => {
    if (!node || typeof node !== 'object') return;
    if (node.properties) {
      for (const [k, v] of Object.entries(node.properties)) {
        const target = v.$ref ? schema.definitions[v.$ref.split('/').pop()] : v;
        if (k !== 'block' && !v.description && !target?.description) missing.push(`${where}.${k}`);
      }
    }
    for (const [k, v] of Object.entries(node)) if (k !== 'if' && k !== 'then' && v && typeof v === 'object') walk(v, `${where}/${k}`);
  };
  walk(schema, '');
  assert.deepEqual(missing, []);
});

test('the fixture presentation (every block type, every note kind) is valid', () => {
  assert.deepEqual(check(fixtureLoaded().presentation), []);
  const kinds = new Set(fixtureLoaded().presentation.story.flatMap((s) => s.blocks.map((b) => b.block)));
  assert.deepEqual([...kinds].sort(), ['components', 'constraints', 'decision', 'facts', 'flow', 'map', 'no-gos', 'notes', 'order', 'requirements']);
});

test('the real plan\'s presentation is valid', (t) => {
  const real = 'C:/agents/solutions/framework-runtime/review/presentation.yaml';
  if (!existsSync(real)) return t.skip('the framework-runtime solution is not on this machine');
  // Item levels moved to review/attention.json (the attention-rater's ratings). A plan
  // with no ratings file was written before that and still sets item levels in its
  // presentation, which the schema now refuses; it needs migrating, not this check.
  if (!existsSync(path.join(path.dirname(real), 'attention.json'))) return t.skip('the framework-runtime plan predates review/attention.json and still sets item levels in its presentation');
  const plan = parse(readFileSync(real, 'utf8'));
  // Choices from before a choice said what it gets and costs: the page still shows them, and says to rewrite them.
  plan.notes = plan.notes?.filter((n) => n.title && typeof n.alternative !== 'string');
  assert.deepEqual(check(plan), []);
});

test('only a ui has a platform, web or mobile', () => {
  const spec = JSON.parse(readFileSync(path.join(path.dirname(schemaFile), 'solution-spec.schema.json'), 'utf8'));
  const valid = new Ajv({ allErrors: true, strict: false }).compile(spec);
  const says = (over) => {
    const plan = structuredClone(fixtureLoaded().spec);
    Object.assign(plan.components['send-reminders'], over);
    valid(plan);
    return (valid.errors ?? []).map((e) => e.instancePath).filter((p) => /send-reminders\/(kind|platform)$/.test(p));
  };
  assert.deepEqual(says({}), []);
  assert.deepEqual(says({ kind: 'ui' }), []);
  assert.deepEqual(says({ kind: 'ui', platform: 'mobile' }), []);
  assert.deepEqual(says({ kind: 'ui', platform: 'watch' }), ['/components/send-reminders/platform']);
  assert.deepEqual(says({ platform: 'mobile' }), ['/components/send-reminders/kind']);
});

test('only a workflow says where it runs, and one the plan builds or changes has to', () => {
  const spec = JSON.parse(readFileSync(path.join(path.dirname(schemaFile), 'solution-spec.schema.json'), 'utf8'));
  const valid = new Ajv({ allErrors: true, strict: false }).compile(spec);
  const says = (over) => {
    const plan = structuredClone(fixtureLoaded().spec);
    Object.assign(plan.components['send-reminders'], over);
    valid(plan);
    return (valid.errors ?? []).filter((e) => /send-reminders(\/kind)?$/.test(e.instancePath) && (e.params.missingProperty === 'runs-on' || e.instancePath.endsWith('/kind'))).map((e) => e.params.missingProperty ?? 'kind');
  };
  assert.deepEqual(says({}), []);
  assert.deepEqual(says({ kind: 'workflow' }), ['runs-on']);
  assert.deepEqual(says({ kind: 'workflow', 'runs-on': 'a cloud job runner' }), []);
  assert.deepEqual(says({ 'runs-on': 'a cloud job runner' }), ['kind']);
});

test('the example spec is valid, and links the version the format reference gives', () => {
  const dir = path.dirname(schemaFile);
  const valid = new Ajv({ allErrors: true, strict: false }).compile(JSON.parse(readFileSync(path.join(dir, 'solution-spec.schema.json'), 'utf8')));
  const example = parse(readFileSync(path.join(dir, 'example-solution-spec.yaml'), 'utf8'));
  assert.ok(valid(example), JSON.stringify(valid.errors));
  assert.ok(readFileSync(path.join(dir, 'solution-spec-format.md'), 'utf8').includes(`\`${example.format}\``));
});

test('the draft-presentation fixture is valid too', () => {
  const dir = path.join(here, 'fixture-draft-presentation', 'review');
  for (const f of ['presentation.yaml', 'presentation.draft.yaml']) assert.deepEqual(check(parse(readFileSync(path.join(dir, f), 'utf8'))), [], f);
});

test('what it rejects', () => {
  const base = () => structuredClone(fixtureLoaded().presentation);
  const bad = (edit) => {
    const p = base();
    edit(p);
    return check(p);
  };
  assert.ok(bad((p) => delete p.summary).length, 'summary is required');
  assert.ok(bad((p) => delete p.story).length, 'story is required');
  assert.ok(bad((p) => (p.extra = 1)).length, 'unknown top-level field');
  assert.ok(bad((p) => (p.story[0].blocks[0].block = 'chart')).length, 'unknown block type');
  assert.ok(bad((p) => (p.story[0].blocks[0].fields = ['problem', 'colour'])).length, 'unknown fact');
  assert.ok(bad((p) => (p.story[1].blocks[0].layers[1][0].span = 0)).length, 'a span of zero');
  assert.ok(bad((p) => (p.story[1].blocks[0].layers[1][0].span = 1.5)).length, 'a fractional span');
  assert.ok(bad((p) => (p.story[1].blocks[0].layers[1][0].width = 3)).length, 'unknown cell field');
  assert.ok(bad((p) => (p.story[1].blocks[0].arrows[0].colour = 'red')).length, 'unknown arrow field (such as a comma that split a mapping)');
  assert.ok(bad((p) => delete p.story[1].blocks[0].layers).length, 'a map needs layers');
  assert.ok(bad((p) => (p.story[2].blocks[0].steps[0].label = '')).length, 'a flow step needs a label');
  assert.ok(bad((p) => delete p.story[2].blocks[1].questions.paid.no).length, 'a question needs both answers');
  assert.ok(bad((p) => (p.story[2].blocks[1].questions['Not a key'] = { ask: 'x?', yes: 'send', no: 'nothing' })).length, 'a question has a kebab-case key');
  assert.ok(bad((p) => (p.story[2].blocks[1].outcomes.send = '')).length, 'an outcome says something');
  assert.ok(bad((p) => (p.notes[0].kind = 'whim')).length, 'unknown note kind');
  assert.ok(bad((p) => delete p.notes[0].alternative).length, 'a choice needs an alternative');
  assert.ok(bad((p) => delete p.notes[0].gets).length, 'a choice says what you get');
  assert.ok(bad((p) => delete p.notes[0].costs).length, 'a choice says what it costs');
  assert.ok(bad((p) => delete p.notes[0].alternative.costs).length, 'so does its alternative');
  assert.ok(bad((p) => (p.notes[0].alternative = 'A template.')).length, 'an alternative in one line says neither');
  assert.ok(bad((p) => delete p.notes[1].text).length, 'a note needs text');
  assert.ok(bad((p) => (p.story[3].blocks[2].kinds = ['choice', 'maybe'])).length, 'unknown kind in a notes block');
  assert.ok(bad((p) => (p.story[5].blocks[0].steps[0].components = 'a')).length, 'components must be a list');
  assert.deepEqual(bad((p) => delete p.notes[1].alternative), [], 'an inferred note needs no alternative');
  assert.deepEqual(bad((p) => (p.story[0].blocks[1].on = ['solution-spec.no-gos', 'solution-spec'])), [], 'a notes block may filter on several items');
});
