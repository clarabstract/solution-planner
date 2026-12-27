#!/usr/bin/env node
// Finds systems someone else runs (a hosted database, a sign-in provider, a
// hosting platform) that the plan relies on but doesn't list as components.
//
//   node outside-systems.mjs <solution folder> [--all]
//
// Prints each problem and exits 1 if there are any. --all lists every name
// found instead, where it is and how it's accounted for, for the independent
// check in SKILL.md step 8. The review page runs the same check.
//
// There is no list of vendors. Two things have to be answered instead, both in
// the presentation:
// - `relies-on`: for each service, ui and workflow the plan builds or changes,
//   who runs its hosting, its data and its sign-in. An external component can
//   answer; a component of ours that sets the system up can't. This works when
//   the plan never names the system.
// - `outside-names`: what every proper name in the plan is, unless it's an
//   external component's own name. This can't see a system written in
//   lowercase, or a one-word name that only ever starts a sentence.

import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LoadError, PRESENTATION_FILES, fsReader, readPresentation, readRequirements, readSpec } from './load.mjs';
import { isObject, toList } from './util.mjs';

// What a name can be instead of a system someone else runs for this solution.
export const NAME_KINDS = ['standard', 'library', 'client', 'ours', 'not-a-system'];

// What every service has to say about itself, and what can answer besides an
// external component.
export const ROLES = ['hosting', 'data', 'sign-in'];
export const ROLE_ANSWERS = ['ourselves', 'none', 'undecided'];
const RUNS = ['service', 'ui', 'workflow'];

const obj = (v) => (isObject(v) ? v : {});

// Abbreviations and calendar words no plan needs to account for.
const PLAIN = new Set(('api apis http https url urls id ids json yaml csv xml html css sql pdf ui uis cli rest rpc graphql jwt jwts oauth oidc pii gdpr tv i ok pc utc uuid uuids tcp tls ssl ssh dns ip sms'
  + ' monday tuesday wednesday thursday friday saturday sunday january february march april may june july august september october november december').split(' '));
// What a name keeps meaning the same without: "Quillbase API" is Quillbase.
const TAILS = new Set('api apis url urls id ids ui cli http https rpc sms'.split(' '));
// Words that start a sentence and are never part of a name.
const STARTERS = new Set(('the a an this that these those it its they each every all any some no only both either neither one once when while if as after before until'
  + ' where what who how which with without for from to in on at by of and or but not nobody someone anyone everything nothing there we you your our their'
  + ' use uses using run runs running keep keeps store stores send sends serve serves add adds put puts get gets set sets').split(' '));
const FILE_ENDINGS = new Set('yaml yml json jsonl md js mjs cjs ts tsx jsx css html txt csv sql py sh ps1 graphql feature toml xml pdf env lock log'.split(' '));

const wordsOf = (s) => String(s).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const keyOf = (name) => wordsOf(name).join(' ');

