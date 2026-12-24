import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { parse, stringify } from 'yaml';
import { renderDocPage } from '../doc-page.mjs';
import { buildModel, problemLines } from '../resolve.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

const outsideLines = (l) => problemLines(buildModel(l)).filter((x) => x.startsWith('Outside system'));
const lines = (edit = () => {}) => {
  const l = fixtureLoaded();
  edit(l.spec, l.presentation, l);
  return outsideLines(l);
};
const external = (location) => ({ kind: 'service', action: 'external', purpose: 'Does its part', location, 'relied-on-for': ['its part'], 'replace-with': 'Another one' });

// A reused component that sets up three hosted systems, named only in what it
// owns. (One of our own components is named after one of them.)
const foldedIn = (spec) => {
  spec.components['deploy-setup'] = {
    kind: 'script',
    action: 'reuse',
    purpose: 'Puts the script online',
    owns: ['the Quillbase database, the Signet0 tenant and the Nimbus Cloud project it runs in'],
    'does-not': ['change the script'],
    location: 'https://example.com/deploy-setup',
  };
  spec.components['signet0-roles'] = { ...spec.components['deploy-setup'], purpose: 'Adds roles', owns: ['the roles'] };
  for (const to of ['deploy-setup', 'signet0-roles']) {
    spec.connections[`uses-${to}`] = { from: 'components.send-reminders', to: `components.${to}`, uses: ['its work'], 'contract-owner': `components.${to}` };
  }
};
const named = (out) => out.map((x) => /"([^"]+)"/.exec(x)?.[1]).sort();

test('hosted systems named only in what a reused component owns are each reported', () => {
  const out = lines(foldedIn);
  assert.deepEqual(named(out), ['Nimbus Cloud', 'Quillbase', 'Signet0']);
  assert.match(out.find((x) => x.includes('Quillbase')), /components\.deploy-setup\.owns/);
});

// The real miss: the plan never names the systems, only what they are for.
const unnamed = (spec, pres) => {
  foldedIn(spec);
  spec.components['deploy-setup'].owns = ['the service\'s hosting, database and sign-in'];
  spec.connections['billing-put-online'] = { from: 'components.billing-service', to: 'components.deploy-setup', uses: ['be put online'], 'contract-owner': 'components.deploy-setup' };
  delete pres['relies-on'];
};

