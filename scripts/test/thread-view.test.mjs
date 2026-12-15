// The planner's references ({solution-spec...}) link inside the Markdown of
// replies and outcomes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import adapter from '../review-adapter.mjs';
import { treeHtml } from './tree-html.mjs';
import { markdown } from 'review-viewer/markdown.mjs';
import { buildModel } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

const m = buildModel(fixtureLoaded());
const md = (s) => treeHtml(markdown(s, adapter.linkOf(m)));
const REF = '{solution-spec.components.send-reminders}';

test('markdown: a reference still links in a paragraph and a list item, not in code', () => {
  assert.match(md(`see ${REF}`), /<a class="ref" href="#component-send-reminders"/);
  assert.match(md(`- first\n- see ${REF}`), /<li>see <a class="ref" href="#component-send-reminders"/);
  assert.match(md(`**${REF}**`), /<strong><a class="ref"/);
  assert.doesNotMatch(md(`\`${REF}\``), /<a /);
  assert.doesNotMatch(md(`\`\`\`\n${REF}\n\`\`\``), /<a /);
});
