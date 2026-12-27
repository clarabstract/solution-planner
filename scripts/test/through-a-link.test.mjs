// Agents often start these through a link to the skill's folder. A script
// that doesn't notice it was started prints nothing and exits 0, which
// reads as "nothing wrong".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..');
for (const name of ['outside-systems.mjs', 'print-statements.mjs', 'render-review.mjs', 'review-server.mjs']) {
  test(`${name} runs when started through a link`, (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'link-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    symlinkSync(SCRIPTS, join(dir, 'scripts'), 'junction');
    const r = spawnSync(process.execPath, [join(dir, 'scripts', name)], { encoding: 'utf8', input: '', timeout: 60000 });
    assert.notEqual(r.stdout + r.stderr, '', 'it printed nothing');
  });
}
