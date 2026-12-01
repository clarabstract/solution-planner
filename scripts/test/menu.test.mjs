// The phone menu: markup and source checks (the behaviour is checked in a browser by hand; see the
// menu section at the end of page-script.js). It must exist in the static export too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { render } from '../render-review.mjs';
import { CSS } from '../style.mjs';
import { FIXTURE, allIds, balanceErrors } from './helpers.mjs';

const { html } = render(FIXTURE);
const script = readFileSync(new URL('../page-script.js', import.meta.url), 'utf8');
const between = (s, a, b) => s.slice(s.indexOf(a), s.indexOf(b));

test('the page has a Menu button and an empty modal panel; the contents nav stays in the layout without script', () => {
  assert.deepEqual(balanceErrors(html), []);
  assert.match(html, /<button type="button" class="menu-btn" aria-label="Menu" aria-haspopup="dialog" aria-expanded="false">/);
  assert.match(html, /<dialog class="menu-dialog" aria-label="Menu">.*<button type="button" class="menu-close" aria-label="Close menu">/);
  assert.match(html, /<div class="menu-body"><\/div><\/dialog>/);
  // the nav is not in the panel in the markup: the script moves the one nav in and out
  assert.equal((html.match(/<nav class="toc-nav"/g) ?? []).length, 1);
  assert.ok(html.indexOf('<nav class="toc-nav"') < html.indexOf('<dialog'));
  // the button comes first in the page, so it is the first stop for the keyboard
  assert.ok(html.indexOf('class="menu-btn"') < html.indexOf('<header class="top">'));
  const ids = allIds(html);
  assert.equal(new Set(ids).size, ids.length);
});

test('the menu button and panel only exist below the sidebar breakpoint, and only with the script', () => {
  assert.match(CSS, /\.menu-btn, \.menu-dialog:not\(\[open\]\) \{ display: none; \}/);
  const narrow = between(CSS, '@media not all and (min-width: 61em)', '@keyframes menu-in');
  assert.match(narrow, /html\.menu-on \.menu-btn \{[^}]*position: fixed;[^}]*top: var\(--conn-h, 0px\);[^}]*left: 0;[^}]*width: 44px;[^}]*height: 44px/);
  assert.match(narrow, /html\.menu-on \{ --bar1: 44px; \}/);
  // the sidebar's own media query is untouched
  assert.match(CSS, /@media \(min-width: 61em\) \{\n  \.layout \{ display: grid;/);
  // below every popover, the thread panel, the diagram viewer and the banners
  const z = Number(/\.menu-btn \{[^}]*z-index: (\d+)/.exec(narrow)[1]);
  assert.ok(z > 4 && z < 15, 'above the pinned headings (4), below the progress widget (15)');
});

test('the panel slides in unless the reader prefers reduced motion; the page behind does not scroll', () => {
  assert.match(CSS, /@keyframes menu-in \{ from \{ transform: translateX\(-100%\); \}/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\) \{ \.menu-dialog\[open\] \{ animation: none; \} \}/);
  assert.match(CSS, /html\.menu-open \{ overflow: hidden;/);
  assert.match(CSS, /\.menu-dialog\[open\] \{[^}]*height: var\(--menu-h, 100dvh\)/); // shrinks to what the on-screen keyboard leaves
  assert.match(CSS, /\.menu-dialog::backdrop/);
});

test('the script moves the one nav, closes before a jump, and leaves history alone', () => {
  const menu = script.slice(script.indexOf('// ---- The menu'));
  assert.match(menu, /window\.matchMedia\('\(min-width: 61em\)'\)/); // the sidebar's breakpoint
  assert.match(menu, /body\.appendChild\(navEl\)/);
  assert.match(menu, /home\.insertBefore\(navEl, home\.firstChild\)/);
  assert.doesNotMatch(menu, /cloneNode|innerHTML/, 'no copy of the controls');
  assert.doesNotMatch(menu, /pushState|location\.hash|localStorage/, 'the menu keeps no state of its own; jumps and controls are the page\'s');
  assert.match(menu, /menuDlg\.showModal\(\)/);
  assert.match(menu, /menuBtn\.focus\(\{ preventScroll: true \}\)/); // focus returns to the button
  assert.match(menu, /if \(a && !a\.getAttribute\('target'\)\) closeMenu\(\)/); // a contents entry closes, then the page's own link handler jumps
  assert.match(menu, /e\.clientX < r\.left \|\| e\.clientX > r\.right/); // a tap outside closes
  assert.match(menu, /window\.addEventListener\('popstate', closeMenu\)/);
  assert.match(menu, /follow\(\);/); // the highlight is brought up to date when it opens
});

test('choosing a comparison reloads the page, and the panel comes back open for a few seconds', () => {
  const changes = readFileSync(new URL('../changes-client.js', import.meta.url), 'utf8');
  assert.match(changes, /window\.reviewPage\.keepMenu\(\)/);
  assert.match(script, /window\.reviewPage\.keepMenu = function \(\) \{ if \(menuDlg\.open\)/);
  assert.match(script, /Date\.now\(\) - at < 15000/);
});

test('the pinned headings leave room for the button, but the static Reference title and the changes strip do not', () => {
  assert.match(CSS, /html\.menu-on main h2, html\.menu-on \.part > h3 \{ padding-left: 36px; \}/);
  assert.match(CSS, /html\.menu-on main section\.reference > h2, html\.menu-on main \.chg-strip h2 \{ padding-left: 0; \}/);
});
