// Cases are reviewed up front only for high requirements: what the page shows,
// and what the served page's scripts add. The scripts need a page to run, so
// their rules are checked in the source.
import { scriptUrl } from './helpers.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { renderPage as renderMarked } from '../page.mjs';
import { withoutMarkers } from './helpers.mjs';
const renderPage = (...a) => withoutMarkers(renderMarked(...a));
import { buildModel } from '../resolve.mjs';
import { fixtureLoaded, rate } from './helpers.mjs';

const read = (name) => readFileSync(scriptUrl(name), 'utf8').replace(/\r\n/g, '\n');
const html = renderPage(buildModel(fixtureLoaded()));
const entries = [...html.matchAll(/<article class="req lvl-([a-z]+)" id="requirement-[^"]+">[\s\S]*?<\/article>/g)];

test('the cases control says "unreviewed" on every requirement that is not high, and on no high one', () => {
  assert.ok(entries.some((e) => e[1] === 'high') && entries.some((e) => e[1] !== 'high'));
  for (const [entry, level] of entries) {
    assert.equal(/<summary>[^<]*case[^<]*<span class="case-state"> · unreviewed<\/span><\/summary>/.test(entry), level !== 'high', entry.slice(0, 80));
  }
  // folded as before
  assert.doesNotMatch(html, /<details class="req-more[^>]* open/);
});

test('a requirement rated high through its group is high too: no mark', () => {
  const loaded = fixtureLoaded();
  rate(loaded, Object.fromEntries([...loaded.requirements.keys()].filter((k) => k.startsWith('remind.')).map((k) => [`requirements.${k}`, 'review'])));
  const out = renderPage(buildModel(loaded));
  const grouped = [...out.matchAll(/<article class="req lvl-high" id="requirement-remind\.[^"]+">[\s\S]*?<\/article>/g)];
  assert.ok(grouped.length > 1);
  for (const [entry] of grouped) assert.doesNotMatch(entry, /unreviewed/);
});

test('"cases reviewed" and the missing-case box are made only for a high requirement; saved ones still show elsewhere', () => {
  const client = read('review-client.js');
  assert.match(client, /requirementControls\(it\.on, node\.getAttribute\('data-attention'\) === 'high'\)/);
  const routine = client.slice(client.indexOf('if (!high) {'), client.indexOf('var cb = el('));
  assert.match(routine, /data-rv-reviewed/);
  assert.match(routine, /data-rv-missing/);
  assert.doesNotMatch(routine, /data-rv-cases|add a missing case/);
});

test('the widget counts and lists high requirements whose cases are not reviewed, and opens them', () => {
  const widget = read('progress-widget.js');
  assert.match(widget, /if \(!node \|\| node\.getAttribute\('data-attention'\) !== 'high' \|\| !node\.hasAttribute\('data-cases'\)\) return null;/);
  assert.match(widget, /return a\.cases !== 'reviewed' \|\| c\.again; \}\);/);
  assert.match(widget, /var total = notes\.length \+ cases\.length \+ lists\.length;/);
  assert.match(widget, /'Read the ' \+ plural\(n\.n, 'case'\) \+ ' of ' \+ n\.key/);
  assert.match(widget, /show\(req, 'start', req\.querySelector\(':scope > \[data-cases-fold\]'\)\)/);
});