const clean = (s) => String(s ?? '')
  .replace(/\{[^{}\n]*\}/g, ' , ')
  // code stays out unless it only quotes a name
  .replace(/`([^`\n]*)`/g, (_, code) => (/^[A-Z][\w ]*$/.test(code) ? code : ' , '))
  // a link or a path, without the punctuation that ends its sentence
  .replace(/\b(?:[a-z][a-z+.-]*:\/\/|[A-Z]:\\)\S*?(?=[.,;:!?)]*(?:\s|$))/gi, ' , ');

const isDomain = (w) => /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,5}$/.test(w) && !/^(solution-spec|requirements|components)\./.test(w) && !isFile(w);
const isFile = (w) => /.\../.test(w) && FILE_ENDINGS.has(w.split('.').pop().toLowerCase());

// The proper names in a text. `list`: it is a line of a list, which starts in
// lowercase, so a capital at its start is a name too; at the start of a
// sentence a lone capitalised word says nothing.
export function namesIn(source, { list = false } = {}) {
  const s = clean(source);
  const out = [];
  let run = null;
  const flush = () => {
    if (!run) return;
    let words = run.words;
    while (words.length && (words.length > 1 ? TAILS : PLAIN).has(words.at(-1).toLowerCase())) words = words.slice(0, -1);
    let { weak } = run;
    if (words.length > 1 && STARTERS.has(words[0].toLowerCase())) { words = words.slice(1); weak = false; }
    if (words.length === 1 && (PLAIN.has(words[0].toLowerCase()) || STARTERS.has(words[0].toLowerCase()))) words = [];
    if (words.length && !(weak && words.length === 1)) out.push({ name: words.join(' '), weak });
    run = null;
  };
  let end = 0;
  for (const m of s.matchAll(/[\p{L}\p{N}][\p{L}\p{N}._+#'’-]*/gu)) {
    const gap = s.slice(end, m.index);
    const word = m[0].replace(/['’]s?$/, '').replace(/[._'’-]+$/, '').replace(/-(?:hosted|backed|based|managed|compatible|style|run|only|side|specific)$/, '');
    const starts = end === 0 ? !gap.trim() || /^[\s"'“‘(]*$/.test(gap) : /[.!?]["'”’)]*\s+["'“‘(]*$/.test(s.slice(0, m.index)) && !/\b(?:e\.g|i\.e)\.\s+$/i.test(s.slice(Math.max(0, m.index - 8), m.index));
    // the next word joins this one only across plain space
    if (run && (gap.trim() || m.index === end || run.closed)) flush();
    end = m.index + m[0].length;
    if (/^\d/.test(word) || isFile(word) || (!/\p{Lu}/u.test(word) && !isDomain(word))) { flush(); continue; }
    const weak = starts && !(list && !run && !s.slice(0, m.index).trim()) && /^\p{Lu}[\p{Ll}'’-]*$/u.test(word);
    if (!run) run = { words: [word], weak };
    else run.words.push(word);
    run.closed = !m[0].endsWith(word);
  }
  flush();
  return out;
}

// Every text of the plan a name can be in: [where, text, options]. What is
// deliberately out (no-gos, left-out notes) isn't relied on, and links and
// test cases are never read.
function* textsOf(spec, requirements, presentation) {
  for (const f of ['problem', 'budget', 'stakes']) yield [f, spec[f]];
  for (const [key, c] of Object.entries(obj(spec.components))) {
    for (const [field, v] of Object.entries(obj(c))) {
      if (['kind', 'action', 'requirements', 'location', 'replace-with'].includes(field)) continue;
      for (const line of toList(v)) yield [`components.${key}.${field}`, line, { list: Array.isArray(v) }];
    }
  }
  for (const [key, c] of Object.entries(obj(spec.connections))) for (const line of toList(obj(c).uses)) yield [`connections.${key}.uses`, line, { list: true }];
  for (const [key, c] of Object.entries(obj(spec.constraints))) yield [`constraints.${key}`, obj(c).statement];
  for (const r of requirements.values()) yield [`requirements.${r.key}`, r.statement];

  const pres = obj(presentation);
  yield ['the summary', pres.summary];
  for (const [i, n] of toList(pres.notes).map(obj).entries()) {
    if (n.kind === 'left-out') continue;
    for (const t of [n.text, n.gets, n.costs, ...(typeof n.alternative === 'string' ? [n.alternative] : Object.values(obj(n.alternative)))]) yield [`notes.${n.key ?? i + 1}`, t];
  }
  for (const [i, sec] of toList(pres.story).map(obj).entries()) {
    const where = `story section ${i + 1}`;
    for (const t of [sec.title, sec.text]) yield [where, t];
    for (const b of toList(sec.blocks).map(obj)) {
      yield [where, b.caption];
      // the boxes of a state diagram are states, not systems
      if (b.block === 'map' && b.kind !== 'states') for (const cell of toList(b.layers).flatMap(toList)) yield [where, isObject(cell) ? cell.item : cell, { list: true }];
      if (b.block === 'map') {
        for (const t of [...Object.values(obj(b.subtitles)), ...Object.values(obj(b.labels)), ...toList(b.arrows).map((a) => obj(a).label)]) yield [where, t, { list: true }];
        for (const g of toList(b.groups)) yield [where, obj(g).title];
      }
      if (b.block === 'decision') for (const t of [...Object.values(obj(b.questions)).map((x) => obj(x).ask), ...Object.values(obj(b.outcomes))]) yield [where, t];
      for (const st of toList(b.steps).map(obj)) {
        for (const t of [st.from, st.to, st.label]) yield [where, t, { list: true }];
        for (const t of [st.title, st.text]) yield [where, t];
      }
    }
  }
}

// { names: [{ name, places, how, problem }], roles: [{ component, role, as }],
// problems: [line], unsaid: { roles, names } }, unsaid being how many of the
// first problems are about each
export function outsideSystems({ spec, requirements, presentation }) {
  const components = Object.entries(obj(spec.components)).map(([key, c]) => ({ key, ...obj(c) }));
  const externals = components.filter((c) => c.action === 'external');
  const pres = obj(presentation);
  const accounts = new Map(Object.entries(obj(pres['outside-names'])).map(([name, as]) => [keyOf(name), String(as)]));

  // One of our own components is named only by its whole key: a component
  // called signet0-roles doesn't list Signet0.
  const own = new Set([spec.solution, ...components.filter((c) => c.action !== 'external').map((c) => c.key)].map(keyOf));
  // Its key, and its location: the host's own name, not the path or ending.
  const placeOf = (location) => {
    const host = /^[a-z]+:\/\/([^/:?#\s]+)/i.exec(String(location ?? '').trim())?.[1];
    return host ? host.split('.').slice(0, -1).filter((w) => w !== 'www').join(' ') : location;
  };
  const externalWords = externals.map((c) => ({ key: c.key, words: new Set([...wordsOf(c.key), ...wordsOf(placeOf(c.location))]) }));
  const account = (name) => {
    const as = accounts.get(keyOf(name));
    if (as !== undefined) {
      const c = externals.find((e) => as === `solution-spec.components.${e.key}`);
      if (c) return { how: `the external component ${c.key}` };
      if (NAME_KINDS.includes(as)) return { how: as };
      return { problem: `outside-names gives it as "${as}", which is not an external component or one of ${NAME_KINDS.join(', ')}` };
    }
    if (own.has(keyOf(name))) return { how: 'the plan\'s own name' };
    const c = externalWords.find((e) => wordsOf(name).every((w) => e.words.has(w)));
    return c ? { how: `the external component ${c.key}` } : null;
  };

  const found = new Map();
  for (const [where, source, options] of textsOf(spec, requirements, pres)) {
    if (typeof source !== 'string') continue;
    for (const { name } of namesIn(source, options)) {
      const key = keyOf(name);
      if (!found.has(key)) found.set(key, { name, places: new Set() });
      found.get(key).places.add(where);
    }
  }
  const names = [];
  for (const f of found.values()) {
    // a sentence's own first word can end up in a name ("Moving Quillbase");
    // it's reported whole, since dropping the word could drop a system
    const a = account(f.name) ?? {};
    names.push({ name: f.name, places: f.places, how: a.how ?? null, problem: a.problem ?? null });
  }
  names.sort((a, b) => a.name.localeCompare(b.name));

  // who runs each service comes first: it's what a plan leaves out without a trace
  const problems = [];
  const roles = [];
  const keyIn = (ref) => /^(?:(?:[a-z0-9-]+:)?solution-spec\.)?components\.([a-z0-9-]+)$/.exec(String(ref))?.[1];
  const links = Object.values(obj(spec.connections)).map((c) => ({ from: keyIn(obj(c).from), to: keyIn(obj(c).to) }));
  for (const field of ['relies-on', 'outside-names']) if (pres[field] !== undefined && !isObject(pres[field])) problems.push(`${field} in the presentation is not a mapping, so nothing in it counts`);
  for (const key of Object.keys(obj(pres['relies-on']))) if (!components.some((c) => c.key === key)) problems.push(`relies-on names ${key}, which is not a component`);
  for (const c of components) {
    if (!RUNS.includes(c.kind) || !['build', 'modify'].includes(c.action)) continue;
    const said = obj(obj(pres['relies-on'])[c.key]);
    for (const role of ROLES) {
      const answers = toList(said[role]).map(String);
      roles.push({ component: c.key, role, as: answers.join(', ') || null });
      const what = `${c.key}'s ${role}`;
      if (!answers.length) problems.push(`${what}: relies-on doesn't say who runs it`);
      for (const as of answers) {
        const by = externals.find((e) => as === `solution-spec.components.${e.key}`);
        if (by && !links.some((l) => l.from === c.key && l.to === by.key)) problems.push(`${what}: relies-on says ${by.key}, but no connection goes from ${c.key} to it`);
        else if (!by && !ROLE_ANSWERS.includes(as)) problems.push(`${what}: relies-on says "${as}", which is not an external component or one of ${ROLE_ANSWERS.join(', ')}`);
      }
    }
  }
  const unsaid = { roles: problems.length };
  for (const n of names) {
    if (n.how) continue;
    const places = [...n.places];
    const where = places.slice(0, 3).join(', ') + (places.length > 3 ? ` and ${places.length - 3} more` : '');
    problems.push(`"${n.name}" (${where}): ${n.problem ?? 'not an external component, and outside-names doesn\'t say what it is'}`);
  }
  unsaid.names = problems.length - unsaid.roles;
  const reached = new Set(links.map((l) => l.to));
  const maps = toList(pres.story).flatMap((s) => toList(obj(s).blocks)).map(obj).filter((b) => b.block === 'map' && b.kind !== 'states');
  const drawn = new Set(maps.flatMap((b) => toList(b.layers).flatMap(toList)).map((c) => String(isObject(c) ? c.item : c).replace(/^[a-z0-9-]+:/, '')));
  for (const c of externals) {
    if (!reached.has(c.key)) problems.push(`the external component ${c.key} has no connection to it, so nothing says what relies on it`);
    if (maps.length && !drawn.has(`solution-spec.components.${c.key}`)) problems.push(`the external component ${c.key} is on no map`);
  }
  return { names, roles, problems, unsaid };
}

