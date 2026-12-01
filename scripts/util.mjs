// Small helpers shared by every module.

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Escapes the text, then turns `code` spans into <code>. Nothing else is
// interpreted.
export function inlineCode(value) {
  const text = String(value ?? '');
  let out = '';
  let last = 0;
  for (const m of text.matchAll(/`([^`\n]+)`/g)) {
    out += esc(text.slice(last, m.index)) + '<code>' + esc(m[1]) + '</code>';
    last = m.index + m[0].length;
  }
  return out + esc(text.slice(last));
}

// Paragraphs split on blank lines; each paragraph's lines are joined.
export function paragraphs(value, render = esc) {
  return String(value ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim().replace(/\s*\n\s*/g, ' '))
    .filter(Boolean)
    .map((p) => `<p>${render(p)}</p>`)
    .join('\n');
}

// The two things prose may hold besides plain text: `code` (group 1) and a
// {reference} (group 2). Everything that reads prose uses this one pattern.
export const PROSE_TOKENS = /`([^`\n]+)`|\{([^{}\n]+)\}/g;

export const isObject =(v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function toList(v) {
  if (Array.isArray(v)) return v;
  return v === undefined || v === null ? [] : [v];
}

// The key in a reference to a note ({note.<key>}), else null. Notes can be
// named in prose only, so this is not part of resolveRef.
export const noteRefKey = (ref) => /^note\.(.*)$/.exec(String(ref).trim())?.[1] ?? null;

// Prose without its markup, for attributes: {references} become their last part.
// A note's key means nothing to a reader, so it is never shown.
export const plain = (v) =>
  String(v ?? '')
    .replace(/\{([^{}\n]+)\}/g, (m, r) => (noteRefKey(r) === null ? r.trim().split(/[.:]/).pop() : 'a note'))
    .replace(/`([^`\n]+)`/g, '$1');

export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const text = (v) => (v === undefined || v === null ? '' : String(v).trim());

// A reference as a reader knows the thing: without the path to it.
export const shortRef = (v) => String(v ?? '').replace(/(?:[a-z0-9-]+:)?(?:solution-spec\.(?:components|connections|constraints|no-gos)\.|requirements\.|solution-spec\.)/g, '');
