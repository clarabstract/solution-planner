// Links to entries, and what {references} in replies and outcomes link to.

import { resolveRef } from './resolve.mjs';
import { noteRefKey, plain } from './util.mjs';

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

// What {name} in a reply or an outcome links to: { dom (the element id),
// label, code (false: the label is words) }, or null when it is no reference.
// A reference to something the plan shown doesn't have (one a held revision
// adds, or a removed one) has dom null: the page names it without a link.
export function linkOf(m, name) {
  const ref = name.trim();
  const noteKey = noteRefKey(ref);
  if (noteKey !== null) {
    const n = noteKey && m.notes.find((x) => x.key === noteKey);
    // its first card in the story; a note the story never shows has its card in the check results
    if (!n) return /^[\w-]+$/.test(noteKey) ? { dom: null, label: noteKey } : null;
    return { dom: m.noteHome.has(n.id) ? n.id : 'checks', label: noteLabel(n), code: false };
  }
  const r = resolveRef(ref, m.index);
  if (!r.ok) {
    const named = /^(requirements|solution-spec)((?:\.[\w-]+)+)$/.exec(ref);
    // a requirement is named by its key, as its link is
    return named ? { dom: null, label: named[1] === 'requirements' ? named[2].slice(1) : ref.split('.').pop() } : null;
  }
  const a = r.anchor;
  return { dom: anchorHref(a).slice(1), label: a.key !== undefined && ENTRIES.has(a.type) ? a.key : ref.split(/[.:]/).pop() };
}
