// The phone menu is review-viewer's (src/ui/Menu.jsx, tested there): the
// page only has to carry the bar and one contents nav, in the static export
// too.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../render-review.mjs';
import { FIXTURE, allIds, balanceErrors } from './helpers.mjs';

test('the shared menu bar comes first and the one contents nav stays in the layout', () => {
  const { html } = render(FIXTURE);
  // the inline browser bundle is script, not markup
  assert.deepEqual(balanceErrors(html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')), []);
  assert.ok(html.includes('<div class="menu-bar"><button type="button" class="menu-btn" aria-label="Menu"'));
  assert.equal((html.match(/<nav class="toc-nav"/g) ?? []).length, 1);
  // the button comes first in the page, so it is the first stop for the keyboard
  assert.ok(html.indexOf('class="menu-btn"') < html.indexOf('<header class="top"'));
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length);
});
