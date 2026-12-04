// Small helpers shared by every module. The generic ones come from the
// review viewer; the ones about the plan's prose and references are here.

export { esc, inlineCode, isObject, paragraphs, plural, text, toList } from 'review-viewer/util.mjs';

// The two things prose may hold besides plain text: `code` (group 1) and a
// {reference} (group 2). Everything that reads prose uses this one pattern.
export const PROSE_TOKENS = /`([^`\n]+)`|\{([^{}\n]+)\}/g;

// The key in a reference to a note ({note.<key>}), else null. Notes can be
// named in prose only, so this is not part of resolveRef.
export const noteRefKey = (ref) => /^note\.(.*)$/.exec(String(ref).trim())?.[1] ?? null;

// Prose without its markup, for attributes: {references} become their last part.
// A note's key means nothing to a reader, so it is never shown.
export const plain = (v) =>
  String(v ?? '')
    .replace(/\{([^{}\n]+)\}/g, (m, r) => (noteRefKey(r) === null ? r.trim().split(/[.:]/).pop() : 'a note'))
    .replace(/`([^`\n]+)`/g, '$1');

// A reference as a reader knows the thing: without the path to it.
export const shortRef = (v) => String(v ?? '').replace(/(?:[a-z0-9-]+:)?(?:solution-spec\.(?:components|connections|constraints|no-gos)\.|requirements\.|solution-spec\.)/g, '');
