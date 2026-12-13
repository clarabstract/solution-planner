// The phone menu: the page uses review-viewer's shared menu (menu.mjs). These check that the
// page carries its markup, stylesheet and script, and the planner's own pieces around it (the
// hooks, the pinned headings giving way to the bar). The behaviour is checked in a browser by
// hand. It must exist in the static export too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { MENU_BAR, MENU_CSS, MENU_DIALOG, MENU_SCRIPT } from 'review-viewer/menu.mjs';
import { render } from '../render-review.mjs';
import { CSS } from '../style.mjs';
import { FIXTURE, allIds, balanceErrors } from './helpers.mjs';

const { html } = render(FIXTURE);
const script = readFileSync(new URL('../page-script.js', import.meta.url), 'utf8');

test('the page has the shared menu bar and an empty modal panel; the contents nav stays in the layout without script', () => {
  assert.deepEqual(balanceErrors(html), []);
  assert.ok(html.includes(MENU_BAR));
  assert.ok(html.includes(MENU_DIALOG));
  // the nav is not in the panel in the markup: the script moves the one nav in and out
  assert.equal((html.match(/<nav class="toc-nav"/g) ?? []).length, 1);
  assert.ok(html.indexOf('<nav class="toc-nav"') < html.indexOf('<dialog'));
  // the button comes first in the page, so it is the first stop for the keyboard
  assert.ok(html.indexOf('class="menu-btn"') < html.indexOf('<header class="top">'));
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length);
});

test('the shared stylesheet and script are on the page, the script after the page script', () => {
  assert.ok(CSS.includes(MENU_CSS));
  const at = html.indexOf(`<script>${MENU_SCRIPT}</script>`);
  assert.ok(at > 0);
  assert.ok(html.indexOf('window.reviewPage.menuEffect') < at, 'the hooks exist before the menu runs');
  // the sidebar's own media query is untouched
  assert.match(CSS, /@media \(min-width: 61em\) \{\n {2}\.layout \{ display: grid;/);
});

test('the page has no menu code of its own, only the hooks', () => {
  assert.doesNotMatch(script, /showModal|menu-btn|sessionStorage\.setItem\('review-menu/);
  const menu = script.slice(script.indexOf('// ---- The menu'));
  assert.match(menu, /window\.reviewPage\.beforeMenu = function \(\) \{\n\s+hidePop\(\);\n\s+follow\(\);/);
  assert.match(menu, /window\.reviewPage\.menuEffect = function \(\) \{/);
  assert.match(menu, /return out\.join\(' · '\);/);
});

test('choosing a comparison reloads the page, and the panel comes back open', () => {
  const changes = readFileSync(new URL('../changes-client.js', import.meta.url), 'utf8');
  assert.match(changes, /window\.reviewPage\.keepMenu\(\)/);
  assert.match(MENU_SCRIPT, /page\.keepMenu = function/);
});

test('below the sidebar breakpoint the bar takes the pinned section heading\'s place', () => {
  const narrow = CSS.slice(CSS.indexOf(MENU_CSS) + MENU_CSS.length);
  assert.match(narrow, /html\.menu-on main h2, html\.menu-on \.part > h3 \{ position: static; \}/);
  assert.match(narrow, /html\.menu-on section\.story\[id\][^{]*\{ scroll-margin-top: var\(--bar1\); \}/);
});

// The doc page's menu is review-viewer's (src/ui/Menu.jsx, tested there): the page only has to carry the bar and one nav.
test('doc page: the shared menu bar comes first and the one contents nav stays in the layout', () => {
  const doc = render(FIXTURE, { docPage: true }).html;
  // the inline browser bundle is script, not markup
  assert.deepEqual(balanceErrors(doc.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')), []);
  assert.ok(doc.includes(MENU_BAR));
  assert.equal((doc.match(/<nav class="toc-nav"/g) ?? []).length, 1);
  assert.ok(doc.indexOf('class="menu-btn"') < doc.indexOf('<header class="top"'));
  const ids = allIds(doc);
  assert.equal(new Set(ids).size, ids.length);
});
