// A small, safe Markdown subset for a reply or an outcome (never for the
// presentation's prose, nor the reviewer's own text). Everything is escaped
// first, so raw HTML shows as text. Rendered: paragraphs, **bold**, *italic*,
// _italic_, `code`, fenced code blocks, headings (as bold lines), > quotes,
// -/* and 1. lists with one level of nesting, and [text](http(s) url) links.
// The plain text between them goes through `richText`, the adapter's, which
// escapes it and may link its {references} (never inside code); by default it
// is only escaped.
//
// splitReplyMeta takes the parenthesised first and last paragraphs of a reply
// ("(Forked from the planning session.)", "(Answered by sonnet.)") apart from
// the answer itself.

import { esc } from './util.mjs';

const TOKEN = /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+?)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|(?<!\w)_([^_\s][^_\n]*?)_(?!\w)/g;
const SAFE_URL = /^https?:\/\/[^\s<>"']+$/i;

function inline(rich, s, depth = 0) {
  let out = '';
  let last = 0;
  for (const t of s.matchAll(TOKEN)) {
    out += rich(s.slice(last, t.index));
    last = t.index + t[0].length;
    if (t[1] !== undefined) out += `<code>${esc(t[1])}</code>`;
    else if (t[2] !== undefined) {
      out += SAFE_URL.test(t[3])
        ? `<a href="${esc(t[3])}" target="_blank" rel="noopener noreferrer">${esc(t[2])}</a>`
        : esc(t[0]);
    } else if (depth > 4) out += esc(t[0]);
    else if (t[4] !== undefined) out += `<strong>${inline(rich, t[4], depth + 1)}</strong>`;
    else out += `<em>${inline(rich, t[5] ?? t[6], depth + 1)}</em>`;
  }
  return out + rich(s.slice(last));
}

const FENCE = /^\s*```/;
const HEADING = /^\s{0,3}#{1,6}\s+(.*)$/;
const QUOTE = /^\s{0,3}>\s?(.*)$/;
const ITEM = /^(\s*)([-*]|\d+[.)])\s+(.*)$/;

function list(rich, items) {
  // items: { indent, ordered, text, kids: [] } already nested one level
  const tag = (ordered) => (ordered ? 'ol' : 'ul');
  const render = (arr) => `<${tag(arr[0].ordered)}>${arr.map((i) => `<li>${inline(rich, i.text.join(' '))}${i.kids.length ? render(i.kids) : ''}</li>`).join('')}</${tag(arr[0].ordered)}>`;
  return render(items);
}

export function markdown(value, rich = esc) {
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const starts = (l) => FENCE.test(l) || HEADING.test(l) || QUOTE.test(l) || ITEM.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    if (FENCE.test(line)) {
      const body = [];
      i++;
      while (i < lines.length && !FENCE.test(lines[i])) body.push(lines[i++]);
      i++; // the closing fence, or the end
      out.push(`<pre><code>${esc(body.join('\n'))}</code></pre>`);
      continue;
    }
    let h = HEADING.exec(line);
    if (h) { out.push(`<p><strong>${inline(rich, h[1].replace(/\s+#+\s*$/, ''))}</strong></p>`); i++; continue; }
    if (QUOTE.test(line)) {
      const body = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(QUOTE.exec(lines[i++])[1]);
      out.push(`<blockquote>${body.join('\n').split(/\n\s*\n/).filter((p) => p.trim()).map((p) => `<p>${inline(rich, p.trim().replace(/\s*\n\s*/g, ' '))}</p>`).join('')}</blockquote>`);
      continue;
    }
    if (ITEM.test(line)) {
      const top = [];
      let cur = null;
      let kid = null;
      while (i < lines.length && lines[i].trim() && !FENCE.test(lines[i]) && !HEADING.test(lines[i]) && !QUOTE.test(lines[i])) {
        const it = ITEM.exec(lines[i]);
        if (it) {
          const entry = { ordered: /\d/.test(it[2]), text: [it[3].trim()], kids: [] };
          if (!cur || it[1].length < 2) { top.push(entry); cur = entry; kid = null; } else { cur.kids.push(entry); kid = entry; }
        } else (kid || cur).text.push(lines[i].trim());
        i++;
      }
      out.push(list(rich, top));
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && (para.length === 0 || !starts(lines[i]))) para.push(lines[i++].trim());
    out.push(`<p>${inline(rich, para.join(' '))}</p>`);
  }
  return out.join('\n');
}

// A reply's first and last paragraphs, when each is wholly one parenthesised
// sentence: { head, body, foot }, with head and foot as text without the
// parentheses (or ''), and body what is left. Any other reply is all body.
export function splitReplyMeta(value) {
  const paras = String(value ?? '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const meta = (p) => { const x = /^\(([^()]+)\)$/.exec(p.replace(/\s*\n\s*/g, ' ')); return x ? x[1].trim() : null; };
  let head = '';
  let foot = '';
  if (paras.length > 1) {
    const h = meta(paras[0]);
    if (h !== null) { head = h; paras.shift(); }
  }
  if (paras.length > 1) {
    const f = meta(paras[paras.length - 1]);
    if (f !== null) { foot = f; paras.pop(); }
  }
  return { head, body: paras.join('\n\n'), foot };
}
