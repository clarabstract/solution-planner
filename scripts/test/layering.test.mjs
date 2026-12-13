import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAGES, servedPage } from './served-page.mjs';

for (const { name, docPage } of PAGES) test(`${name}: a preview opened from inside the thread panel sits above it`, async () => {
  const p = await servedPage({ docPage });
  try {
    const css = p.all('style').map((s) => s.textContent).join('\n');
    const z = (rule) => {
      const m = css.match(new RegExp(`${rule.replace('.', '\\.')} \\{ position: absolute; z-index: (\\d+)`));
      assert.ok(m, `${rule} has a z-index in the served page`);
      return Number(m[1]);
    };
    // the classic page's own preview, or review-viewer's on the doc page
    assert.ok(z(docPage ? '.rv-peek' : '.note-pop') > z('.ia-panel'));
  } finally {
    await p.close();
  }
});
