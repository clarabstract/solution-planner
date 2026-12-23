// Reads a solution folder from disk: the spec, the requirement files and the
// presentation. Nothing here interprets references.

import path from 'node:path';
import { parse } from 'yaml';
import { AstBuilder, GherkinClassicTokenMatcher, Parser } from '@cucumber/gherkin';
import { IdGenerator } from '@cucumber/messages';
import { folderReader } from 'review-viewer/readers.mjs';
import { PROVENANCE_FILE, readRatings } from 'review-viewer/attention.mjs';
import { isObject } from './util.mjs';

export class LoadError extends Error {}

// A reader gives the loader a solution folder's files by path relative to the
// folder ('spec/solution-spec.yaml'): describe(rel) names it in messages and
// req.file, exists(rel), read(rel) returns the text, list(rel) what is in a
// folder (see readers.mjs), and requirementFiles() lists [{ group, file }]
// under spec/requirements. fsReader reads the disk; the review server and
// diff-sources.mjs give plannerReader one over a copy or a git commit.
export function plannerReader(base) {
  return {
    ...base,
    requirementFiles() {
      const out = [];
      for (const group of base.list('spec/requirements')) {
        if (!group.dir) continue;
        for (const file of base.list(`spec/requirements/${group.name}`)) out.push({ group: group.name, file: file.name });
      }
      return out;
    },
  };
}

export const fsReader = (dir) => plannerReader(folderReader(dir));

function readYaml(reader, rel, what) {
  const file = reader.describe(rel);
  let source;
  try {
    source = reader.read(rel);
  } catch (e) {
    throw new LoadError(`Cannot read ${what} (${file}): ${e.message}`);
  }
  let doc;
  try {
    doc = parse(source, { logLevel: 'error' });
  } catch (e) {
    throw new LoadError(`Cannot parse ${what} (${file}): ${e.message.split('\n')[0]}`);
  }
  if (!isObject(doc)) throw new LoadError(`${what} (${file}) is not a YAML mapping`);
  return doc;
}

// ---- Gherkin -------------------------------------------------------------

const dedent = (s) =>
  String(s ?? '')
    .split('\n')
    .map((l) => l.trim())
    .join('\n')
    .trim();

function convertStep(step) {
  const out = { keyword: step.keyword.trim(), text: step.text };
  if (step.dataTable) out.table = step.dataTable.rows.map((r) => r.cells.map((c) => c.value));
  if (step.docString) out.docString = step.docString.content;
  return out;
}

const tagsOf = (node) => (node.tags ?? []).map((t) => t.name);

function convertScenario(sc) {
  return {
    kind: 'case',
    keyword: sc.keyword.trim(),
    name: sc.name,
    tags: tagsOf(sc),
    description: dedent(sc.description),
    steps: sc.steps.map(convertStep),
    examples: (sc.examples ?? []).map((ex) => ({
      name: ex.name,
      tags: tagsOf(ex),
      description: dedent(ex.description),
      header: ex.tableHeader ? ex.tableHeader.cells.map((c) => c.value) : [],
      rows: (ex.tableBody ?? []).map((r) => r.cells.map((c) => c.value)),
    })),
  };
}

function convertChildren(children) {
  let background = null;
  const items = [];
  for (const child of children) {
    if (child.background) background = child.background.steps.map(convertStep);
    else if (child.scenario) items.push(convertScenario(child.scenario));
    else if (child.rule) {
      const rule = convertChildren(child.rule.children);
      items.push({
        kind: 'rule',
        name: child.rule.name,
        tags: tagsOf(child.rule),
        description: dedent(child.rule.description),
        background: rule.background,
        items: rule.items,
      });
    }
  }
  return { background, items };
}

export function parseFeature(source) {
  const parser = new Parser(new AstBuilder(IdGenerator.uuid()), new GherkinClassicTokenMatcher());
  const doc = parser.parse(source);
  if (!doc.feature) throw new Error('no Feature found');
  const { background, items } = convertChildren(doc.feature.children);
  return { title: doc.feature.name, tags: tagsOf(doc.feature), statement: dedent(doc.feature.description), background, items };
}

export function countCases(items) {
  let n = 0;
  for (const it of items) n += it.kind === 'rule' ? countCases(it.items) : 1;
  return n;
}

// ---- Requirements --------------------------------------------------------

