// The Markdown subset of replies and outcomes, the split of a reply's
// parenthesised metadata lines, and the thread markup every place shares.
import { scriptUrl } from './helpers.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import { rich } from '../links.mjs';
import { markdown, splitReplyMeta } from 'review-viewer/markdown.mjs';
import { buildModel } from '../resolve.mjs';
import { fixtureLoaded } from './helpers.mjs';

const m = buildModel(fixtureLoaded());
const md = (s) => markdown(s, (t) => rich(m, t));
const REF = '{solution-spec.components.send-reminders}';

test('markdown: paragraphs, emphasis, code, headings, quotes', () => {
  assert.equal(md('one\ntwo\n\nthree'), '<p>one two</p>\n<p>three</p>');
  assert.equal(md('a **b** *c* _d_ `e`'), '<p>a <strong>b</strong> <em>c</em> <em>d</em> <code>e</code></p>');
  assert.equal(md('snake_case_name and 2*3*4'), '<p>snake_case_name and 2*3*4</p>');
  assert.equal(md('## Title'), '<p><strong>Title</strong></p>');
  assert.equal(md('> quoted\n> more'), '<blockquote><p>quoted more</p></blockquote>');
  assert.equal(md('```\nconst a = 1 < 2;\n\n  x\n```'), '<pre><code>const a = 1 &lt; 2;\n\n  x</code></pre>');
});

test('markdown: lists with one level of nesting', () => {
  assert.equal(md('- a\n- b\n  - c\n  - d\n- e'), '<ul><li>a</li><li>b<ul><li>c</li><li>d</li></ul></li><li>e</li></ul>');
  assert.equal(md('1. one\n2. two'), '<ol><li>one</li><li>two</li></ol>');
  assert.equal(md('* x\n  continued'), '<ul><li>x continued</li></ul>');
  assert.equal(md('intro\n- a'), '<p>intro</p>\n<ul><li>a</li></ul>');
});

test('markdown: links are http(s) only, in a new tab', () => {
  assert.equal(md('[docs](https://example.com/a?b=1&c=2)'), '<p><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">docs</a></p>');
  assert.match(md('[x](http://example.com)'), /<a href="http:\/\/example.com"/);
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>1</script>', 'JaVaScRiPt:alert(1)', '//evil.example', 'ftp://x.example']) {
    const out = md(`[click](${bad})`);
    assert.doesNotMatch(out, /<a /, bad);
    assert.match(out, /^<p>\[click\]/);
  }
});

test('markdown: a reference still links in a paragraph and a list item, not in code', () => {
  assert.match(md(`see ${REF}`), /<a class="ref" href="#component-send-reminders"/);
  assert.match(md(`- first\n- see ${REF}`), /<li>see <a class="ref" href="#component-send-reminders"/);
  assert.match(md(`**${REF}**`), /<strong><a class="ref"/);
  assert.doesNotMatch(md(`\`${REF}\``), /<a /);
  assert.doesNotMatch(md(`\`\`\`\n${REF}\n\`\`\``), /<a /);
});

test('markdown: raw HTML and odd markers are only ever text', () => {
  const nasty = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '**<script>alert(1)</script>**',
    '`<img src=x onerror=alert(1)>`',
    '```\n<script>alert(1)</script>\n```',
    '[<img src=x onerror=alert(1)>](https://example.com)',
    '[x](https://example.com" onclick="alert(1))',
    '- <b onmouseover=alert(1)>x</b>\n  - <i>y</i>',
    '> <iframe src=javascript:alert(1)>',
    '# <svg onload=alert(1)>',
  ];
  for (const s of nasty) {
    const out = md(s);
    assert.doesNotMatch(out.replace(/<\/?(p|strong|em|code|pre|ul|ol|li|blockquote|a)\b[^>]*>/g, ''), /</, s);
    assert.doesNotMatch(out, /<(script|img|iframe|svg|b|i)\b/i, s);
  }
  // nested, unclosed and stray markers neither throw nor swallow the text
  for (const s of ['**a *b** c*', '**unclosed', '*', '_', '``', '`unclosed', '[a](', '[a](b', '- ', '```', '**a **b** c**', '[a]([b](https://x.example))']) {
    assert.equal(typeof md(s), 'string', s);
  }
  assert.equal(md('**unclosed'), '<p>**unclosed</p>');
});

test('splitReplyMeta takes a parenthesised first and last paragraph apart from the answer', () => {
  const r = splitReplyMeta('(Forked from the planning session.)\n\nIt is a package because X.\n\nSecond paragraph.\n\n(Answered by sonnet.)');
  assert.deepEqual(r, { head: 'Forked from the planning session.', body: 'It is a package because X.\n\nSecond paragraph.', foot: 'Answered by sonnet.' });
  assert.equal(splitReplyMeta("(From a new session that knows only what's on disk: spec and presentation.)\n\nAnswer.\n\n(Answered by opus.)").head, "From a new session that knows only what's on disk: spec and presentation.");
});

test('splitReplyMeta leaves any other reply alone', () => {
  for (const s of ['Plain reply.', 'Plain.\n\nTwo paragraphs.', '(Only a parenthesis.)', '(One) and more.\n\nBody.', 'Body.\n\n(a) not (nested (ok)).']) {
    const r = splitReplyMeta(s);
    assert.equal(r.head, '', s);
    assert.equal(r.foot, '', s);
    assert.equal(r.body, s);
  }
});

