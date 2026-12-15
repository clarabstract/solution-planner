import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { commitRecords } from '../commit-records.mjs';

const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim();

function write(dir, file, text) {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), text);
}

function folder({ repo = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'commit-records-'));
  if (repo) {
    git(dir, 'init', '-q');
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'user.email', 'test@example.com');
    git(dir, 'config', 'commit.gpgsign', 'false');
  }
  write(dir, 'spec/solution-spec.yaml', 'solution: x\n');
  write(dir, 'review/provenance.yaml', 'A:\n  origin: own\n');
  write(dir, 'review/attention.json', '{}\n');
  write(dir, 'review/answers.yaml', 'answers: []\n');
  write(dir, 'review/server.json', '{}\n');
  write(dir, 'findings/one.md', 'x\n');
  return dir;
}

const ASSET_IGNORE = fs.readFileSync(new URL('../../assets/solution-folder/.gitignore', import.meta.url), 'utf8');

test('commits the records and nothing else', () => {
  const dir = folder();
  write(dir, '.gitignore', ASSET_IGNORE);
  write(dir, 'review/questions.yaml', 'questions: []\n');
  git(dir, 'add', '.gitignore', 'spec');
  git(dir, 'commit', '-q', '-m', 'Plan');
  write(dir, 'spec/solution-spec.yaml', 'solution: y\n');

  const result = commitRecords(dir);
  assert.equal(result.status, 'COMMITTED');
  assert.deepEqual(result.notes, []);
  assert.deepEqual(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(),
    ['review/answers.yaml', 'review/attention.json', 'review/provenance.yaml']);
  // An in-place revision still shows as uncommitted, and the working files
  // the asset .gitignore names stay out of sight.
  assert.equal(git(dir, 'status', '--porcelain'), 'M spec/solution-spec.yaml');
  assert.equal(commitRecords(dir).status, 'UNCHANGED');
});

test('says so when there is no repository', () => {
  const result = commitRecords(folder({ repo: false }));
  assert.equal(result.status, 'NO-HISTORY');
  assert.match(result.detail, /not in a git repository/);
});

test('a folder still ignoring answers.yaml is reported, and the other records go in', () => {
  const dir = folder();
  write(dir, '.gitignore', 'review/answers.yaml\nreview/server.json\nfindings/\n');
  const result = commitRecords(dir);
  assert.equal(result.status, 'COMMITTED');
  assert.match(result.notes.join('\n'), /IGNORED review\/answers\.yaml/);
  assert.deepEqual(git(dir, 'show', '--name-only', '--format=', 'HEAD').split('\n').sort(),
    ['review/attention.json', 'review/provenance.yaml']);
});

test('a repository that ignores spec/ keeps the records out too', () => {
  const dir = folder();
  write(dir, '.gitignore', 'spec/\n');
  assert.equal(commitRecords(dir).status, 'NO-HISTORY');
  assert.throws(() => git(dir, 'rev-parse', 'HEAD'));
});
