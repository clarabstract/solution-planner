// The "what changed" view end to end: a real server on port 0 against a
// temporary git repository built from the fixture, and against drafts
// beside approved files; plus the static export's --diff.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, stringify } from 'yaml';
import { query } from './gql.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixture');
const TMP = path.join(HERE, '..', '.diff-tmp');
mkdirSync(TMP, { recursive: true });
// .diff-tmp sits inside the skill's own repository: git discovery stops there
process.env.GIT_CEILING_DIRECTORIES = TMP;
const { startServer } = await import('../review-server.mjs');

const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
  try { if (!readdirSync(TMP).length) rmdirSync(TMP); } catch {}
});
let n = 0;
const tempDir = (name) => {
  const d = path.join(TMP, `srv-${name}-${process.pid}-${n++}`);
  mkdirSync(d, { recursive: true });
  made.push(d);
  return d;
};
const ID = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgsign=false', '-c', 'init.defaultBranch=main'];
function g(repo, ...args) {
  assert.ok(path.resolve(repo).startsWith(path.resolve(TMP) + path.sep));
  return execFileSync('git', [...ID, ...args], { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}
const commit = (repo, msg) => { g(repo, 'add', '-A'); g(repo, 'commit', '-q', '-m', msg); };

// Two commits: the second edits a statement, adds and removes a case,
// removes a component (and its connection), adds a connection and changes a note.
function makeRepo() {
  const repo = tempDir('repo');
  g(repo, 'init', '-q');
  const sol = path.join(repo, 'plans', 'sol');
  cpSync(FIXTURE, sol, { recursive: true });
  rmSync(path.join(sol, 'review', 'index.html'), { force: true });
  // a subtitle on the box that the second commit removes
  const firstPres = path.join(sol, 'review', 'presentation.yaml');
  writeFileSync(firstPres, readFileSync(firstPres, 'utf8').replace('          solution-spec.components.write-reminder: wording only\n', '          solution-spec.components.write-reminder: wording only\n          solution-spec.components.client-directory: looks up contacts\n'));
  assert.match(readFileSync(firstPres, 'utf8'), /looks up contacts/);
  commit(repo, 'first');
  const specFile = path.join(sol, 'spec', 'solution-spec.draft.yaml');
  const spec = parse(readFileSync(specFile, 'utf8'));
  delete spec.components['client-directory'];
  delete spec.connections['script-reads-clients'];
  spec.connections['wording-reads-billing'] = { from: 'components.write-reminder', to: 'components.billing-service', uses: ['invoice totals'], 'contract-owner': 'components.billing-service' };
  writeFileSync(specFile, stringify(spec));
  const req = path.join(sol, 'spec', 'requirements', 'remind', 'after-a-week.feature');
  writeFileSync(req, readFileSync(req, 'utf8').replace(/^(Feature: .*\n\n)(.*)$/m, '$1$2 Even in holiday weeks.').replace(/\n(Example|Scenario)[^\n]*\n[\s\S]*$/, '\nExample: A brand new case\nGiven an invoice nine days overdue\nThen a reminder goes out\n'));
  const presFile = path.join(sol, 'review', 'presentation.yaml');
  const pres = parse(readFileSync(presFile, 'utf8'));
  pres.notes[0].text = `${pres.notes[0].text} Reworded.`;
  // the presentation still names the removed component; drop it where it's listed
  const drop = (v) => (Array.isArray(v) ? v.map(drop).filter((x) => x !== 'solution-spec.components.client-directory' && !(x && x.item === 'solution-spec.components.client-directory')) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'solution-spec.components.client-directory').map(([k, x]) => [k, drop(x)])) : v);
  pres.story = drop(pres.story);
  pres.notes = pres.notes.filter((x) => !String(x.on ?? '').includes('client-directory'));
  writeFileSync(presFile, stringify(pres));
  commit(repo, 'second');
  return { repo, sol };
}

