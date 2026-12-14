// The marked places and ids of the review page, collected and compared, on
// every folder the tests have: the fixtures, a slice and the template.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectMarkers, compareMarkers, countTargets, parityFolders, renderHtml } from './page-markers.mjs';

test('compareMarkers reports missing and extra tuples and ids, and honours the allowlist', () => {
  const oldHtml = '<main id="top"><section id="a" data-target="at:a" data-accepts="comment"></section><p id="b" data-target="note:n" data-accepts="comment answer" data-attention="high" data-target-head></p><p data-target="note:n" data-accepts="comment answer" data-attention="high"></p></main>';
  const newHtml = '<main id="top"><section id="a" data-target="at:a" data-accepts="comment"></section><p id="c" data-target="note:n" data-accepts="comment answer" data-attention="high"></p><i data-target="on:x" data-accepts="cases" data-cases="2"></i></main>';
  assert.equal(compareMarkers(oldHtml, oldHtml), '');
  const diff = compareMarkers(oldHtml, newHtml);
  assert.match(diff, /missing 1x \(old 1, new 0\): note:n \| accepts=comment answer \| attention=high \| about= \| cases= \| head=yes/);
  assert.match(diff, /extra 1x \(old 0, new 1\): on:x \| accepts=cases \| attention= \| about= \| cases=2 \| head=no/);
  assert.match(diff, /missing id: b/);
  assert.match(diff, /extra id: c/);
  assert.doesNotMatch(diff, /at:a/);
  const allowed = compareMarkers(oldHtml, newHtml, { allow: { tuples: [/^on:/, /head=yes$/], ids: ['b', /^c$/] } });
  assert.equal(allowed, '');
  // a count change on a repeated tuple is a difference
  assert.match(compareMarkers(oldHtml, oldHtml.replace('</main>', '<p data-target="note:n" data-accepts="comment answer" data-attention="high"></p></main>')), /extra 1x \(old 1, new 2\)/);
});

const folders = parityFolders();

for (const { name, dir } of folders) {
  test(`${name}: the page has marked targets and ids, and renders the same twice`, () => {
    const html = renderHtml(dir);
    const m = collectMarkers(html);
    assert.ok(countTargets(m) >= 3, `${name}: ${countTargets(m)} targets`);
    assert.ok(m.ids.size >= 3, `${name}: ${m.ids.size} ids`);
    assert.equal(compareMarkers(html, renderHtml(dir)), '');
  });
}

test('the adapter draws the served page, with the server part before </body>', async () => {
  const { default: adapter } = await import('../review-adapter.mjs');
  const { model } = adapter.load(folders[0].dir);
  const html = adapter.render(model, { bodyEnd: '<!--served-->' });
  assert.match(html, /<!--served-->\s*<\/body>/);
  assert.match(html, /class="doc-item/);
});