// drafts: false leaves out every .draft.feature, so the approved files alone.
export function readRequirements(reader, problems, { drafts = true } = {}) {
  const found = new Map(); // key -> {rel, draft}
  for (const { group, file: f } of reader.requirementFiles()) {
    if (!f.endsWith('.feature')) continue;
    const isDraft = f.endsWith('.draft.feature');
    if (isDraft && !drafts) continue;
    const name = f.slice(0, -(isDraft ? '.draft.feature'.length : '.feature'.length));
    const key = `${group}.${name}`;
    const prev = found.get(key);
    if (!prev || isDraft) found.set(key, { rel: `spec/requirements/${group}/${f}`, draft: isDraft });
  }
  const out = new Map();
  for (const key of [...found.keys()].sort()) {
    const { rel, draft } = found.get(key);
    const file = reader.describe(rel);
    const [activity, name] = key.split('.');
    const req = { key, activity, name, file, draft, statement: '', background: null, items: [], error: null };
    try {
      Object.assign(req, parseFeature(reader.read(rel)));
    } catch (e) {
      req.error = String(e.message).split('\n')[0];
      problems.push(`Requirement file ${path.basename(file)} (${key}) is not valid Gherkin: ${req.error}`);
    }
    out.set(key, req);
  }
  return out;
}

// ---- The solution folder -------------------------------------------------

// preferDraft: true (the loader's rule) reads the draft whenever there is one;
// false reads the approved file and falls back to the draft only without one.
function pick(reader, draftRel, approvedRel, preferDraft) {
  return preferDraft ? reader.exists(draftRel) : !reader.exists(approvedRel) && reader.exists(draftRel);
}

export const SPEC_FILES = { draft: 'spec/solution-spec.draft.yaml', approved: 'spec/solution-spec.yaml' };
export const PRESENTATION_FILES = { draft: 'review/presentation.draft.yaml', approved: 'review/presentation.yaml' };

export function readSpec(reader, { preferDraft = true } = {}) {
  const isDraft = pick(reader, SPEC_FILES.draft, SPEC_FILES.approved, preferDraft);
  const rel = isDraft ? SPEC_FILES.draft : SPEC_FILES.approved;
  return { specFile: reader.describe(rel), isDraft, spec: readYaml(reader, rel, 'the solution spec') };
}

export function readPresentation(reader, { preferDraft = true } = {}) {
  const presentationDraft = pick(reader, PRESENTATION_FILES.draft, PRESENTATION_FILES.approved, preferDraft);
  const rel = presentationDraft ? PRESENTATION_FILES.draft : PRESENTATION_FILES.approved;
  return { presentation: readYaml(reader, rel, 'the presentation'), presentationDraft };
}

// The attention ratings (review/attention.json), or null when there are none
// or the file can't be read (which is added to `problems`).
export function readItemRatings(dir, reader, problems) {
  try {
    return readRatings(dir, reader);
  } catch (e) {
    problems.push(e.message);
    return null;
  }
}

// Which items were changed because of a finding, from the provenance record:
// reference -> { finding, package } (attention-rater's provenance-format.md,
// "What made a plan change"). Empty without a record, or one that can't be
// read: the review server says so when it matters.
export function readCauses(reader) {
  let record = null;
  try {
    record = reader.exists(PROVENANCE_FILE) ? parse(reader.read(PROVENANCE_FILE), { logLevel: 'silent' }) : null;
  } catch {}
  const said = (v) => typeof v === 'string' && v.trim() !== '';
  return new Map(Object.entries(isObject(record) ? record : {}).filter(([, e]) => isObject(e?.because) && said(e.because.finding) && said(e.because.package)).map(([ref, e]) => [ref, e.because]));
}

// `reader` defaults to the disk; the review server passes the copy it holds
// while a revision is in progress (review-revision.mjs).
export function loadSolution(dir, reader = fsReader(dir)) {
  const { specFile, isDraft, spec } = readSpec(reader);
  const { presentation, presentationDraft } = readPresentation(reader);
  const loadProblems = [];
  const requirements = readRequirements(reader, loadProblems);
  // a new plan's requirements hold only their wording until it's approved; a revision's draft without a case is a fault
  if (isDraft && !reader.exists(SPEC_FILES.approved)) {
    for (const r of requirements.values()) r.awaitsCases = r.draft && !r.error && !r.items.length;
  }
  const ratings = readItemRatings(dir, reader, loadProblems);
  return { dir, specFile, isDraft, spec, presentation, presentationDraft, requirements, ratings, causes: readCauses(reader), loadProblems };
}