// Pages are fetched from the server's readable URL; the what-changed data
// comes through GraphQL (changeSources, changes(source)).
const wrap = (s) => {
  const get = async (p) => {
    const r = await fetch(new URL(p, s.url));
    const t = await r.text();
    return { status: r.status, text: t };
  };
  const sources = async () => {
    const r = await query(s, '{ changeSources { repo custom note sources { id label detail } } }');
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    return r.data.changeSources;
  };
  const changes = async (source) => {
    const r = await query(s, 'query($source: String!) { changes(source: $source) }', { source });
    assert.equal(r.errors, null, JSON.stringify(r.errors));
    return r.data.changes;
  };
  return { ...s, get, sources, changes };
};
async function serve(dir) {
  return wrap(await startServer(dir, { out: () => {}, log: () => {}, watchFiles: false }));
}
const pageData = (html) => JSON.parse(/<script type="application\/json" id="changes-data">(.*?)<\/script>/s.exec(html)[1]);

test('git: sources, the comparison as JSON, and the page with it baked in', async () => {
  const { sol } = makeRepo();
  const s = await serve(sol);
  try {
    const src = await s.sources();
    assert.ok(src.sources.some((x) => x.id === 'last-commit'));
    assert.equal(src.custom, true);

    const c = await s.changes('last-commit');
    const row = (type, key) => c.rows.find((r) => r.type === type && r.key === key);
    assert.equal(row('component', 'client-directory').change, 'removed');
    assert.equal(row('connection', 'wording-reads-billing').change, 'added');
    assert.equal(row('connection', 'script-reads-clients').change, 'removed');
    const req = row('requirement', 'remind.after-a-week');
    const st = req.fields.find((f) => f.field === 'statement');
    assert.match(st.new, /Even in holiday weeks/);
    assert.doesNotMatch(st.old, /holiday/);
    const cases = req.fields.find((f) => f.field === 'cases');
    assert.ok(cases.cases.some((x) => x.change === 'added'));
    assert.ok(cases.cases.some((x) => x.change === 'removed'));
    assert.ok(c.rows.some((r) => r.type === 'note' && r.change === 'changed'));
    assert.match(c.counts, /component removed/);
    // the removed box is drawn on the maps that showed it
    assert.ok(Object.values(c.maps).some((svg) => svg.includes('href="#component-client-directory"')));
    // with the subtitle the old story gave it
    assert.ok(Object.values(c.maps).some((svg) => svg.includes('looks up contacts')));
    // groups run from added/removed down to presentation
    assert.deepEqual(c.rows.map((r) => r.group), [...c.rows.map((r) => r.group)].sort());

    // a range and a single ref give the same answer here
    const range = await s.changes('git:HEAD~1..HEAD');
    assert.equal(range.counts, c.counts);
    const single = await s.changes('git:HEAD~1');
    assert.equal(single.counts, c.counts);

    // the page: off by default (only the control), on with ?changes=
    const plain = await s.get('');
    assert.equal(pageData(plain.text).comparison, null);
    const on = await s.get('?changes=last-commit');
    assert.equal(on.status, 200);
    assert.equal(pageData(on.text).comparison.counts, c.counts);
    const bad = await s.get('?changes=git:--output=x');
    assert.equal(bad.status, 200);
    assert.match(pageData(bad.text).error, /\S/);
    assert.equal(pageData(bad.text).comparison, null);
  } finally {
    await s.close();
  }
});

test('git: uncommitted changes against HEAD', async () => {
  const { sol } = makeRepo();
  const f = path.join(sol, 'spec', 'requirements', 'report', 'what-went-out.feature');
  writeFileSync(f, readFileSync(f, 'utf8').replace(/^(Feature: .*\n\n)(.*)$/m, '$1Rewritten statement entirely.'));
  const s = await serve(sol);
  try {
    assert.ok((await s.sources()).sources.some((x) => x.id === 'uncommitted'));
    const c = await s.changes('uncommitted');
    assert.deepEqual(c.rows.map((r) => `${r.type}:${r.key}:${r.change}`), ['requirement:report.what-went-out:changed']);
  } finally {
    await s.close();
  }
});

