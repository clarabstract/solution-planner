// The progress widget goes into the page the review server serves, after the
// client script, and nowhere else: not the static export, not the error page.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { render } from '../render-review.mjs';
import { startServer } from '../review-server.mjs';
import { FIXTURE } from './helpers.mjs';

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'progress-widget-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}

const WIDGET = /The review server's progress widget/;

test('the served page has the progress widget after the client; the static export does not', async () => {
  const dir = copyFixture();
  const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  try {
    const html = await (await fetch(s.url)).text();
    assert.match(html, WIDGET);
    assert.ok(html.indexOf("The review server's client script") < html.search(WIDGET), 'widget comes after review-client.js');
    // the question index: its tab, and item-actions' hooks it uses to open a thread and share "new"
    assert.match(html, /id: 'pw-tab-qs'/);
    assert.match(html, /window\.itemActions = \{ open: openThread, isNew: isNew, newOutcomes: newOutcomes, markAllSeen: markAllSeen \}/);
    // "Mark all as read": under the panel's "more" menu, shown only while something is new, and only with item-actions to do it
    assert.match(html, /cls: 'pw-menuitem pw-allread', role: 'menuitem', text: 'Mark all as read'/);
    assert.match(html, /var canClear = Boolean\(nFresh && window\.itemActions && window\.itemActions\.markAllSeen\);/);
    // read marks are the server's (state.seen), not this browser's
    assert.doesNotMatch(html, /localStorage\.getItem\('review-ia-seen/);
    assert.match(html, /new CustomEvent\('itemactions:seen'\)/);
    assert.doesNotMatch(render(dir).html, WIDGET);
  } finally {
    await s.close();
  }
});

test('the error page has the client but not the progress widget', async () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'presentation.yaml'), 'summary: [unclosed\n');
  const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  try {
    const html = await (await fetch(s.url)).text();
    assert.match(html, /The page can't be rendered/);
    assert.match(html, /The review server's client script/);
    assert.doesNotMatch(html, WIDGET);
  } finally {
    await s.close();
  }
});

test('the pill says how many are left, not which one this is', async () => {
  const dir = copyFixture();
  const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  try {
    const html = await (await fetch(s.url)).text();
    assert.ok(html.includes("open.length + ' left to decide' : 'All decided'"));
    assert.ok(!html.includes(" of ' + total + ' to decide"));
  } finally {
    await s.close();
  }
});
