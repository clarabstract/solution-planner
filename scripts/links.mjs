// Links to entries, the preview each one carries, and prose with {references}.

import { resolveRef } from './resolve.mjs';
import { PROSE_TOKENS, esc, noteRefKey, plain } from './util.mjs';

export { PROSE_TOKENS };

export const compId = (k) => `component-${k}`;
export const reqId = (k) => `requirement-${k}`;

const PEEKABLE = new Set(['component', 'requirement', 'connection', 'constraint', 'no-go', 'note']);

export const peekId = (type, key) => `peek-${type}-${key}`;

// ` data-peek="..."` for anything that has an entry to preview, else ''.
export function peekAttr(anchor) {
  return anchor && PEEKABLE.has(anchor.type) ? ` data-peek="${esc(peekId(anchor.type, anchor.key))}"` : '';
}

export function anchorHref(a) {
  switch (a.type) {
    case 'component': return `#${compId(a.key)}`;
    case 'requirement': return `#${reqId(a.key)}`;
    case 'connection': return `#connection-${a.key}`;
    case 'constraint': return `#constraint-${a.key}`;
    case 'no-go': return `#no-go-${a.key}`;
    case 'group': return `#requirements-${a.key}`;
    case 'section': return `#reference-${a.key}`;
    default: return '#top';
  }
}

export const compLink = (m, key) =>
  `<a class="ref" href="#${esc(compId(key))}"${peekAttr({ type: 'component', key })}><code>${esc(key)}</code></a>`;
export const reqLink = (m, key) =>
  `<a class="ref" href="#${esc(reqId(key))}"${peekAttr({ type: 'requirement', key })}><code>${esc(key)}</code></a>`;
export const entryLink = (type, key, label = key) =>
  `<a class="ref" href="${esc(anchorHref({ type, key }))}"${peekAttr({ type, key })}><code>${esc(label)}</code></a>`;

// A note is named by what it says, since its key means nothing to a reader.
const LABEL_WORDS = 6;
function noteLabel(n) {
  const words = plain(n.text).split(/\s+/).filter(Boolean);
  const first = words.slice(0, LABEL_WORDS).join(' ');
  const start = words.length > LABEL_WORDS ? `${first.replace(/[.,;:!?]+$/, '')}…` : first;
  return `${n.kind.replace(/-/g, ' ')}: ${start}`;
}

// To the note's first card in the story; a note the story never shows has its
// card in the check results. The preview is the one its marker shows.
function noteLink(m, n) {
  const href = m.noteHome.has(n.id) ? `#${n.id}` : '#checks';
  return `<a class="ref" href="${esc(href)}" data-peek="${esc(peekId('note', n.id))}">${esc(noteLabel(n))}</a>`;
}

// The text of prose: `code` and {references}. Everything else is escaped.

export function rich(m, value) {
  const s = String(value ?? '');
  let out = '';
  let last = 0;
  for (const t of s.matchAll(PROSE_TOKENS)) {
    out += esc(s.slice(last, t.index));
    last = t.index + t[0].length;
    if (t[1] !== undefined) {
      out += `<code>${esc(t[1])}</code>`;
      continue;
    }
    const ref = t[2].trim();
    const noteKey = noteRefKey(ref);
    if (noteKey !== null) {
      const n = noteKey && m.notes.find((x) => x.key === noteKey);
      out += n ? noteLink(m, n) : esc(t[0]);
      continue;
    }
    const r = resolveRef(ref, m.index);
    if (!r.ok) {
      out += esc(t[0]);
      continue;
    }
    const a = r.anchor;
    const label = a.key !== undefined && PEEKABLE.has(a.type) ? a.key : ref.split(/[.:]/).pop();
    out += `<a class="ref" href="${esc(anchorHref(a))}"${peekAttr(a)}><code>${esc(label)}</code></a>`;
  }
  return out + esc(s.slice(last));
}

// Paragraphs of rich text.
export function richParagraphs(m, value) {
  return String(value ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s*\n\s*/g, ' '))
    .filter(Boolean)
    .map((p) => `<p>${rich(m, p)}</p>`)
    .join('\n');
}