test('the changes query refuses hostile or unknown refs', async () => {
  const { sol } = makeRepo();
  const s = await serve(sol);
  try {
    for (const src of ['git:--output=x', 'git:-p', 'git:HEAD:../../etc', 'git:HEAD;rm -rf', 'git:$(whoami)', 'git:a b', 'git:HEAD...main', 'git:..HEAD', 'git:no-such-branch', 'nonsense', '', `git:${'a'.repeat(300)}`, 'git:..\\..\\x']) {
      const r = await query(s, 'query($source: String!) { changes(source: $source) }', { source: src });
      assert.equal(r.errors?.[0]?.extensions?.code, 'BAD_INPUT', src);
      assert.ok(r.errors[0].message, src);
    }
  } finally {
    await s.close();
  }
});

test('drafts beside approved files, with no git', async () => {
  const dir = tempDir('drafts');
  cpSync(FIXTURE, dir, { recursive: true });
  const s = await serve(dir);
  try {
    const src = await s.sources();
    assert.equal(src.repo, false);
    assert.equal(src.sources[0].id, 'draft');
    const c = await s.changes('draft');
    const r = c.rows.find((x) => x.key === 'remind.gentler-for-long-standing');
    assert.equal(r.change, 'changed');
    assert.match(r.fields.find((f) => f.field === 'statement').new, /reach the bookkeeper/);
    const cases = r.fields.find((f) => f.field === 'cases');
    assert.equal(cases.matched.title, 1);
    assert.ok(cases.cases[0].steps.some(([op, t]) => op === '+' && /phone number/.test(t)));
  } finally {
    await s.close();
  }
});

test('no drafts and no repository: the control says so and offers nothing', async () => {
  const dir = tempDir('none');
  cpSync(FIXTURE, dir, { recursive: true });
  rmSync(path.join(dir, 'spec', 'requirements', 'remind', 'gentler-for-long-standing.draft.feature'));
  const s = await serve(dir);
  try {
    const src = await s.sources();
    assert.deepEqual(src.sources, []);
    assert.equal(src.custom, false);
    assert.ok(src.note);
  } finally {
    await s.close();
  }
});

