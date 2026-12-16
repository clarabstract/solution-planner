// An item a finding made the planner change says which finding, from the
// provenance record (the finding's own file is deleted once the plan is approved).
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { toDoc } from '../doc-page.mjs';
import { loadSolution } from '../load.mjs';
import { buildModel } from '../resolve.mjs';
import { targetsOf } from '../review-targets.mjs';
import { FIXTURE } from './helpers.mjs';

const dir = mkdtempSync(path.join(os.tmpdir(), 'changed-because-'));
after(() => rmSync(dir, { recursive: true, force: true }));
cpSync(FIXTURE, dir, { recursive: true });
const itemsOf = (blocks) => blocks.flatMap((b) => (b.block === 'items' ? b.items.flatMap((i) => [i, ...itemsOf(i.blocks ?? [])]) : []));
const saying = (record) => {
  writeFileSync(path.join(dir, 'review/provenance.yaml'), typeof record === 'string' ? record : JSON.stringify(record));
  const items = toDoc(buildModel(loadSolution(dir))).sections.flatMap((s) => itemsOf(s.blocks));
  return Object.fromEntries(items.flatMap((i) => (i.blocks ?? []).filter((b) => /^Changed because/.test(b.text ?? '')).map((b) => [i.target.on, b])));
};
const because = { finding: 'page-size-default-unowned', package: 'graphql-command-runner' };

test('one item of each type says it, first under its head, and no other item does', () => {
  const all = targetsOf(buildModel(loadSolution(dir))).items;
  const refs = [...new Map(all.map((i) => [i.type, i.on])).values()];
  assert.ok(refs.length >= 4);
  const said = saying({ ...Object.fromEntries(refs.map((r) => [r, { origin: 'own', because }])), [all.find((i) => !refs.includes(i.on)).on]: { origin: 'own' } });
  assert.deepEqual(Object.keys(said).sort(), [...refs].sort());
  assert.deepEqual(said[refs[0]], { block: 'prose', lead: true, text: 'Changed because of the finding `page-size-default-unowned` in `graphql-command-runner`.' });
});

test('a record that can\'t be read, or a cause that isn\'t whole, says nothing', () => {
  const [{ on }] = targetsOf(buildModel(loadSolution(dir))).items;
  for (const record of ['a: [', '[]', { [on]: { origin: 'own', because: 'x' } }, { [on]: { origin: 'own', because: { finding: 'x' } } }]) assert.deepEqual(saying(record), {});
});
