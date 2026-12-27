// What a specialist decided or agreed with needs its cases checked by a test
// specialist, as they are now, before anything is built on them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { stringify } from 'yaml';
import { uncheckedCases } from '../unchecked-cases.mjs';
import { FIXTURE, fixtureLoaded } from './helpers.mjs';

const ON = 'requirements.remind.after-a-week';
const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'unchecked-cases.mjs');
const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

const decided = { origin: 'specialist', specialist: 'security', decision: 'd' };
const find = (entry, loaded = fixtureLoaded()) => uncheckedCases(loaded, { [ON]: entry });
const checked = (of, over = {}) => ({ ...decided, 'cases-checked': { by: 'test-adequacy', outcome: 'adequate', of, ...over } });

test('only what a specialist decided or agreed with needs it', () => {
  for (const entry of [decided, { origin: 'told', quote: 'q', 'specialist-review': { outcome: 'agrees' } }, { origin: 'told', quote: 'q', 'specialist-review': { outcome: 'decided' } }]) assert.deepEqual(find(entry).map((u) => u.ref), [ON]);
  for (const entry of [undefined, { origin: 'own' }, { origin: 'told', quote: 'q' }, { origin: 'own', 'specialist-review': { outcome: 'cant-decide' } }, { origin: 'own', 'specialist-review': { outcome: 'needs-approval' } }]) assert.deepEqual(find(entry), []);
});

test('a check counts only for the wording and cases it was made on', () => {
  const [{ of }] = find(decided);
  assert.deepEqual(find(checked(of)), []);
  assert.deepEqual(find(checked(of, { outcome: 'corrected' })), []);
  assert.match(find(checked('other'))[0].why, /changed since/);
  const reworded = fixtureLoaded();
  reworded.requirements.get('remind.after-a-week').statement += ' Even on a holiday.';
  assert.match(find(checked(of), reworded)[0].why, /changed since/);
  assert.match(find(checked(of, { by: '' }))[0].why, /nobody/);
  assert.match(find(checked(of, { outcome: 'weak' }))[0].why, /nobody/);
});

test('a requirement with no cases is not checked', () => {
  const l = fixtureLoaded();
  l.requirements.get('remind.after-a-week').items = [];
  assert.match(find(checked('x'), l)[0].why, /no cases/);
});

test('the command: 1 while any is left, 0 when none is, 2 with no record, and never a case', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'unchecked-cases-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  const record = path.join(dir, 'review', 'provenance.yaml');
  const run = () => spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8' });
  rmSync(record, { force: true });
  assert.equal(run().status, 2);
  writeFileSync(record, stringify({ [ON]: decided }));
  const r = run();
  assert.equal(r.status, 1, r.stderr);
  const of = /^requirements\.remind\.after-a-week \[of ([\w-]{16})\]: nobody/.exec(r.stdout)?.[1];
  assert.ok(of, r.stdout);
  assert.doesNotMatch(r.stdout + r.stderr, /\b(Given|When|Then)\b/);
  writeFileSync(record, stringify({ [ON]: checked(of) }));
  assert.equal(run().status, 0);
});
