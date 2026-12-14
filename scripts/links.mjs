// Links to entries, and prose with {references} (replies and outcomes on the page).

import { resolveRef } from './resolve.mjs';
import { PROSE_TOKENS, esc, noteRefKey, plain } from './util.mjs';

export { PROSE_TOKENS };

// what has an entry of its own, named by its key
const ENTRIES = new Set(['component', 'requirement', 'connection', 'constraint', 'no-go', 'note']);

export function anchorHref(a) {
  switch (a.type) {
    case 'component': return `#component-${a.key}`;
    case 'requirement': return `#requirement-${a.key}`;
    case 'connection': return `#connection-${a.key}`;
    case 'constraint': return `#constraint-${a.key}`;
    case 'no-go': return `#no-go-${a.key}`;
    case 'group': return `#requirements-${a.key}`;
    case 'section': return `#reference-${a.key}`;
    default: return '#top';
  }
}

// A note is named by what it says, since its key means nothing to a reader.
const LABEL_WORDS = 6;
function noteLabel(n) {
  const words = plain(n.text).split(/\s+/).filter(Boolean);
  const first = words.slice(0, LABEL_WORDS).join(' ');
  const start = words.length > LABEL_WORDS ? `${first.replace(/[.,;:!?]+$/, '')}…` : first;
  return `${n.kind.replace(/-/g, ' ')}: ${start}`;
}

// To the note's first card in the story; a note the story never shows has its
// card in the check results.
function noteLink(m, n) {
  const href = m.noteHome.has(n.id) ? `#${n.id}` : '#checks';
  return `<a class="ref" href="${esc(href)}">${esc(noteLabel(n))}</a>`;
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
    const label = a.key !== undefined && ENTRIES.has(a.type) ? a.key : ref.split(/[.:]/).pop();
    out += `<a class="ref" href="${esc(anchorHref(a))}"><code>${esc(label)}</code></a>`;
  }
  return out + esc(s.slice(last));
}