test('the static export bakes the comparison in with --diff, and is unchanged without it', () => {
  const dir = tempDir('export');
  cpSync(FIXTURE, dir, { recursive: true });
  const script = path.join(HERE, '..', 'render-review.mjs');
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: TMP };
  let r = spawnSync(process.execPath, [script, dir], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const plain = readFileSync(path.join(dir, 'review', 'index.html'), 'utf8');
  assert.doesNotMatch(plain, /changes-data/);
  r = spawnSync(process.execPath, [script, dir, '--diff', 'draft'], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const baked = readFileSync(path.join(dir, 'review', 'index.html'), 'utf8');
  const cfg = pageData(baked);
  assert.equal(cfg.mode, 'static');
  assert.ok(cfg.comparison.rows.length);
  assert.doesNotMatch(baked, /REVIEW_SERVER/);
  r = spawnSync(process.execPath, [script, dir, '--diff', 'git:HEAD'], { env, encoding: 'utf8' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /compare/i);
  assert.ok(existsSync(path.join(dir, 'review', 'index.html')));
});

// ---- The doc page (--doc-page): the same comparisons in review-viewer's shape ----

const { default: docAdapter } = await import('../review-adapter-doc.mjs');
const serveDoc = async (dir) => wrap(await startServer(dir, { adapter: docAdapter, out: () => {}, log: () => {}, watchFiles: false }));

test('doc page, git: the comparison as review-viewer draws it, and the page with it baked in and no planner client', async () => {
  const { sol } = makeRepo();
  const s = await serveDoc(sol);
  try {
    const c = await s.changes('last-commit');
    const item = (key) => c.items.find((r) => r.key === key);
    assert.deepEqual(c.gone.map((r) => r.key).sort(), ['component:client-directory', 'connection:script-reads-clients']);
    assert.equal(item('connection:wording-reads-billing').change, 'added');
    assert.equal(item('connection:wording-reads-billing').dom, 'connection-wording-reads-billing');
    const req = item('requirement:remind.after-a-week');
    assert.equal(req.dom, 'requirement-remind.after-a-week');
    assert.equal(req.change, 'changed');
    // the tag stands for what it does on the classic page: the statement's words and each case
    assert.ok(req.fields.some((f) => /statement/.test(f.label) && f.words.some(([op, t]) => op === '+' && /holiday/.test(t))));
    assert.ok(req.fields.some((f) => /^case added/.test(f.label)));
    assert.ok(req.fields.some((f) => /^case removed/.test(f.label)));
    const note = c.items.find((r) => r.key.startsWith('note:') && r.change === 'changed');
    assert.match(note.dom, /^note-\d+$/);
    assert.equal(note.code, false);
    assert.deepEqual(c.counts, { added: c.items.filter((r) => r.change === 'added').length, changed: c.items.filter((r) => r.change === 'changed').length, removed: 2, text: '1 component removed, 1 requirement changed, 1 connection added, 1 removed, 1 note changed, 2 story changes' });
    // the strip says each row's kind and reason, and the requirement opens on the cases that changed
    assert.equal(req.kind, 'requirement');
    assert.match(req.summary, /case/);
    assert.ok(req.cases.some((x) => x.change === 'added') && req.cases.every((x) => typeof x.label === 'string'));
    // the removed box is drawn on the maps that showed it, keyed by the block's id
    assert.ok(Object.entries(c.maps).some(([dom, svg]) => /^s\d+-b\d+$/.test(dom) && svg.includes('href="#component-client-directory"')));
    // the story blocks that changed are rows of their own, on blocks the page has
    assert.ok(c.blocks.length);
    const on = await s.get('?changes=last-commit');
    assert.equal(on.status, 200);
    const cfg = pageData(on.text);
    assert.equal(cfg.kind, 'doc');
    assert.deepEqual(cfg.comparison.counts, c.counts);
    for (const r of [...cfg.comparison.items, ...cfg.comparison.blocks.filter((b) => b.dom), ...cfg.comparison.sections.filter((x) => x.dom)]) assert.match(on.text, new RegExp(`id="${r.dom.replace(/\./g, '\\.')}"`), r.dom);
    for (const dom of Object.keys(cfg.comparison.maps)) assert.match(on.text, new RegExp(`id="${dom}"`));
    assert.doesNotMatch(on.text, /changes-client/);
    const plain = await s.get('');
    assert.equal(pageData(plain.text).kind, 'doc');
    assert.equal(pageData(plain.text).comparison, null);
    const bad = await s.get('?changes=git:--output=x');
    assert.match(pageData(bad.text).error, /\S/);
  } finally {
    await s.close();
  }
});

test('doc page: drafts beside approved files, and the static export with --doc-page --diff', async () => {
  const dir = tempDir('doc-drafts');
  cpSync(FIXTURE, dir, { recursive: true });
  const s = await serveDoc(dir);
  try {
    const c = await s.changes('draft');
    const r = c.items.find((x) => x.key === 'requirement:remind.gentler-for-long-standing');
    assert.equal(r.change, 'changed');
    assert.ok(r.fields.some((f) => f.words?.some(([op, t]) => op === '+' && /reach the bookkeeper/.test(t))));
  } finally {
    await s.close();
  }
  const script = path.join(HERE, '..', 'render-review.mjs');
  const env = { ...process.env, GIT_CEILING_DIRECTORIES: TMP };
  const out = path.join(dir, 'doc.html');
  const r = spawnSync(process.execPath, [script, dir, '--doc-page', '--diff', 'draft', '--out', out], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const cfg = pageData(readFileSync(out, 'utf8'));
  assert.equal(cfg.kind, 'doc');
  assert.equal(cfg.mode, 'static');
  assert.ok(cfg.comparison.items.length);
});
