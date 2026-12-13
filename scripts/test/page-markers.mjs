// What a review page must keep, whichever renderer made it: the marked places
// (data-target with what each accepts) and the element ids. Used to compare one
// renderer's page with another's (see page-parity.test.mjs).

import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { render } from '../render-review.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, '..', '..');

const ATTRS = ['data-accepts', 'data-attention', 'data-about', 'data-cases'];

// One line per tuple: target, accepts, attention, about, cases, head present.
export function tupleKey(el) {
  const parts = [el.getAttribute('data-target')];
  for (const a of ATTRS) parts.push(`${a.slice(5)}=${el.getAttribute(a) ?? ''}`);
  parts.push(`head=${el.hasAttribute('data-target-head') ? 'yes' : 'no'}`);
  return parts.join(' | ');
}

// { tuples: Map<key, count> (a multiset), ids: Set<string> }. `adjust(document)`
// changes the page before it is read; `normalize(key)` rewrites each tuple's key.
export function collectMarkers(html, { adjust, normalize = (k) => k } = {}) {
  const { document } = new JSDOM(html).window;
  adjust?.(document);
  const tuples = new Map();
  for (const el of document.querySelectorAll('[data-target]')) {
    const key = normalize(tupleKey(el));
    tuples.set(key, (tuples.get(key) ?? 0) + 1);
  }
  const ids = new Set([...document.querySelectorAll('[id]')].map((e) => e.id));
  return { tuples, ids };
}

export const countTargets = (m) => [...m.tuples.values()].reduce((a, b) => a + b, 0);

// Returns a readable diff of old against new; '' when they match.
// allow: { tuples: [string | RegExp], ids: [string | RegExp] } names differences
// that are expected (matched against the key / id) and left out of the diff;
// allow.normalize(key) rewrites the tuples of both pages, and allow.adjustOld
// and allow.adjustNew(document) change one page before it is read, for a
// difference that is expected in a part of a tuple only.
export function compareMarkers(oldHtml, newHtml, { allow = {} } = {}) {
  const a = collectMarkers(oldHtml, { adjust: allow.adjustOld, normalize: allow.normalize });
  const b = collectMarkers(newHtml, { adjust: allow.adjustNew, normalize: allow.normalize });
  const allowed = (list, s) => (list ?? []).some((x) => (x instanceof RegExp ? x.test(s) : x === s));
  const out = [];
  const tupleKeys = new Set([...a.tuples.keys(), ...b.tuples.keys()]);
  for (const key of [...tupleKeys].sort()) {
    const was = a.tuples.get(key) ?? 0;
    const now = b.tuples.get(key) ?? 0;
    if (was === now || allowed(allow.tuples, key)) continue;
    out.push(`${now < was ? 'missing' : 'extra'} ${Math.abs(now - was)}x (old ${was}, new ${now}): ${key}`);
  }
  for (const id of [...a.ids].sort()) if (!b.ids.has(id) && !allowed(allow.ids, id)) out.push(`missing id: ${id}`);
  for (const id of [...b.ids].sort()) if (!a.ids.has(id) && !allowed(allow.ids, id)) out.push(`extra id: ${id}`);
  return out.join('\n');
}

// The pages to compare: [{ name, dir }]. The slice fixture and the folder template
// hold no presentation (and the template no spec), so each is copied to a
// temporary folder and completed first.
export function parityFolders() {
  const tmp = mkdtempSync(path.join(tmpdir(), 'page-parity-'));
  const presentation = (components) => `summary: Parity page.\nstory:\n  - title: Components\n    blocks:\n      - block: components\n        items: [${components.map((c) => `solution-spec.components.${c}`).join(', ')}]\n`;
  const complete = (name, from, components, extra) => {
    const dir = path.join(tmp, name);
    cpSync(from, dir, { recursive: true });
    extra?.(dir);
    mkdirSync(path.join(dir, 'review'), { recursive: true });
    writeFileSync(path.join(dir, 'review', 'presentation.yaml'), presentation(components));
    return dir;
  };
  return [
    { name: 'test/fixture', dir: path.join(HERE, 'fixture') },
    { name: 'test/fixture-draft-presentation', dir: path.join(HERE, 'fixture-draft-presentation') },
    { name: 'test/fixture-slice', dir: complete('slice', path.join(HERE, 'fixture-slice', 'room-booking'), ['room-booking-service']) },
    {
      name: 'assets/solution-folder',
      dir: complete('template', path.join(SKILL, 'assets', 'solution-folder'), ['billing-service'], (dir) => {
        cpSync(path.join(SKILL, 'references', 'example-solution-spec.yaml'), path.join(dir, 'spec', 'solution-spec.yaml'));
      }),
    },
  ];
}

export const renderClassic = (dir) => render(dir).html;
export const renderDocPage = (dir) => render(dir, { docPage: true }).html;
