// Cases are reviewed up front only for high requirements: what the page shows,
// and what the served page's browser bundle adds, run in jsdom.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JSDOM } from 'jsdom';
import { renderDocPage } from '../doc-page.mjs';
import { buildModel } from '../resolve.mjs';
import { fixtureLoaded, rate } from './helpers.mjs';
import { servedPage, waitFor } from './served-page.mjs';

// each requirement's own entry: [element, level]
const entriesOf = (loaded) => {
  const { document } = new JSDOM(renderDocPage(buildModel(loaded))).window;
  return [...document.querySelectorAll('article.doc-requirement[id^="requirement-"]')].map((e) => [e, e.getAttribute('data-attention') ?? 'normal']);
};

test('the cases control says "unchecked" on every requirement that is not high, and on no high one', () => {
  const entries = entriesOf(fixtureLoaded());
  assert.ok(entries.some((e) => e[1] === 'high') && entries.some((e) => e[1] !== 'high'));
  for (const [entry, level] of entries) {
    const state = entry.querySelector(':scope > details[data-cases-fold] > summary > [data-case-state]');
    assert.equal(state?.textContent ?? null, level !== 'high' ? ' · unchecked' : null, entry.id);
  }
  // folded as before
  assert.equal(entries.filter(([e]) => e.querySelector(':scope > details[data-cases-fold][open]')).length, 0);
});

test('a requirement rated high through its group is high too: no mark', () => {
  const loaded = fixtureLoaded();
  rate(loaded, Object.fromEntries([...loaded.requirements.keys()].filter((k) => k.startsWith('remind.')).map((k) => [`requirements.${k}`, 'review'])));
  const grouped = entriesOf(loaded).filter(([e, level]) => level === 'high' && e.id.startsWith('requirement-remind.'));
  assert.ok(grouped.length > 1);
  for (const [entry] of grouped) assert.doesNotMatch(entry.textContent, /unchecked/);
});

// a requirement wherever it is drawn with its cases, found by its markers on either page
const REQ = '[data-target^="on:requirements."][data-cases]';

test(`"cases reviewed" and the missing-case box are made only for a high requirement; saved ones still show elsewhere`, async () => {
  const p = await servedPage();
  try {
    assert.deepEqual(p.errors, []);
    const high = p.q(`${REQ}[data-attention="high"][id]`);
    assert.ok(high.querySelector('[data-rv-cases]'), 'a tick for a high requirement');
    assert.ok(high.querySelector('.rv-add-case'), 'and a box for a missing case');
    const routine = p.all(`${REQ}:not([data-attention="high"])`);
    assert.ok(routine.length > 0);
    for (const a of routine) {
      // booleans, not nodes: see jsdom-page.mjs
      assert.ok(!a.querySelector('[data-rv-cases]'), `no tick on ${a.id}`);
      assert.ok(!a.querySelector('.rv-add-case'), `no missing-case box on ${a.id}`);
    }
    assert.ok(routine.some((a) => a.querySelector('[data-rv-reviewed]') && a.querySelector('[data-rv-missing]')), 'what was saved still shows');
  } finally {
    await p.close();
  }
});

test(`the widget counts and lists high requirements whose cases are not reviewed, and opens them`, async () => {
  const p = await servedPage();
  try {
    const item = () => p.all('.pw-item').find((b) => /Read the 3 test cases of remind\.at-most-weekly/.test(b.textContent));
    assert.ok(item(), 'listed');
    const count = () => Number(p.all('.pw-tab')[0].textContent.match(/\((\d+)\)/)[1]);
    const before = count();
    const req = p.q('#requirement-remind\\.at-most-weekly');
    assert.equal(req.querySelector(':scope > [data-cases-fold]').open, false);
    item().click();
    await waitFor(() => req.querySelector(':scope > [data-cases-fold]').open, { message: 'the cases never opened' });
    // ticking them takes it off the list and off the count
    req.querySelector('[data-rv-cases]').click();
    await waitFor(() => !item(), { message: 'the ticked requirement stayed on the list' });
    await waitFor(() => count() === before - 1, { message: `the count stayed at ${count()}` });
  } finally {
    await p.close();
  }
});
