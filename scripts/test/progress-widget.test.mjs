// The progress widget is part of the page the review server serves, and
// nowhere else: not the static export, not the error page. What it counts
// and lists is the planner's own items.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { render } from '../render-review.mjs';
import { FIXTURE } from './helpers.mjs';
import { servedPage } from './served-page.mjs';

test('the served page runs the progress widget; the static export carries no client at all', async () => {
  const p = await servedPage();
  try {
    assert.deepEqual(p.errors, []);
    assert.equal((p.html.match(/<script data-review-client>/g) || []).length, 1);
    assert.deepEqual(p.all('.pw-tab').map((t) => t.textContent.replace(/\d+/, 'N')), ['To decide (N)', 'Questions (N)']);
    assert.ok(p.q('#pw-tab-qs'), 'the question index tab');
    assert.ok(p.all('.pw-item').length > 0);
  } finally {
    await p.close();
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'progress-static-'));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    assert.doesNotMatch(render(dir).html, /data-review-client/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the error page has the client but not the progress widget', async () => {
  const p = await servedPage({ broken: true });
  try {
    assert.match(p.html, /The page can't be rendered/);
    assert.equal((p.html.match(/<script data-review-client>/g) || []).length, 1);
    assert.equal(p.q('.pw-pill'), null);
    assert.equal(p.q('.pw-panel'), null);
  } finally {
    await p.close();
  }
});

test('the pill says how many are left, not which one this is', async () => {
  const p = await servedPage();
  try {
    const left = p.all('.pw-tab')[0].textContent.match(/\((\d+)\)/)[1];
    assert.equal(p.q('.pw-pill-text').textContent, `${left} left to decide`);
  } finally {
    await p.close();
  }
});