test('a service put online by a reused component has to say who runs its hosting, data and sign-in', () => {
  const out = lines(unnamed);
  assert.deepEqual(out.map((x) => /billing-service's ([\w-]+)/.exec(x)?.[1]), ['hosting', 'data', 'sign-in']);
});

test('relies-on: a component of ours is no answer, and an external one needs a connection from the service', () => {
  const withAnswer = (as, edit = () => {}) => lines((spec, pres) => {
    unnamed(spec, pres);
    pres['relies-on'] = { 'billing-service': { hosting: 'ourselves', data: as, 'sign-in': 'undecided' } };
    edit(spec);
  });
  assert.match(withAnswer('solution-spec.components.deploy-setup').join('\n'), /data.*not an external component/);
  assert.match(withAnswer('set up by deploy-setup').join('\n'), /data.*not an external component/);
  assert.match(withAnswer('solution-spec.components.email-provider').join('\n'), /no connection goes from billing-service/);
  assert.deepEqual(withAnswer('solution-spec.components.email-provider', (spec) => {
    spec.connections['billing-keeps-data'] = { from: 'components.billing-service', to: 'components.email-provider', uses: ['keep data'], 'contract-owner': 'components.email-provider' };
  }), []);
});

test('an approved plan with no relies-on gets one line, and one that is half filled in gets the rest', () => {
  const approved = (pres2) => lines((spec, pres, l) => { l.isDraft = false; delete pres['relies-on']; Object.assign(pres, pres2); });
  assert.deepEqual(approved({}), ["Outside system: relies-on doesn't say who runs the hosting, data and sign-in of billing-service"]);
  assert.equal(approved({ 'relies-on': { 'billing-service': { hosting: 'ourselves' } } }).length, 2);
});

test('names in the places a planner would slip one in are found', () => {
  const owns = (line) => named(lines((spec) => { spec.components['send-reminders'].owns = [line]; }));
  assert.deepEqual(owns('the hosted systems: Neon, Clerk and Vercel'), ['Clerk', 'Neon', 'Vercel']);
  assert.deepEqual(owns('a hosted database (e.g. Neon) and sign-in (i.e. Clerk)'), ['Clerk', 'Neon']);
  assert.deepEqual(owns('rows in Cloud SQL, Neon-backed queues'), ['Cloud SQL', 'Neon']);
  assert.deepEqual(owns('README.md, 5MB files and JWTs'), []);
  const map = (edit) => named(lines((s, p) => edit(p.story)));
  assert.deepEqual(map((st) => { st[1].blocks[0].subtitles.bookkeeper = 'rows in Quillbase'; }), ['Quillbase']);
  assert.deepEqual(map((st) => { st[2].blocks[0].steps[0].label = 'stores in Quillbase'; }), ['Quillbase']);
  assert.deepEqual(map((st) => { st[5].blocks[0].steps[0].text = 'Set up Quillbase.'; }), ['Quillbase']);
});

test('accounting for one word of a name leaves the rest reported', () => {
  const out = lines((spec, pres) => {
    spec.constraints['existing-billing'].statement = 'Quillbase Postgres holds the data.';
    pres['outside-names'] = { Postgres: 'standard' };
  });
  assert.deepEqual(named(out), ['Quillbase Postgres']);
});

test('an external component does not cover what only shares its path or address ending', () => {
  const out = lines((spec) => {
    spec.components['email-provider'].location = 'https://mail.example.com/quillbase';
    spec.components['send-reminders'].owns = ['the Quillbase rows', 'the Mail account'];
  });
  assert.deepEqual(named(out), ['Quillbase']);
});

test('the page shows who runs what, undecided included, and wrong shapes are reported', () => {
  const l = fixtureLoaded();
  l.presentation['relies-on']['billing-service'].data = ['undecided'];
  assert.match(renderDocPage(buildModel(l)), /Who runs what each service needs/);
  assert.match(lines((s, p) => { p['outside-names'] = ['Neon']; }).join(), /outside-names in the presentation is not a mapping/);
  assert.match(lines((s, p) => { p['relies-on'].typo = {}; }).join(), /relies-on names typo/);
});

test('a plan that lists them, connected and drawn, passes', () => {
  assert.deepEqual(lines(), [], 'the fixture as it is');
  const out = lines((spec, pres) => {
    foldedIn(spec);
    Object.assign(spec.components, { signet0: external('https://signet0.example'), 'nimbus-cloud': external('https://nimbus.example'), database: external('https://quillbase.example') });
    for (const to of ['signet0', 'nimbus-cloud', 'database']) {
      spec.connections[`needs-${to}`] = { from: 'components.send-reminders', to: `components.${to}`, uses: ['its part'], 'contract-owner': `components.${to}` };
    }
    pres.story[1].blocks[0].layers.push(['signet0', 'nimbus-cloud', 'database'].map((k) => `solution-spec.components.${k}`));
  });
  assert.deepEqual(out, []);
});

test('an external component nothing connects to, or that no map draws, is reported', () => {
  const out = lines((spec) => { spec.components.signet0 = external('https://signet0.example'); });
  assert.equal(out.length, 2);
  assert.match(out[0], /signet0 .*no connection/);
  assert.match(out[1], /signet0 .*no map/);
});

test('names are read from statements, constraints, connections and the presentation', () => {
  const at = (edit) => lines(edit).join('\n');
  assert.match(at((s) => { s.constraints['existing-billing'].statement = 'Quillbase Cloud holds the data'; }), /"Quillbase Cloud".*constraints\.existing-billing/);
  assert.match(at((s) => { s.connections['script-sends-email'].uses = ['send through Quillbase']; }), /"Quillbase".*connections\.script-sends-email/);
  assert.match(at((s, p, l) => { l.requirements.get('remind.after-a-week').statement = 'It is kept in Quillbase.'; }), /"Quillbase".*requirements\.remind\.after-a-week/);
  assert.match(at((s, p) => { p.notes[1].text = 'It keeps its data on quillbase.io.'; }), /"quillbase\.io".*notes\.one-call-per-invoice/);
  assert.match(at((s, p) => { p.story[1].blocks[0].layers[0] = ['Quillbase', 'bookkeeper', null]; }), /"Quillbase".*story/);
});

test('what is out of the plan, plain capitals, standards, code and paths raise nothing', () => {
  assert.deepEqual(lines((spec) => {
    spec['no-gos']['taking-payment'].statement = 'Paying through Quillbase';
    spec.constraints['existing-billing'].statement = 'Every Monday the script reads a JSON file over HTTP. Nobody else does. See C:\\Agents\\Billing. This is https://Quillbase.example/Docs, `listOverdue`, {solution-spec.components.billing-service} and plan.yaml.';
  }), []);
});

test('outside-names accounts for a name, and only an external component can stand for a system', () => {
  const withNames = (names) => lines((spec, pres) => { foldedIn(spec); pres['outside-names'] = names; });
  assert.deepEqual(named(withNames({ Signet0: 'standard', 'nimbus cloud': 'client' })), ['Quillbase']);
  assert.ok(withNames({ Quillbase: 'solution-spec.components.email-provider' }).every((x) => !x.includes('Quillbase')));
  assert.match(withNames({ Quillbase: 'solution-spec.components.deploy-setup' }).join('\n'), /"Quillbase".*not an external component/);
  assert.match(withNames({ Quillbase: 'set up by deploy-setup' }).join('\n'), /"Quillbase".*set up by deploy-setup/);
});

test('an approved plan with no outside-names gets its names in one line', () => {
  const out = lines((spec, pres, l) => { foldedIn(spec); l.isDraft = false; });
  assert.equal(out.length, 1);
  assert.match(out[0], /3 names .*Nimbus Cloud, Quillbase, Signet0/);
});

test('the page shows them in its check results', () => {
  const l = fixtureLoaded();
  foldedIn(l.spec);
  assert.match(renderDocPage(buildModel(l)), /Systems someone else runs/);
});

test('the presentation schema takes outside-names', () => {
  const schema = JSON.parse(readFileSync(new URL('../../references/presentation.schema.json', import.meta.url), 'utf8'));
  const validate = new Ajv({ strict: true }).compile(schema);
  const pres = fixtureLoaded().presentation;
  assert.ok(validate({ ...pres, 'outside-names': { MCP: 'standard', Quillbase: 'solution-spec.components.database' } }));
  assert.ok(!validate({ ...pres, 'outside-names': { Quillbase: 'set up by deploy-setup' } }));
  const all = { hosting: 'ourselves', data: 'solution-spec.components.database', 'sign-in': 'none' };
  assert.ok(validate({ ...pres, 'relies-on': { api: all } }));
  assert.ok(!validate({ ...pres, 'relies-on': { api: { hosting: 'none' } } }));
});

test('the command reports before there is a presentation, and --all lists how each name is accounted for', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'outside-'));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    const file = path.join(dir, 'spec', 'solution-spec.draft.yaml');
    const spec = parse(readFileSync(file, 'utf8'));
    foldedIn(spec);
    writeFileSync(file, stringify(spec));
    rmSync(path.join(dir, 'review'), { recursive: true });
    const run = (...args) => spawnSync(process.execPath, [fileURLToPath(new URL('../outside-systems.mjs', import.meta.url)), dir, ...args], { encoding: 'utf8' });
    const bad = run();
    assert.equal(bad.status, 1, bad.stderr);
    for (const n of ['Quillbase', 'Signet0', 'Nimbus Cloud']) assert.match(bad.stdout, new RegExp(n));
    assert.match(run('--all').stdout, /Quillbase: not accounted for/);
    cpSync(FIXTURE, dir, { recursive: true });
    const good = run();
    assert.equal(good.status, 0, good.stdout + good.stderr);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
