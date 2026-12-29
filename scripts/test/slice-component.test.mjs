// The solution folder's statement and slice scripts, run as an agent
// would run them: copied into a solution folder, with no Node involved.
// Each test runs once per shell found here: sh, and PowerShell (pwsh or
// powershell). A shell that isn't installed is skipped.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(here, 'fixture-slice');
const ASSETS = path.join(here, '..', '..', 'assets', 'solution-folder', 'scripts');
const CASE_TEXT = /case-(text|step|outcome)/;

const works = (command, args) => {
  const r = spawnSync(command, args, { encoding: 'utf8' });
  return !r.error && r.status === 0;
};

const powershell = ['pwsh', 'powershell'].find((command) =>
  works(command, ['-NoProfile', '-Command', 'exit 0']),
);

const shells = [
  {
    name: 'sh',
    available: works('sh', ['-c', 'exit 0']),
    command: (script, args) => ['sh', [`scripts/${script}.sh`, ...args]],
    flags: { yaml: '--yaml', component: '--component' },
  },
  {
    name: 'PowerShell',
    available: Boolean(powershell),
    command: (script, args) => [powershell, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join('scripts', `${script}.ps1`), ...args]],
    flags: { yaml: '-Yaml', component: '-Component' },
  },
];
for (const shell of shells) shell.run = (script, args, cwd) => spawnSync(...shell.command(script, args), { cwd, encoding: 'utf8' });

// A fresh solution folder holding the fixture and the scripts, and an
// empty package folder beside it.
function setUp(...folder) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'slice-'));
  const solution = path.join(root, ...folder, 'room-booking');
  cpSync(path.join(FIXTURE, 'room-booking'), solution, { recursive: true });
  cpSync(ASSETS, path.join(solution, 'scripts'), { recursive: true });
  const pkg = path.join(root, 'room-booking-service');
  mkdirSync(pkg);
  return { root, solution, pkg };
}

const filesUnder = (dir, prefix = '') =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? filesUnder(path.join(dir, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  ).sort();

const read = (file) => readFileSync(file, 'utf8');

const gitIn = (cwd) => (...args) => {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};
const KEY = 'room-booking-service';
const UNAPPROVED = /unapproved/;
const specOf = (solution) => path.join(solution, 'spec', 'solution-spec.yaml');
const sliceOf = (pkg) => path.join(pkg, 'spec', 'plan', 'room-booking', 'spec', 'solution-spec.yaml');
const temporary = (solution) => readdirSync(solution).filter((name) => name.startsWith('.committed'));
// A plan committed with the files every solution folder gets, then changed on
// disk only. `top` is the folder of its repository.
function changedPlan({ solution, top = solution }) {
  cpSync(path.join(ASSETS, '..'), solution, { recursive: true });
  const git = gitIn(top);
  git('init', '-q');
  git('add', '-A', '-f');
  git('commit', '-qm', 'Plan');
  const was = read(specOf(solution));
  const edited = was.replace(/^( +)room-booking-service:.*$/m, '$&\n$1$1unapproved: yes');
  assert.notEqual(edited, was);
  writeFileSync(specOf(solution), edited);
  return git;
}
// The slice script's last step, for a run that can be interrupted while the
// committed files are there: says so in a file, and waits.
const WAITING = {
  sh: 'echo here >"$(dirname "$0")/../../waiting"\nsleep 60\n',
  PowerShell: "[System.IO.File]::WriteAllText((Join-Path $PSScriptRoot '..\\..\\waiting'), 'here')\nStart-Sleep 60\n",
};
async function until(done, what) {
  for (const end = Date.now() + 60_000; Date.now() < end; await new Promise((r) => setTimeout(r, 100))) if (done()) return;
  assert.fail(`${what} never happened`);
}

// Pressing Ctrl+C, or its signal, once the committed files are there.
const INTERRUPTS = [
  { name: 'sh', skip: !shells[0].available, stop: (solution, pkg) => spawnSync('sh', ['-c', 'sh scripts/slice-component.sh "$1" "$2" & until [ -e waiting ]; do sleep 1; done; kill -TERM $!; wait $!', 'sh', KEY, pkg], { cwd: solution, encoding: 'utf8' }) },
  ...['pwsh', 'powershell'].map((name) => ({
    name,
    skip: process.platform !== 'win32' || !works(name, ['-NoProfile', '-Command', 'exit 0']),
    stop: (solution, pkg) => {
      const given = { Shell: name, Script: 'scripts\\slice-component.ps1', Arguments: `${KEY} ${pkg}`, Folder: solution, Once: path.join(solution, 'waiting') };
      const args = `-NoProfile -ExecutionPolicy Bypass -File "${path.join(here, 'ctrl-c.ps1')}" ${Object.entries(given).map(([k, v]) => `-${k} "${v}"`).join(' ')}`;
      return spawnSync('powershell', ['-NoProfile', '-Command', `$p = Start-Process powershell -WindowStyle Hidden -Wait -PassThru -ArgumentList $env:CTRL_C_ARGS; exit $p.ExitCode`], { encoding: 'utf8', env: { ...process.env, CTRL_C_ARGS: args } });
    },
  })),
];
for (const { name, skip, stop } of INTERRUPTS) {
  test(`${name}: an interrupted run takes the committed files away`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      changedPlan({ solution });
      const [file, kind] = name === 'sh' ? ['list-requirement-statements.sh', 'sh'] : ['list-requirement-statements.ps1', 'PowerShell'];
      writeFileSync(path.join(solution, 'scripts', file), WAITING[kind].replace('sleep 60', 'sleep 5'));
      const r = stop(solution, pkg);
      assert.ok(existsSync(path.join(solution, 'waiting')), `it never got that far: ${r.stderr}`);
      assert.equal(r.status, 1, r.status === 9 ? 'it went on' : `exit ${r.status}: ${r.stderr}`);
      assert.deepEqual(temporary(solution), []);
      assert.deepEqual(filesUnder(pkg), []);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });
}

