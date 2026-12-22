// The ask/comment actions are part of the page the review server serves, and
// nowhere else: not the static export, not the error page.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { render } from '../render-review.mjs';
import { FIXTURE } from './helpers.mjs';
import { servedPage } from './served-page.mjs';

test(`the served page has Ask and Comment on the planner's targets; the static export has no review server part`, async () => {
  const p = await servedPage();
  try {
    assert.deepEqual(p.errors, []);
    const targets = p.all('.ia-acts').map((a) => a.getAttribute('data-target'));
    assert.ok(targets.some((t) => t.startsWith('note:')), 'on a note');
    assert.ok(targets.some((t) => t.startsWith('on:requirements.')), 'on a requirement');
    assert.ok(p.q('.ia-panel'));
  } finally {
    await p.close();
  }
  const dir = mkdtempSync(path.join(os.tmpdir(), 'item-actions-static-'));
  try {
    cpSync(FIXTURE, dir, { recursive: true });
    const html = render(dir).html;
    // the static export carries the bundle (its sidebar and folds), but no review server part
    assert.doesNotMatch(html, /window\.REVIEW_SERVER = |class="ia-acts/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test(`the error page has no item actions`, async () => {
  const p = await servedPage({ broken: true });
  try {
    assert.match(p.html, /The page can’t be rendered/);
    assert.ok(!p.q('.ia-acts'), 'no item actions');
    assert.ok(!p.q('.ia-panel'), 'no panel');
  } finally {
    await p.close();
  }
});
