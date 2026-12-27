// {note.<key>} in prose and in the Markdown of replies and outcomes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import adapter from '../review-adapter.mjs';
import { treeHtml } from './tree-html.mjs';
import { markdown as md } from 'review-viewer/markdown.mjs';

const markdown = (m, s) => treeHtml(md(s, adapter.linkOf(m)));
import { JSDOM } from 'jsdom';
import { renderDocPage } from '../doc-page.mjs';
import { buildModel, problemLines } from '../resolve.mjs';
import { plain } from '../util.mjs';
import { fixtureLoaded } from './helpers.mjs';

const KEY = 'wording-is-a-skill';
const REF = `{note.${KEY}}`;
const LABEL = 'choice: A skill words each reminder';

const base = buildModel(fixtureLoaded());
const note = base.notes.find((n) => n.key === KEY);
const LINK = `<a class="ref" href="#${note.id}">${LABEL}</a>`;
const count = (s, part) => s.split(part).length - 1;

test('note reference: replies and outcomes link it wherever other references link', () => {
  for (const s of [`see ${REF}`, `- see ${REF}`, `1. see ${REF}`, `> see ${REF}`, `## see ${REF}`, `**see ${REF}**`, `_see ${REF}_`, `see { note.${KEY} }`]) {
    assert.ok(markdown(base, s).includes(LINK), s);
  }
});

test('note reference: every kind of presentation prose links it, with the card as its preview', () => {
  const l = fixtureLoaded();
  const p = l.presentation;
  p.summary = `Summary ${REF}.`;
  p.story[0].text = `Section ${REF}.`;
  p.story[1].blocks[0].caption = `Caption ${REF}.`;
  // a note may be named by a note that comes before it
  p.notes[1].text = `Text ${REF}.`;
  p.notes[1].alternative = { text: `Alternative ${REF}.` };
  const order = p.story.flatMap((s) => s.blocks).find((b) => b.block === 'order');
  order.steps[0].text = `Step ${REF}.`;
  const m = buildModel(l);
  assert.deepEqual(m.problems.unresolved, []);
  const html = renderDocPage(m);
  const d = new JSDOM(html).window.document;
  const links = [...d.querySelectorAll(`a.ref[href="#${note.id}"]`)];
  for (const where of ['Summary', 'Section', 'Caption', 'Text', 'Alternative', 'Step']) {
    assert.ok(links.some((a) => a.textContent === LABEL && a.parentElement.textContent.includes(`${where} ${LABEL}.`)), where);
  }
  assert.equal(count(html, `id="${note.id}"`), 1, 'one card carries the id the link goes to');
  // the preview is the card the link goes to
  assert.equal(d.getElementById(note.id).getAttribute('data-target'), `note:${KEY}`);
});

test('note reference: a short note is labelled whole, its markup and nested references plain', () => {
  const l = fixtureLoaded();
  l.presentation.notes.push(
    { key: 'short-one', kind: 'left-out', text: 'No `SMS` yet.' },
    { key: 'nests', kind: 'inferred', text: 'Like {note.short-one}, in {solution-spec.components.send-reminders}, for now and later.' },
  );
  const m = buildModel(l);
  assert.match(markdown(m, '{note.short-one}'), />left out: No SMS yet<\/a>/);
  assert.match(markdown(m, '{note.nests}'), />inferred: Like a note, in send-reminders, for now and later<\/a>/);
  assert.equal(plain(`see ${REF}`), 'see a note', 'plain text never shows a key');
});

test('note reference: a note the story never shows links to the check results, where its card is', () => {
  const l = fixtureLoaded();
  l.presentation.notes.push({ key: 'nowhere', kind: 'inferred', text: 'On a field.', on: 'solution-spec.format' });
  // without the catch-all notes block, nothing in the story shows it
  for (const s of l.presentation.story) s.blocks = s.blocks.filter((b) => b.block !== 'notes' || b.kinds || b.on);
  const m = buildModel(l);
  assert.ok(m.problems.uncollected.some((u) => u.note.key === 'nowhere'));
  assert.match(markdown(m, '{note.nowhere}'), /<a class="ref" href="#checks">inferred: On a field<\/a>/);
});

test('note reference: an unknown key is named without a link, and reported for presentation prose', () => {
  assert.equal(markdown(base, 'see {note.ghost} and {note.}'), '<p>see <code>ghost</code> (not on this page) and {note.}</p>');
  const l = fixtureLoaded();
  l.presentation.summary = 'See {note.ghost}.';
  l.presentation.notes[0].alternative.text = 'Or {note.other-ghost}.';
  const m = buildModel(l);
  assert.deepEqual(m.problems.unresolved.map((u) => [u.where, u.ref, u.reason]), [
    ['summary', 'note.ghost', 'there is no note "ghost"'],
    ['notes[0].alternative.text', 'note.other-ghost', 'there is no note "other-ghost"'],
  ]);
  assert.match(problemLines(m).join('\n'), /Unresolved reference in summary: note\.ghost/);
  // the brace is kept apart by an invisible mark, so nothing reads it as a reference again
  assert.match(renderDocPage(m), /See \{\uFEFF?note\.ghost\}\./);
});

test('note reference: inside code or a code block it stays literal and is not checked', () => {
  assert.equal(markdown(base, `\`${REF}\``), `<p><code>${REF}</code></p>`);
  assert.equal(markdown(base, `\`\`\`\n${REF}\n\`\`\``), `<pre><code>${REF}\n</code></pre>`);
  const l = fixtureLoaded();
  l.presentation.summary = 'Write `{note.ghost}`.';
  const m = buildModel(l);
  assert.deepEqual(m.problems.unresolved, []);
  assert.match(renderDocPage(m), /Write <code>\{\uFEFF?note\.ghost\}<\/code>\./);
});

test('note reference: the label and an unknown key are escaped', () => {
  const l = fixtureLoaded();
  l.presentation.notes.push({ key: 'nasty', kind: 'inferred', text: '<img src=x onerror=alert(1)> "quoted"' });
  const out = markdown(buildModel(l), '{note.nasty} {note.<script>alert(1)</script>}');
  assert.match(out, />inferred: &lt;img src=x onerror=alert\(1\)&gt; &quot;quoted&quot;<\/a>/);
  assert.match(out, /\{note\.&lt;script&gt;alert\(1\)&lt;\/script&gt;\}/);
  assert.doesNotMatch(out, /<(img|script)/);
});