for (const shell of shells) {
  const skip = shell.available ? false : `${shell.name} isn't installed here`;
  const { yaml, component } = shell.flags;

  test(`${shell.name}: statements print one line each, without drafts or cases`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      const r = shell.run('list-requirement-statements', [], solution);
      assert.equal(r.status, 0, r.stderr);
      const lines = r.stdout.replace(/\r/g, '').trimEnd().split('\n');
      assert.equal(lines.length, 11);
      assert.equal(lines[1], "book.confirm: A held booking can be confirmed; a confirmed or cancelled one can't be.");
      assert.doesNotMatch(r.stdout, /draft-only/);
      assert.doesNotMatch(r.stdout + r.stderr, CASE_TEXT);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: a word hyphenated across two lines is joined, and "short- and" isn't`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      const dir = path.join(solution, 'spec', 'requirements', 'zz');
      mkdirSync(dir);
      const write = (name, text) => writeFileSync(path.join(dir, `${name}.feature`), `Feature: x\n  ${text.join('\n  ')}\n\n  Scenario: case-text\n    Given case-step\n`);
      write('joined', ['Fixes get one follow-', 'up review, kept up-', 'to-date by the two-', '2nd reader.']);
      write('kept', ['Both short-', 'and long-term stays, pre-', 'or post-paid -', 'always.']);
      const joined = 'Fixes get one follow-up review, kept up-to-date by the two-2nd reader.';
      const kept = 'Both short- and long-term stays, pre- or post-paid - always.';
      let r = shell.run('list-requirement-statements', [], solution);
      assert.equal(r.status, 0, r.stderr);
      assert.ok(r.stdout.includes(`zz.joined: ${joined}`), r.stdout);
      assert.ok(r.stdout.includes(`zz.kept: ${kept}`), r.stdout);
      r = shell.run('list-requirement-statements', [yaml], solution);
      const { zz } = parse(r.stdout);
      assert.deepEqual([zz.joined.trim(), zz.kept.trim()], [joined, kept]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: uncommitted changes in a committed plan stay out of a slice and of the statements, and both say so`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    const git = gitIn(solution);
    const slice = () => shell.run('slice-component', [KEY, pkg], solution);
    const statements = () => shell.run('list-requirement-statements', [], solution);
    const spec = path.join(solution, 'spec', 'solution-spec.yaml');
    const feature = path.join(solution, 'spec', 'requirements', 'zz', 'added.feature');
    const clean = (what) => {
      const s = slice();
      assert.equal(s.status, 0, `${what}: ${s.stderr}`);
      const l = statements();
      assert.doesNotMatch(s.stderr + l.stderr, /uncommitted/, what);
      said = l.stdout;
    };
    const sliceFiles = () => {
      const dir = path.join(pkg, 'spec', 'plan', 'room-booking');
      return Object.fromEntries(filesUnder(dir).map((file) => [file, read(path.join(dir, file)).replaceAll('\r', '')]));
    };
    // The slice is of the last commit, whatever is on disk.
    const changed = (what) => {
      rmSync(path.join(pkg, 'spec'), { recursive: true });
      const s = slice();
      assert.equal(s.status, 0, `${what}: ${s.stderr}`);
      assert.match(s.stderr, /^Note: .*uncommitted changes.*as last committed\r?\n$/, what);
      assert.deepEqual(sliceFiles(), committed, what);
      assert.deepEqual(readdirSync(solution).filter((name) => name.startsWith('.committed')), [], what);
      const l = statements();
      assert.equal(l.status, 0, l.stderr);
      assert.match(l.stderr, /^Note: .*uncommitted changes.*as last committed\r?\n$/, what);
      assert.equal(l.stdout, said, what);
      const own = shell.run('list-requirement-statements', [yaml, component, KEY], solution);
      assert.equal(own.status, 0, own.stderr);
      assert.equal(own.stdout.replaceAll('\r', ''), committed['spec/requirements.yaml'], what);
    };
    let committed;
    let said;
    try {
      clean('outside git');
      git('init', '-q');
      clean('a plan never committed');
      git('add', '.');
      git('commit', '-qm', 'Plan');
      clean('committed');
      writeFileSync(path.join(solution, 'spec', 'solution-spec.draft.yaml'), 'solution: room-booking\n');
      writeFileSync(path.join(solution, 'spec', 'other.txt'), 'x\n');
      rmSync(path.join(solution, 'spec', 'solution-spec.draft.yaml'));
      for (const file of filesUnder(path.join(solution, 'spec')).filter((name) => name.includes('.draft.'))) rmSync(path.join(solution, 'spec', file));
      clean('only a file they never read');
      committed = sliceFiles();
      const was = read(spec);
      const edited = was.replace(/^( +)room-booking-service:.*$/m, '$&\n$1$1unapproved: yes');
      assert.notEqual(edited, was);
      writeFileSync(spec, edited);
      changed('the spec');
      git('add', 'spec/solution-spec.yaml');
      changed('staged');
      const listed = path.join(solution, 'spec', 'requirements', 'book');
      const statement = path.join(listed, readdirSync(listed).find((name) => name.endsWith('.feature')));
      writeFileSync(statement, read(statement).replace(/^Feature:.*$/m, '$&\n  Unapproved words.'));
      changed('a statement');
      rmSync(spec);
      assert.equal(slice().status, 0);
      assert.deepEqual(sliceFiles(), committed, 'the spec gone from disk');
      assert.equal(statements().stdout, said, 'the spec gone from disk');
      writeFileSync(spec, edited);
      const none = shell.run('slice-component', ['no-such-component', pkg], solution);
      assert.equal(none.status, 1);
      assert.deepEqual(readdirSync(solution).filter((name) => name.startsWith('.committed')), []);
      git('add', 'spec');
      git('commit', '-qm', 'Approved');
      clean('approved');
      assert.match(sliceFiles()['spec/solution-spec.yaml'], /unapproved: yes/);
      mkdirSync(path.dirname(feature), { recursive: true });
      writeFileSync(feature, 'Feature: zz.added\n  Something new.\n\n  Scenario: s\n    Given x\n');
      committed = sliceFiles();
      changed('a new requirement');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: when git can't read its repository there is no slice, and no statements either`, { skip }, () => {
    for (const [what, breakIt, env] of [
      ['an index it cannot read', (solution) => writeFileSync(path.join(solution, '.git', 'index'), 'not an index')],
      ['a repository of another account', () => {}, { GIT_TEST_ASSUME_DIFFERENT_OWNER: '1', GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_NOSYSTEM: '1' }],
      ['a last commit that is gone', (solution) => rmSync(path.join(solution, '.git', 'objects'), { recursive: true, force: true })],
    ]) {
      const at = setUp();
      const was = { ...process.env };
      try {
        changedPlan(at);
        breakIt(at.solution);
        Object.assign(process.env, env);
        const s = shell.run('slice-component', [KEY, at.pkg], at.solution);
        assert.equal(s.status, 1, `${what}: ${s.stderr}`);
        assert.match(s.stderr, /^Git can't read the repository.*No slice was written/, what);
        assert.deepEqual(readdirSync(at.pkg), [], what);
        const l = shell.run('list-requirement-statements', [], at.solution);
        assert.equal(l.status, 1, l.stderr);
        assert.match(l.stderr, /^Git can't read the repository.*Nothing was printed/, what);
        assert.equal(l.stdout, '', what);
      } finally {
        for (const name of Object.keys(env ?? {})) if (name in was) process.env[name] = was[name]; else delete process.env[name];
        rmSync(at.root, { recursive: true, force: true });
      }
    }
  });

  test(`${shell.name}: a plan moved since the last commit is sliced as it is on disk, and stderr says so`, { skip }, () => {
    const { root, solution, pkg } = setUp('plans');
    try {
      changedPlan({ solution, top: path.dirname(solution) });
      const moved = path.join(path.dirname(solution), 'moved');
      renameSync(solution, moved);
      const s = shell.run('slice-component', [KEY, pkg], moved);
      assert.equal(s.status, 0, s.stderr);
      assert.equal(s.stderr.match(/isn't in its git repository's last commit/g)?.length, 1, s.stderr);
      assert.match(shell.run('list-requirement-statements', [], moved).stderr, /^Note: the plan isn't in its git repository's last commit/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: neither the folder's path nor .gitattributes lets an uncommitted change through`, { skip }, () => {
    for (const [folder, attributes] of [['my.draft.plans'], ["o'brien & co"], ['pl [1] x'], ['caf\u00e9 $x'], ['plain', '*.feature export-ignore\n*.yaml export-ignore\n']]) {
      const { root, solution, pkg } = setUp(folder);
      try {
        const top = path.dirname(solution);
        if (attributes) writeFileSync(path.join(top, '.gitattributes'), attributes);
        changedPlan({ solution, top });
        const s = shell.run('slice-component', [KEY, pkg], solution);
        assert.equal(s.status, 0, `${folder}: ${s.stderr}`);
        assert.match(s.stderr, /as last committed/, folder);
        assert.doesNotMatch(read(sliceOf(pkg)), UNAPPROVED, folder);
        assert.deepEqual(temporary(solution), [], folder);
        const l = shell.run('list-requirement-statements', [], solution);
        assert.match(l.stderr, /as last committed/, folder);
        assert.notEqual(l.stdout, '', folder);
        assert.doesNotMatch(l.stdout, UNAPPROVED, folder);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    }
  });

  test(`${shell.name}: a slice of the last commit has the line ends that were committed`, { skip }, () => {
    const { root, solution, pkg } = setUp('plans');
    try {
      const top = path.dirname(solution);
      writeFileSync(path.join(top, '.gitattributes'), '* text=auto eol=lf\n');
      mkdirSync(path.join(solution, 'spec', 'model-providers'), { recursive: true });
      writeFileSync(path.join(solution, 'spec', 'model-providers', 'someone.yaml'), 'a: 1\nb: 2\n');
      changedPlan({ solution, top })('config', 'core.autocrlf', 'true');
      const s = shell.run('slice-component', [KEY, pkg], solution);
      assert.equal(s.status, 0, s.stderr);
      const copied = path.join(path.dirname(sliceOf(pkg)), 'model-providers', 'someone.yaml');
      assert.equal(read(copied), 'a: 1\nb: 2\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: what a killed run leaves is out of git's and a search's sight, and goes with a later run`, { skip }, async () => {
    const { root, solution, pkg } = setUp();
    try {
      const git = changedPlan({ solution });
      // a folder set up before its .gitignore knew of these
      writeFileSync(path.join(solution, '.gitignore'), '');
      git('add', '.gitignore');
      git('commit', '-qm', 'An older .gitignore');
      const script = path.join(solution, 'scripts', `list-requirement-statements.${shell.name === 'sh' ? 'sh' : 'ps1'}`);
      const was = read(script);
      writeFileSync(script, WAITING[shell.name]);
      const run = spawn(...shell.command('slice-component', [KEY, pkg]), { cwd: solution, stdio: 'ignore' });
      await until(() => existsSync(path.join(solution, 'waiting')), 'the last step');
      const [left] = temporary(solution);
      assert.ok(filesUnder(path.join(solution, left)).some((file) => file.endsWith('.feature')));
      assert.doesNotMatch(git('status', '--porcelain', '-uall'), /committed/);
      if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(run.pid), '/T', '/F']);
      else run.kill('SIGKILL');
      await new Promise((r) => { if (run.exitCode !== null || run.signalCode) r(); else run.on('exit', r); });
      writeFileSync(script, was);
      assert.deepEqual(temporary(solution), [left]);
      // one that another run may still be using stays
      assert.equal(shell.run('slice-component', [KEY, pkg], solution).status, 0);
      assert.deepEqual(temporary(solution), [left]);
      const old = new Date(Date.now() - 20 * 60_000);
      utimesSync(path.join(solution, left), old, old);
      assert.equal(shell.run('slice-component', [KEY, pkg], solution).status, 0);
      assert.deepEqual(temporary(solution), []);
    } finally {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
  });

  test(`${shell.name}: an option it doesn't know is refused, printing no statement`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      const wrong = [['-Bogus'], ['--bogus', 'x'], ['stray'], [yaml, 'stray'], [component, 'room-booking-service', 'stray'], [component], [component, '']];
      for (const args of wrong) {
        const r = shell.run('list-requirement-statements', args, solution);
        assert.equal(r.status, 2, `${args.join(' ')}: ${r.stdout}${r.stderr}`);
        assert.equal(r.stdout, '');
        assert.notEqual(r.stderr, '');
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: YAML mode for one component is a slice's requirements.yaml`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      const r = shell.run('list-requirement-statements', [yaml, component, 'room-booking-service'], solution);
      assert.equal(r.status, 0, r.stderr);
      const expected = read(path.join(FIXTURE, 'expected', 'room-booking-service', 'spec', 'requirements.yaml'));
      assert.equal(r.stdout, expected);
      assert.equal(parse(r.stdout).book['no-overlap'].trim().split(' ')[0], 'No');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: YAML mode lists only the component's own requirements`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      const r = shell.run('list-requirement-statements', [yaml, component, 'facilities-ui'], solution);
      assert.equal(r.status, 0, r.stderr);
      assert.deepEqual(Object.keys(parse(r.stdout)), ['rooms']);
      assert.deepEqual(Object.keys(parse(r.stdout).rooms), ['manage']);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: YAML mode without a component lists every statement`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      const r = shell.run('list-requirement-statements', [yaml], solution);
      assert.equal(r.status, 0, r.stderr);
      const doc = parse(r.stdout);
      assert.equal(Object.values(doc).flatMap(Object.keys).length, 11);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: an unknown component, or a listed requirement with no file, fails by key`, { skip }, () => {
    const { root, solution } = setUp();
    try {
      let r = shell.run('list-requirement-statements', [component, 'nothing-here'], solution);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /No component nothing-here/);

      const specFile = path.join(solution, 'spec', 'solution-spec.yaml');
      writeFileSync(
        specFile,
        read(specFile).replace('      - requirements.rooms.manage\n    why-separate: >\n      People', '      - requirements.rooms.manage\n      - requirements.book.draft-only\n    why-separate: >\n      People'),
      );
      r = shell.run('list-requirement-statements', [yaml, component, 'facilities-ui'], solution);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /book\.draft-only: listed on facilities-ui but has no approved requirement file/);
      assert.doesNotMatch(r.stdout + r.stderr, CASE_TEXT);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: the slice script writes the slice the spec-component example shows`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      writeFileSync(path.join(pkg, 'spec-locations.yaml'), 'contact-formats: ../contact-formats\r\nroom-booking: ../room-booking\r\n');
      const r = shell.run('slice-component', ['room-booking-service', pkg], solution);
      assert.equal(r.status, 0, r.stderr);
      assert.match(r.stderr, /drafts awaiting approval/);

      const slice = path.join(pkg, 'spec', 'plan', 'room-booking');
      const expected = path.join(FIXTURE, 'expected', 'room-booking-service');
      assert.deepEqual(filesUnder(slice), filesUnder(expected));
      for (const file of filesUnder(expected)) {
        assert.equal(read(path.join(slice, file)), read(path.join(expected, file)), file);
      }
      assert.equal(
        read(path.join(pkg, 'spec-locations.yaml')),
        'contact-formats: ../contact-formats\nroom-booking: spec/plan/room-booking\n',
      );
      assert.deepEqual(readdirSync(path.join(pkg, 'spec', 'plan')), ['room-booking']);
      for (const file of filesUnder(pkg)) {
        assert.doesNotMatch(read(path.join(pkg, file)), CASE_TEXT, file);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: a slice keeps only its component and the connections that touch it`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      const r = shell.run('slice-component', ['booking-skill', pkg], solution);
      assert.equal(r.status, 0, r.stderr);
      const slice = path.join(pkg, 'spec', 'plan', 'room-booking', 'spec');
      const spec = parse(read(path.join(slice, 'solution-spec.yaml')));
      assert.deepEqual(Object.keys(spec.components), ['booking-skill']);
      assert.deepEqual(Object.keys(spec.connections), ['skill-books-rooms']);
      // What is about the whole solution is beside the slice, ignored by git.
      assert.deepEqual(Object.keys(spec), ['format', 'solution', 'components', 'connections']);
      const context = parse(read(path.join(slice, '..', 'plan-context.yaml')));
      assert.deepEqual(Object.keys(context), ['problem', 'budget', 'stakes', 'constraints', 'no-gos']);
      assert.deepEqual(Object.keys(context.constraints), ['two-credentials']);
      assert.deepEqual(Object.keys(context['no-gos']), ['recurring-bookings']);
      assert.equal(read(path.join(slice, '..', '.gitignore')), 'plan-context.yaml\n');
      // Only a service calls a model itself.
      assert.equal(existsSync(path.join(slice, 'model-providers')), false);
      assert.equal(spec.solution, 'room-booking');
      assert.deepEqual(parse(read(path.join(slice, 'requirements.yaml'))), {
        integrations: { 'hold-then-plan': "A room held in chat shows in that day's plan until it is cancelled.\n" },
      });
      assert.equal(read(path.join(pkg, 'spec-locations.yaml')), 'room-booking: spec/plan/room-booking\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: a component with no connections loses the connections section`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      const specFile = path.join(solution, 'spec', 'solution-spec.yaml');
      writeFileSync(
        specFile,
        read(specFile).replace(
          '\nconnections:\n',
          '  # A note on the next component.\n  audit-log:\n    kind: library\n    action: reuse\n    purpose: Records changes\n    owns: [the record]\n    does-not: [read it]\n    location: npm:audit-log\n\nconnections:\n  # A note on the first connection.\n',
        ),
      );
      const r = shell.run('slice-component', ['audit-log', pkg], solution);
      assert.equal(r.status, 0, r.stderr);
      const slice = path.join(pkg, 'spec', 'plan', 'room-booking', 'spec');
      const text = read(path.join(slice, 'solution-spec.yaml'));
      const spec = parse(text);
      assert.deepEqual(Object.keys(spec.components), ['audit-log']);
      assert.equal(spec.connections, undefined);
      assert.match(text, /# A note on the next component\./);
      assert.doesNotMatch(text, /first connection/);
      assert.equal(read(path.join(slice, 'requirements.yaml')).split('\n').slice(2).join('\n'), '{}\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: comments that may be about the whole plan stay out of the slice`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      const specFile = path.join(solution, 'spec', 'solution-spec.yaml');
      const text = read(specFile)
        .replace(/^format: .*$/m, (line) => `# WHOLE top\n${line}  # WHOLE format`)
        .replace(/^solution: .*$/m, (line) => `${line}  # WHOLE solution`)
        .replace(/^components:\n/m, '# WHOLE above\ncomponents:\n  # WHOLE first component\n')
        .replace(/^connections:\n/m, '# WHOLE above connections\nconnections:\n  # WHOLE first connection\n');
      writeFileSync(specFile, `${text}# WHOLE end\n`);
      const component = Object.keys(parse(text).components)[0];
      const r = shell.run('slice-component', [component, pkg], solution);
      assert.equal(r.status, 0, r.stderr);
      const slice = path.join(pkg, 'spec', 'plan', 'room-booking');
      const cut = read(path.join(slice, 'spec', 'solution-spec.yaml'));
      assert.doesNotMatch(cut, /WHOLE/);
      assert.equal(parse(cut).solution, 'room-booking');
      const context = read(path.join(slice, 'plan-context.yaml'));
      assert.deepEqual(context.match(/# WHOLE.*/g), ['# WHOLE top', '# WHOLE above', '# WHOLE first component', '# WHOLE above connections', '# WHOLE first connection', '# WHOLE end']);
      assert.doesNotThrow(() => parse(context));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: running it again replaces the old slice`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      assert.equal(shell.run('slice-component', ['room-booking-service', pkg], solution).status, 0);
      const stale = path.join(pkg, 'spec', 'plan', 'room-booking', 'spec', 'stale.yaml');
      writeFileSync(stale, 'x: 1\n');
      const r = shell.run('slice-component', ['room-booking-service', pkg], solution);
      assert.equal(r.status, 0, r.stderr);
      assert.equal(existsSync(stale), false);
      assert.equal(read(path.join(pkg, 'spec-locations.yaml')), 'room-booking: spec/plan/room-booking\n');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test(`${shell.name}: the slice script refuses a bad call and leaves nothing behind`, { skip }, () => {
    const { root, solution, pkg } = setUp();
    try {
      let r = shell.run('slice-component', ['nothing-here', pkg], solution);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /No component nothing-here/);
      const plan = path.join(pkg, 'spec', 'plan');
      assert.deepEqual(existsSync(plan) ? readdirSync(plan) : [], []);

      r = shell.run('slice-component', ['room-booking-service', path.join(solution, 'spec')], solution);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /inside the solution folder/);

      r = shell.run('slice-component', ['Not-Kebab', pkg], solution);
      assert.equal(r.status, 2);

      r = shell.run('slice-component', ['room-booking-service', path.join(root, 'missing')], solution);
      assert.equal(r.status, 1);

      const specFile = path.join(solution, 'spec', 'solution-spec.yaml');
      writeFileSync(specFile, read(specFile).replace('\nconnections:\n', '\nconnections: {}\nold-connections:\n'));
      r = shell.run('slice-component', ['room-booking-service', pkg], solution);
      assert.equal(r.status, 1);
      assert.match(r.stderr, /block style/);
      assert.equal(existsSync(path.join(pkg, 'spec-locations.yaml')), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
}