function main(argv) {
  const all = argv.includes('--all');
  const [dir, ...rest] = argv.filter((a) => a !== '--all');
  if (!dir || rest.length) {
    console.error('Usage: node outside-systems.mjs <solution folder> [--all]');
    return 2;
  }
  try {
    const reader = fsReader(path.resolve(dir));
    const { spec } = readSpec(reader);
    const presentation = Object.values(PRESENTATION_FILES).some((f) => reader.exists(f)) ? readPresentation(reader).presentation : {};
    const unread = [];
    const { names, roles, problems } = outsideSystems({ spec, requirements: readRequirements(reader, unread), presentation });
    for (const u of unread) console.error(u);
    if (all) for (const r of roles) console.log(`${r.component}'s ${r.role}: ${r.as ?? 'not said'}`);
    if (all) for (const n of names) console.log(`${n.name}: ${n.how ?? n.problem ?? 'not accounted for'} (${[...n.places].join(', ')})`);
    else for (const p of problems) console.log(p);
    console.error(problems.length ? `${problems.length} to fix` : 'Every service says what it relies on, every name is accounted for, and every external component is connected');
    return problems.length || unread.length ? 1 : 0;
  } catch (e) {
    console.error(e instanceof LoadError ? e.message : `Failed: ${e.stack ?? e}`);
    return 2;
  }
}

// The real path, so it also runs when started through a link to the
// skill's folder.
const startedAs = process.argv[1] && existsSync(process.argv[1]) ? realpathSync(process.argv[1]) : '';
if (startedAs && import.meta.url === pathToFileURL(startedAs).href) process.exitCode = main(process.argv.slice(2));