// ---- the shared thread markup ----
const ctx = { window: {} };
vm.runInNewContext(readFileSync(scriptUrl('thread-view.js'), 'utf8'), ctx);
const tv = ctx.window.threadView;
const NOW = Date.parse('2026-11-27T12:00:00Z');

test('thread: a question with a reply is two labelled blocks, the metadata split out', () => {
  const html = tv.html({
    now: NOW,
    questions: [{ q: { text: 'Why <b>this</b>?', asked: '2026-11-27T11:55:00Z', replied: '2026-11-27T09:00:00Z', replyHtml: '<p>Because.</p>', replyHead: 'Forked from the planning session.', replyFoot: 'Answered by sonnet.' }, fresh: true }],
  });
  assert.match(html, /th-you th-question"><p class="th-k"><span class="th-who">You asked<\/span><span class="th-when">5 min ago<\/span>/);
  assert.match(html, /Why &lt;b&gt;this&lt;\/b&gt;\?/);
  assert.match(html, /th-them th-reply th-fresh"><p class="th-k"><span class="th-who">Planner replied<\/span><span class="th-when">3 h ago<\/span><span class="th-new">new<\/span>/);
  assert.match(html, /<p class="th-meta">Forked from the planning session\.<\/p><div class="th-body"><p>Because\.<\/p><\/div><p class="th-meta">Answered by sonnet\.<\/p>/);
  assert.doesNotMatch(html, /\(Forked|\(Answered/);
  assert.ok(html.indexOf('You asked') < html.indexOf('Planner replied'));
});

test('thread: a question with no reply shows a waiting status in the reply\'s place', () => {
  const html = tv.html({ now: NOW, questions: [{ q: { text: 'Q?', asked: '2026-11-27T11:59:50Z' } }] });
  assert.match(html, /You asked<\/span><span class="th-when">just now/);
  assert.match(html, /<p class="th-wait" role="status">Waiting for a reply<\/p>/);
  assert.doesNotMatch(html, /Planner replied|th-reply/);
  assert.match(tv.html({ questions: [{ q: { text: 'Q?' }, waiting: 'Waiting for a reply: the planner is answering…' }] }), /th-wait" role="status">Waiting for a reply: the planner is answering/);
});

test('thread: comment and outcome, and several questions kept apart, newest last', () => {
  const html = tv.html({
    now: NOW, comment: 'Too <many> boxes.\nTwo lines.', outcomeHtml: '<p>Removed one.</p>', resolved: '2026-11-20T12:00:00Z',
    questions: [{ q: { text: 'first?', asked: '2026-11-26T12:00:00Z', replyHtml: '<p>a</p>', replied: '2026-11-26T13:00:00Z' } }, { q: { text: 'second?', asked: '2026-11-27T11:00:00Z' } }],
  });
  assert.match(html, /th-comment"><p class="th-k"><span class="th-who">You commented<\/span><\/p><p class="th-text">Too &lt;many&gt; boxes\.\nTwo lines\./);
  assert.match(html, /th-them th-outcome"><p class="th-k"><span class="th-who">Outcome<\/span><span class="th-when">[^<]+<\/span>/);
  assert.ok(html.indexOf('You commented') < html.indexOf('Outcome') && html.indexOf('Outcome') < html.indexOf('first?') && html.indexOf('first?') < html.indexOf('second?'));
  assert.equal((html.match(/class="th-qa"/g) || []).length, 3, 'a group each for the comment and the two questions');
  assert.match(tv.html({ outcomeHtml: '<p>x</p>' }), /th-outcome/);
  assert.equal(tv.html({}), '');
  assert.match(tv.css, /\.th-qa \{[^}]*border-top: 1px solid var\(--rule\)/);
  assert.match(tv.css, /\.th-them \{[^}]*background: var\(--accent-tint\)[^}]*border-left: 3px solid var\(--accent\)/);
});

test('scrollPlan: a submitted entry is always shown; a reply only when the reader is at the end or asked it; otherwise a cue', () => {
  const p = tv.scrollPlan;
  assert.equal(p({ submitted: 'ask', atBottom: false }), 'end');
  assert.equal(p({ submitted: 'comment', atBottom: false }), 'start');
  assert.equal(p({ newReply: true, atBottom: true }), 'end');
  assert.equal(p({ newReply: true, atBottom: false, replyToAsked: true }), 'end');
  assert.equal(p({ newReply: true, atBottom: false, replyToAsked: false }), 'cue');
  assert.equal(p({ atBottom: false }), 'keep');
  assert.equal(p({ atBottom: true }), 'keep', 'a redraw with nothing new never moves the reader');
});

test('revealTop: moves as little as it can, lines up an entry taller than the box by its start', () => {
  const r = tv.revealTop;
  assert.equal(r(100, 160, 90, 200), 90, 'already in view: unchanged');
  assert.equal(r(300, 360, 0, 200), 164, 'below: its bottom (with padding) at the box bottom');
  assert.equal(r(10, 50, 100, 200), 6, 'above: its top');
  assert.equal(r(300, 700, 0, 200), 296, 'taller than the box: its start');
  assert.equal(r(0, 20, 50, 200), 0, 'never negative');
});
