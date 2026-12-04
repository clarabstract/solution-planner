// The ask/comment actions go into the page the review server serves, after
// the client script, and nowhere else: not the static export, not the error page.
import { scriptUrl } from './helpers.mjs';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { render } from '../render-review.mjs';
import { startServer } from '../review-server.mjs';
import { FIXTURE } from './helpers.mjs';

const temps = [];
after(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });

function copyFixture() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'item-actions-'));
  temps.push(dir);
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'review', 'index.html'), { force: true });
  return dir;
}

const ACTIONS = /The review server's ask and comment actions/;

test('the served page has the item actions after the client; the static export does not', async () => {
  const dir = copyFixture();
  const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  try {
    const html = await (await fetch(s.url)).text();
    assert.match(html, ACTIONS);
    assert.ok(html.indexOf("The review server's client script") < html.search(ACTIONS), 'actions come after review-client.js');
    assert.doesNotMatch(render(dir).html, ACTIONS);
  } finally {
    await s.close();
  }
});

test('the error page has no item actions', async () => {
  const dir = copyFixture();
  writeFileSync(path.join(dir, 'review', 'presentation.yaml'), 'summary: [unclosed\n');
  const s = await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false });
  try {
    const html = await (await fetch(s.url)).text();
    assert.match(html, /The page can't be rendered/);
    assert.doesNotMatch(html, ACTIONS);
  } finally {
    await s.close();
  }
});

// Found walking the page as a reviewer: each was a dead end before.
const src = (f) => readFileSync(scriptUrl(f), 'utf8');

test('an overrule with no comment yet opens the note\'s comment box', () => {
  const rc = src('review-client.js');
  assert.match(rc, /if \(v !== 'overrule' \|\| same \|\| \(answers\[id\] \|\| \{\}\)\.comment\) return;/);
  assert.match(rc, /\[data-ia="comment"\], \[data-ia="view"\]\.ia-more/);
});

test('a question on something gone from the plan opens by the widget, to read only', () => {
  const ia = src('item-actions.js');
  assert.match(ia, /if \(!acts && opener && !names\[target\] && \(byTarget\[target\] \|\| \[\]\)\.length\) \{/);
  assert.match(ia, /q\('\.ia-p-acts'\)\.hidden = true;/);
  assert.match(ia, /'no longer in the ' \+ words\.work \+ ': ' \+ key/);
  const pw = src('progress-widget.js');
  assert.match(pw, /window\.itemActions\.open\(target, null, pill\)/);
  assert.match(pw, /'something no longer in the ' \+ words\.work/);
});

test('an outcome shown under a note counts as seen once on screen, not only when its panel opens', () => {
  const ia = src('item-actions.js');
  // the badge on the note's mark comes from outcomeNew, cleared only by markSeen
  assert.match(ia, /fresh: qs\.filter\(isNew\)\.length \+ \(outcomeNew\(id\) \? 1 : 0\)/);
  assert.match(ia, /seenWhenShown\(old, aside\.getAttribute\('data-target'\)\);/);
  assert.match(ia, /if \(!x\.isIntersecting\) return;\s*shown\.unobserve\(x\.target\);\s*markSeen\(\[\], x\.target\.iaTarget\);/);
  assert.match(ia, /if \(shown\) shown\.observe\(block\);\s*else markSeen\(\[\], id\);/);
});

test('the thread panel opens beside its item when there is room, and never under the top banner', () => {
  const ia = src('item-actions.js');
  assert.match(ia, /opener\.closest\('\[data-accepts\]\[data-target\^="note:"\], \[data-accepts\]\[data-target\^="finding:"\], \[data-accepts\]\[data-target\^="on:"\]'\)/);
  assert.match(ia, /if \(vw - hr - 20 >= w\) \{ left = hr \+ 12;/);
  assert.match(ia, /getPropertyValue\('--conn-h'\)/);
});
