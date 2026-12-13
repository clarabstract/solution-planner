// The parity harness: the marked places and ids of one renderer's review page
// against another's: the classic page against itself (the collector finds
// enough), then the ReviewDoc page (--doc-page) against the classic one.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { render } from '../render-review.mjs';
import { collectMarkers, compareMarkers, countTargets, parityFolders, renderClassic, renderDocPage } from './page-markers.mjs';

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
  test(`${name}: the classic page has marked targets and ids, and equals itself`, () => {
    const html = renderClassic(dir);
    const m = collectMarkers(html);
    assert.ok(countTargets(m) >= 3, `${name}: ${countTargets(m)} targets`);
    assert.ok(m.ids.size >= 3, `${name}: ${m.ids.size} ids`);
    assert.equal(compareMarkers(html, renderClassic(dir)), '');
    if (process.env.PARITY_COUNTS) console.log(`${name}: ${countTargets(m)} targets, ${m.ids.size} ids`);
  });
}

// What the doc page may do differently, each signed off in the step 3 plan
// (data/review-viewer-react-port/step3-plan.md) or listed for Clara's sign-off.
const docAllow = (model) => ({
  // ReviewDoc writes no data-attention for a normal level (the classic page
  // writes "normal"); the server sets it from the ratings either way.
  normalize: (key) => key.replace(' | attention=normal | ', ' | attention= | '),
  // A requirement listed in a component card is an occurrence of the
  // requirement, so it carries its cases count (data-cases) and gets the
  // "Cases reviewed" box in its cases fold; the classic card line has neither.
  adjustOld(document) {
    for (const el of document.querySelectorAll('[data-target^="on:requirements."]:not([data-cases])')) {
      const entry = document.querySelector(`[data-target="${el.getAttribute('data-target')}"][data-cases]`);
      if (entry) el.setAttribute('data-cases', entry.getAttribute('data-cases'));
    }
  },
  ids: [
    // previews: the doc page previews an item from its own element, not a <template>
    /^peek-/,
    // the classic "N notes" markers' bodies, which their previews pointed at
    /^marker-\d+$/,
    // the classic reference wrapper; its parts keep their ids (reference-components, ...)
    'reference',
    // the static export's fold of all a map's notes: the doc page folds them per
    // component, under the ids the classic fold's groups had (<block>-notes-<key>)
    ...model.sections.flatMap((s, si) => s.blocks.map((b, bi) => (b.type === 'map' && b.layers.flat().some((c) => c.key && model.notesByAnchor.has(`component:${c.key}`)) ? `s${si + 1}-b${bi + 1}-notes` : null))).filter(Boolean),
    // the contents sidebar's data, read by the browser bundle
    'review-doc-nav',
  ],
});

for (const { name, dir } of folders) {
  test(`${name}: the doc page has the classic page's marked targets and ids, except the allowlist`, () => {
    const { html, model } = render(dir);
    assert.equal(compareMarkers(html, renderDocPage(dir), { allow: docAllow(model) }), '');
  });
}

test('the doc adapter draws the served doc page, with the server part before </body>', async () => {
  const { default: docAdapter } = await import('../review-adapter-doc.mjs');
  const { model } = docAdapter.load(folders[0].dir);
  const html = docAdapter.render(model, { bodyEnd: '<!--served-->' });
  assert.match(html, /<!--served-->\s*<\/body>/);
  assert.match(html, /class="doc-item/);
  assert.notEqual(docAdapter.url, (await import('../review-adapter.mjs')).default.url);
});
