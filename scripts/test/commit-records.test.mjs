// The planner's commit-records.mjs only finds spec-component's shared
// script and runs it as --kind plan; the shared script's own tests cover
// what is committed. This checks the finding, and one real run against the
// folder .gitignore this skill copies in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findShared } from '../commit-records.mjs';

const SCRIPT = fileURLToPath(new URL('../commit-records.mjs', import.meta.url));
const SIBLING = path.resolve(path.dirname(SCRIPT), '../../spec-component');
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

function write(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

test('finds the shared script by flag, then SPEC_COMPONENT_DIR, then the sibling skill folder', () => {
  const sibling = findShared({ env: '' });
  if (sibling instanceof Error) assert.match(sibling.message, /skill folder next to solution-planner/);
  else assert.equal(sibling, path.join(SIBLING, 'scripts', 'commit-records.mjs'));
  const fake = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-component-'));
  write(fake, 'scripts/commit-records.mjs', '');
  assert.equal(findShared({ env: fake }), path.join(fake, 'scripts', 'commit-records.mjs'));
  const missing = path.join(fake, 'nowhere');
  assert.match(findShared({ env: fake, flag: missing }).message, /from --spec-component/);
  assert.match(findShared({ env: missing }).message, /from SPEC_COMPONENT_DIR\)\. .*Nothing was committed/);
});

test('says so, committing nothing, when the shared script is missing', () => {
  const r = spawnSync(process.execPath, [SCRIPT, os.tmpdir()], { encoding: 'utf8', env: { ...process.env, SPEC_COMPONENT_DIR: path.join(os.tmpdir(), 'no-such-skill') } });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Can't find the shared commit script/);
});

test('commits a solution folder\'s records through the shared script', { skip: !fs.existsSync(path.join(SIBLING, 'scripts/commit-records.mjs')) && 'spec-component is not installed next to this skill' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-records-'));
  git(dir, 'init', '-q');
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  git(dir, 'config', 'commit.gpgsign', 'false');
  write(dir, '.gitignore', fs.readFileSync(new URL('../../assets/solution-folder/.gitignore', import.meta.url), 'utf8'));
  write(dir, 'spec/solution-spec.yaml', 'solution: x\n');
  git(dir, 'add', '.gitignore', 'spec');
  git(dir, 'commit', '-q', '-m', 'Plan');
  write(dir, 'review/provenance.yaml', 'A:\n  origin: own\n');
  write(dir, 'review/attention.json', '{}\n');
  write(dir, 'review/answers.yaml', 'answers: []\n');
  write(dir, 'review/questions.yaml', 'questions: []\n');
  write(dir, 'review/server.json', '{}\n');
  write(dir, 'findings/one.md', 'x\n');
  const env = { ...process.env };
  delete env.SPEC_COMPONENT_DIR;
  const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: 'utf8', env });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^COMMITTED \w+ review\/provenance\.yaml review\/attention\.json review\/answers\.yaml\n$/);
  assert.match(git(dir, 'log', '-1', '--format=%s'), /plan came from/);
  assert.equal(git(dir, 'status', '--porcelain'), '');
});
