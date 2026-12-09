import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSolution } from '../load.mjs';

export const FIXTURE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixture');

const base = loadSolution(FIXTURE);

// A fresh copy of the loaded fixture that a test can edit freely.
export const fixtureLoaded = () => structuredClone(base);

// Sets the loaded fixture's attention ratings (what review/attention.json holds):
// rate(l, { 'solution-spec.components.billing-service': 'review' }) replaces them all.
export function rate(l, levels) {
  l.ratings = { reviewer: 'test', skill: 'solution-planner', scope: 'test', items: Object.fromEntries(Object.entries(levels).map(([ref, level]) => [ref, { level }])) };
  return l;
}

const VOID = new Set(['meta', 'br', 'hr', 'img', 'input', 'link']);

// Returns a list of tag-balance errors (empty when the markup is well formed).
export function balanceErrors(html) {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)>[\s\S]*?<\/\1>/g, '<$1></$1>');
  const errors = [];
  const stack = [];
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w:-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    const [, close, name, , selfClose] = m;
    if (close) {
      const top = stack.pop();
      if (top !== name) errors.push(`expected </${top}> but found </${name}>`);
    } else if (!selfClose && !VOID.has(name)) stack.push(name);
  }
  if (stack.length) errors.push(`unclosed: ${stack.join(', ')}`);
  return errors;
}

export function allIds(html) {
  return [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
}

// The page without the review viewer's markers (data-target, data-accepts and
// the rest; see review-targets.mjs), for tests about the planner's own markup.
export const MARKERS = /\sdata-(?:target|accepts|attention|about|level-mark|target-head|case-state|cases|cases-fold|progress-after)(?:="[^"]*")?(?=[\s>])/g;
export const withoutMarkers = (html) => html.replace(MARKERS, '');

// A script by file name: the planner's own, else the review viewer's (the
// review-viewer package), as a file URL.
export function scriptUrl(name) {
  const own = new URL(`../${name}`, import.meta.url);
  return existsSync(own) ? own : new URL(import.meta.resolve(`review-viewer/${name}`));
}
