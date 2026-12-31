# Solution spec format

A solution spec is a YAML file describing how a solution breaks down into components: what each one is for, what it owns and how they connect. It's named `solution-spec.yaml` and sits in the `spec/` folder of a [solution folder](#the-solution-folder) it has to itself. While it's still being reviewed it's named `solution-spec.draft.yaml`, and later stages ignore it until it's renamed. A revision under version control edits it in place instead, so the change shows as a diff. Its requirements are in [separate files](#requirement-files) beside it. If you've found one in a repo, it records the boundaries someone approved before the parts were specified or built. Problems found after approval are raised as files in a `findings/` folder at the root of the solution folder, and the spec itself changes only through the solution planner.

**This version's link:** `https://github.com/clarabstract/solution-planner/blob/v0.5/references/solution-spec-format.md`

**First line of every spec:** this comment points editors that use the [YAML language server](https://github.com/redhat-developer/yaml-language-server) at [the schema](solution-spec.schema.json), which gives them validation, autocomplete and field descriptions.

```yaml
# yaml-language-server: $schema=https://raw.githubusercontent.com/clarabstract/solution-planner/v0.5/references/solution-spec.schema.json
```

The spec stays at boundary level: it says what a component owns, not how it works. Implementation choices, like hosting, libraries and protocols, wait for each component's own spec unless a constraint dictates them. It holds what was approved, not how that was reached: where things came from, alternatives and unknowns are reviewed during planning and stay there.

Everything other parts might refer to has a stable key: kebab-case, except requirements, which are grouped by activity as `activity.name` and map to a file path. A key never changes or gets reused once the spec is approved. Wherever the spec names one of its items, it writes a [reference](#references) to it. Empty optional sections are left out.

Keep every line within 70 columns, including indentation, so the file reads well in a split window or on a phone. Write longer strings as folded blocks (`>`), wrapped at column 70, and longer lists as block lists. Only a URL can run over.

For a complete spec, see [the example](example-solution-spec.yaml).

## The solution folder

Everything approved is under `spec/`, and only that: it's what later stages read and build from. The review's own files are under `review/`. Working files and the files that protect the cases stay at the root.

```
<solution folder>/
  spec/                          approved record
    solution-spec.yaml           solution-spec.draft.yaml while in review
    requirements/
      AGENTS.md
      <activity>/<name>.feature  <name>.draft.feature while in review
    model-providers/             only when a service needs a model provider
  review/
    presentation.yaml            presentation.draft.yaml in a revision
    provenance.yaml              record, committed
    attention.json               record, committed
    answers.yaml                 record, committed: verdicts
    ticks.yaml                   record, committed: "cases reviewed" ticks, written by the server
    logged-findings.yaml         record, committed: small problems left as they are
    questions.yaml               working file
    seen.yaml                    which replies each reviewer has read; kept, never applied
    index.html                   generated
    server.json                  while the review server runs
    revising.json, revising-snapshot/   while a revision is in progress
  findings/
  scripts/
  AGENTS.md
  .ignore
  .gitignore
```

`findings/` exists only while a finding is open. `review/` holds the [presentation](presentation-format.md), which says how to walk a person through the plan, the provenance record and the attention-rater's ratings (formats in the attention-rater skill), and the files the review server writes (see [review-answers-format.md](review-answers-format.md)). The presentation, the provenance record, the ratings, the reviewer's answers (`answers.yaml`: their verdicts) and their ticks (`ticks.yaml`: their "cases reviewed" ticks) are part of the record and are committed, and so are the small problems left as they are (`logged-findings.yaml`). What a record says about something an open finding names is held back from git until the finding is dealt with (see "Review records" in [SKILL.md](../SKILL.md#review-records)), because the repository can be public. Everything else in `review/` is generated or working state, so `.gitignore` keeps it out of version control. For the rest of the root, see [Keeping cases out of later work](#keeping-cases-out-of-later-work).

## Top-level fields

Fields appear in this order, so the file reads from what's being built down to the detail behind it.

| Field | Required | Holds |
| --- | --- | --- |
| `format` | Yes | Link to this version of this reference. Always the first field, so anyone who finds the file can tell what it is. An older link means the spec predates this version, and the planner brings it up to date as a revision |
| `solution` | Yes | The solution's own name, in kebab-case. Another repo writes it before the colon when it [refers](#references) to something here, as in `invoice-reminders:requirements.remind.at-most-weekly`, so it never changes once the spec is approved |
| `problem` | Yes | Who has the problem, how they cope today, and what success looks like, in a few sentences |
| `budget` | Yes | The human attention this is worth. Limits the whole spec, not just the component count |
| `stakes` | Yes | What happens if it goes wrong. Sets how rigorous later specs and tests need to be |
| `components` | Yes | The breakdown. See also [`components`](#components) |
| `connections` | No | Who calls whom |
| `constraints` | No | What the request dictates about the solution. See also [Constraints](#constraints) |
| `no-gos` | No | What's deliberately out of this plan |

## References

Wherever a spec names another item, it writes a reference: a path to that item. There is one way to write one, here and in every spec that points here.

- **A reference walks the `spec/` folder.** Its dot-separated parts name folders, then a file without its extension, then keys inside the file. `requirements.remind.at-most-weekly` is `spec/requirements/remind/at-most-weekly.feature`, and `solution-spec.components.billing-service` is that component's entry in the spec.
- **Inside the solution, a reference resolves locally first.** It starts at the key it sits in and checks that key's siblings, then the keys of each enclosing mapping up to the top of the file, then the files and folders beside the file, and so on up to `spec/`. So a connection's `from` is written `components.send-reminders`, which finds the top-level `components`, and an entry in a component's `requirements` list is written `requirements.remind.at-most-weekly`, which finds the `requirements/` folder beside the spec.
- **The nearest match wins, on the first part only.** Once the first part matches, the rest must resolve from there, or the reference is an error.
- **From another repo, a reference starts with the solution's name and a colon,** and resolves from `spec/`: `invoice-reminders:requirements.remind.at-most-weekly`.
- **A file outside `spec/`,** such as a finding, has no local scope, so its references start at `spec/` too: `solution-spec.components.billing-service.owns`.

A requirement's key is still `activity.name`. It's the Feature title, and the reference to the requirement with `requirements.` taken off the front.

## Requirements

A requirement statement is one thing the solution must do or guarantee, written so someone could tell from outside whether it holds.

- **Single:** one behaviour under one key. Related rules with the same owner share a key if they'd be reviewed together, such as a set of naming rules or the rules on which statuses are final.
- **Observable:** you could write a test for it without seeing the code.
- **Solution-neutral:** it names no components, operations or tables. Each component's `requirements` list covers assignment.
- **Example-free:** specific inputs and outputs belong in the requirement's test cases.

| Statement | Verdict |
| --- | --- |
| A client gets a reminder once an invoice is more than a week overdue | Good |
| A client gets at most one reminder per invoice per week | Good |
| Handle late payers sensibly | Not observable |
| The script calls `listOverdue` every Monday | Not solution-neutral |
| Invoice 1042, due 1 March, gets a reminder on 9 March | A test case, not a statement |

### What a component already guarantees

When a solution uses an existing framework, package or external tool, the plan says to use it, and what this solution needs from it. It doesn't repeat what that component's own contract or docs already promise: how it works, its defaults, how its parts are wired to each other, the protections it brings, or a check that it does its job. None of that is a requirement, constraint, connection, `owns` or `does-not` line, or note. A copy costs review, and goes out of date when the component changes. The systems someone else runs that come with it are not part of this: each is an `external` component of this plan too (see [Component actions](#component-actions)).

| In a plan that uses an existing sign-in package | Verdict |
| --- | --- |
| Sign-in uses `sign-in-package` | Good: a constraint |
| Only the bookkeeper can change an invoice | Good: this solution's own rule |
| Anyone can read the price list without signing in | Good: a setting, but this solution chooses it |
| A token with no user claim is refused | The package's contract. Leave it out |
| `sign-in-package` reads its claim names from `token-package` | The package's own wiring. Leave it out |
| The package's sign-in check passes before launch | A check of the package. Leave it out |

To test a line, ask whether it would still be true, word for word, of any other solution that uses the component. If it would, it's the component's and not this plan's. Something this solution needs that the contract doesn't promise does belong here: make the component `modify`, or write it as a requirement on a component this plan builds. If you can't tell whether the contract promises it, look or ask; don't write it down just in case.

### Two kinds of statement

Every statement is one of two kinds. Decide which before writing it, because they are held to opposite standards.

- **A contract** is something a caller or another system codes against: a status code, a wire form, a header name, a schedule someone relies on. It is exact, because anyone depending on it needs the exact value, and changing it breaks them.
- **A problem statement** names a harm to prevent or an outcome to reach, and who it happens to. It leaves out how: no limits, timings, mechanisms or lists of ways it could go wrong. Those are choices, and a statement that fixes them gets defended as the goal. Later work then guards the wording instead of the harm, and adds mechanism that prevents nothing.

A protective requirement (security, isolation, limits, abuse) is almost always a problem statement. Say who the threat is and what they must not be able to do, and say who is trusted, so nobody builds a defence against them. The numbers that make it testable go in the cases, as examples of the statement holding: a case can use a 1 MiB limit without the statement promising one.

| Statement | Verdict |
| --- | --- |
| A caller without a valid token can't make the service use meaningful memory or time | Good: a problem statement |
| An unknown invoice answers 404 on REST and `not_found` on Connect | Good: a contract |
| A request without a valid token is refused before any of its body is read, within a second, after at most 1 MiB | A mechanism. What harm does reading the body cause, and to whom? |
| Every table is checked for forced row security, a restrictive policy, and the tenant in each key | A list of mechanisms. State what a misconfigured table must not be able to do |
| The service is secure against malicious input | Not observable: no threat, no harm |

To test a statement, ask what would be lost if a different mechanism met it. If nothing would be, it's fine. If the other mechanism would fail the statement and still prevent the harm, the statement is a mechanism: rewrite it as the harm.

When a later stage finds that meeting a statement's wording costs more than the harm warrants, that is a finding against the statement, not a reason to build more.

## Requirement files

Each requirement is one [Gherkin](https://cucumber.io/docs/gherkin/reference/) file in a `requirements/` folder beside the spec, found from its key: `remind.at-most-weekly` is `spec/requirements/remind/at-most-weekly.feature`. The key is the Feature's title, the statement is its description, and the test cases follow. While a new plan is being reviewed, each is `spec/requirements/remind/at-most-weekly.draft.feature` and holds only the title and statement, so the person can read the wording before approving it; the cases are added on approval. A revision outside version control drafts a new or changed requirement beside its file under the same name, with its cases. Later stages and the statement scripts ignore a draft until it's renamed. A finished file:

```gherkin
Feature: remind.at-most-weekly

A client gets at most one reminder per invoice per week.

Example:
Given a client with two overdue invoices
When the round runs
Then the client gets one reminder for each

Rule:
Background:
Given an invoice reminded on Monday

Example:
When the round runs again on Thursday
Then no reminder goes out

Example:
Given the invoice is still overdue
When the round runs the following Monday
Then one reminder goes out
```

Any Gherkin syntax is allowed. A Background directly under `Feature:` applies to every case in the file. To give only some cases a Background, put them under a `Rule:` with its own. Keep lines within 70 columns.

The statement comes before the first case. None of its lines can start with a step keyword (`Given`, `When`, `Then`, `And`, `But` or `*`) or with a Gherkin keyword and a colon, because the statement scripts stop at the first keyword and report a step as an error.

Good cases:

- **Are concrete:** they use specific inputs and outcomes.
- **Are solution-neutral:** like statements, they name no components, operations or tables.
- **Catch mistakes:** choose the cases a wrong or too-narrow implementation would fail, rather than restating the rule.
- **Are as few as will pin the rule down:** `stakes` can call for more, and `budget` limits how many.
- **Use a table for sets of inputs and outputs:** when cases differ only in their values, write one `Scenario Outline` with an `Examples` table rather than many near-identical cases.
- **Keep Backgrounds short:** [rethink one that runs past 4 lines](https://cucumber.io/docs/gherkin/reference/).

Cases can be drafted with an agent's help. A person reviews those of a requirement rated `high` (see [Attention](presentation-format.md#attention)) before approving them. Those of a requirement that the security specialist decided or agreed with are checked by a test specialist instead, before anything is built on them (step 11 of the skill's flow). All others stay unreviewed drafts until something fails one. The implementing agent never sees or shows the case: it goes back to the planner, and the person decides, or the specialists do for a requirement that the security specialist decided or agreed with, where the reviewer's profile leaves its cases to them, whether the case, the statement or the code is wrong. A case that's wrong in the lenient direction passes silently, so rate `high` any requirement where that would be serious, such as isolation or access control.

### Integrations

An integration is a cross-component test: a sequence of behaviour that depends on several requirements working together. If it's one behaviour split across components, it's a requirement with shared owners instead.

Each one is a file like any other requirement, in the reserved `spec/requirements/integrations/` group, so no activity can use that name. It's listed in `requirements` on each component involved. If someone outside this plan takes part, such as a future script, the statement names them. `integrations.weekly-round` is `spec/requirements/integrations/weekly-round.feature`:

```gherkin
Feature: integrations.weekly-round

An overdue invoice leads to one reminder, which then shows in what
went out that week.

Example:
Given an invoice eight days overdue with no reminders
When the round runs
And the bookkeeper checks that week's reminders
Then exactly one reminder appears for it
```

These tests can only run once all their components exist, so they run last.

### Keeping cases out of later work

A later chat that loads the cases could overfit to them without meaning to. The files copied from `assets/solution-folder/` into the solution folder make that less likely, but they won't stop an agent trying to get around them:

| File | What it does |
| --- | --- |
| `scripts/list-requirement-statements.ps1` and `.sh` | Print every statement at once, without the cases or any draft, so later stages have no need to open the files. One is for Windows, the other for macOS and Linux, and neither needs anything installed, except git when the folder is in a git repository. Each can print one component's statements only (`-Component`, `--component`), and print YAML keyed by group and then name (`-Yaml`, `--yaml`). In a git folder, changes to the plan's files that aren't committed may not be approved yet, so they print the plan as last committed and say so on stderr. When git can't read the repository they print nothing |
| `scripts/slice-component.ps1` and `.sh` | Write one component's slice of the plan into its package, so the package never needs this folder. In a git folder where the plan's files have uncommitted changes, the slice holds the plan as last committed, and stderr says so. If git can't read the repository, they write no slice. While they run, the committed files are in `.committed.<number>` in this folder, which git ignores; a run that was killed leaves it, and a later run removes it once it's ten minutes old. See [Slices](#slices) |
| `AGENTS.md` | Says the folder belongs to the planner except `findings/`, how to raise a finding and where to get the skill, and asks agents to leave `spec/requirements/` alone unless they're planning the solution or editing cases at the user's request |
| `.ignore` | Keeps cases, the tests that run them and the review page that shows them out of searches by tools that honour it, such as ripgrep. It doesn't stop direct reads |
| `.gitignore` | Keeps `findings/`, the generated `review/index.html` and the review server's working files (questions, read marks, server and revision files), the weaknesses still open (`review/open-weaknesses.yaml`), what a session leaves for the next about a half-finished step (`review/half-finished-*.md`), a review's own findings and the words waiting to be read before they are committed (`review/shown-words.yaml`) out of version control. It's there from the first draft on, the other files from approval. The reviewer's answers are a record and are committed. Findings are working files, and the spec diff shows what changed |
| `spec/requirements/AGENTS.md` | Tells an agent that has opened a case to stop and tell the user, unless it's planning the solution, editing cases at the user's request, or one the planner started: the test specialist that checks them, the agent that says why they stay weak, or the one that reviews a change |

Later stages should start in a new session and repeat the request in their own instructions, because not every agent or subagent loads `AGENTS.md`.

### Slices

A component that lives in its own package gets a slice of the plan there, so work on the package reads the slice and never this folder. The slice script writes it to `<package>/spec/plan/<solution>/`, laid out as a cut-down solution folder:

| Path | Holds |
| --- | --- |
| `spec/solution-spec.yaml` | This spec with only the component's entry under `components` and only the connections from or to it. Of the rest of the top level, only `format` and `solution` stay. The connections still name the components at their other end |
| `spec/requirements.yaml` | The statements of the requirements the component lists, as the statement script prints them in YAML mode: keyed by group, then name. Never a case |
| `spec/model-providers/` | For a service, any model provider specs from this folder's `spec/model-providers/` |
| `README.md` | What the slice is, and that a problem with it is a finding in the package |
| `plan-context.yaml` | Every other top-level section, as written: `problem`, `budget`, `stakes`, `constraints` and `no-gos`. Comments that may be about the whole plan go here too. They're about the whole solution, so they're there for speccing and review on this machine and never committed |
| `.gitignore` | Keeps `plan-context.yaml` out of the package's repository, which may be public |

It also points the solution's line in the package's `spec-locations.yaml` at the slice (`<solution>: spec/plan/<solution>`), so a reference such as `<solution>:requirements.<group>.<name>` resolves to the slice. A slice is a copy: nobody edits it, and the script writes it again when the plan changes. It reads only approved files, and reads the spec by indentation, so `components` and `connections` must stay in block style.

## Constraints

A constraint is a part of the request that dictates how the solution must be done, such as "use our existing billing system". A requirement says what must be true; a constraint says how.

## Sections keyed by name

| Section | Field | Required | Holds |
| --- | --- | --- | --- |
| `connections` | `from`, `to` | Yes | [References](#references) to components, as `components.<key>`. `from` depends on `to` |
| | `uses` | Yes | Capabilities used. These aren't final operation names, which come from the component's own spec |
| | `contract-owner` | Yes | Whichever of `from` or `to` defines the contract, written the same way |
| `constraints` | `statement` | Yes | The constraint. See also [Constraints](#constraints) |
| `no-gos` | `statement` | Yes | What's out |

## `components`

Which fields a component needs depends on its action. "Yes" means required, and "-" means it doesn't apply.

| Field | Holds | `build` | `reuse` | `modify` | `external` |
| --- | --- | --- | --- | --- | --- |
| `kind` | What type of component it is. See also [Component kinds](#component-kinds) | Yes | Yes | Yes | Yes |
| `platform` | For a `ui` only: `mobile` for an app people install, left out for a web page (or `web`) | Optional | Optional | Optional | Optional |
| `runs-on` | For a `workflow` only: where it runs, in a few words, such as `the bookkeeper's computer` or `a cloud job runner` | Yes | Optional | Yes | Optional |
| `action` | What this plan does with it. See also [Component actions](#component-actions) | Yes | Yes | Yes | Yes |
| `purpose` | One sentence with no "and" | Yes | Yes | Yes | Yes |
| `owns` | Data and rules it owns | Yes | Yes | Yes | - |
| `does-not` | What it deliberately doesn't do | Yes | Yes | Yes | - |
| `requirements` | [References](#references) to the [requirements and integrations](#requirement-files) it's responsible for, as `requirements.<key>`. A shared requirement is listed on each component involved. What an `external` component provides goes in `relied-on-for` instead | Yes | Optional | Yes | - |
| `why-separate` | Which split reason applies, and how. Not needed if it's the only component being built | Yes | - | - | - |
| `location` | Where it's found: repo, package or URL | - | Yes | Yes | Yes |
| `changes` | What's different | - | - | Yes | - |
| `affects` | Who already depends on it, whether or not they're in this plan | - | - | Yes | - |
| `breaking` | Whether the change breaks them | - | - | Yes | - |
| `purpose-change` | What the purpose was, if the change alters it | - | - | Optional | - |
| `relied-on-for` | What this plan needs from it | - | - | - | Yes |
| `replace-with` | How you'd replace it, and what would have to change | - | - | - | Yes |

A later stage specifies a `build` component in full and a `modify` component's change only. It writes nothing for `reuse` or `external`.

## Component kinds

A closed list. If a component doesn't fit, the planner stops and says so; a new kind is a change to this format.

| Kind | Test |
| --- | --- |
| `service` | Runs on its own and other things call it over a contract |
| `skill` | Instructions an agent follows, using judgement |
| `library` | Code that runs inside its caller |
| `script` | Someone, or another program, runs it once, sees how it ended, and it exits |
| `ui` | People use it directly |
| `workflow` | A job that starts by itself, does its work and ends, with nobody there to see it fail |

A `ui` that people install on a phone or tablet has `platform: mobile`. A web page that also works on a phone doesn't. If people get both, they're two components. People update an app when they like, and until then the old version goes on calling its services as it was built to. So a plan with a mobile app needs a requirement saying how long an installed version keeps working, listed on the app and on every service of ours it calls. If the request doesn't say, ask or propose one.

What makes a job a `workflow` is that nobody is there, not how it's written or what starts it. So a script on a schedule is a workflow, and so is one that an arriving file or message starts. One that a person runs, or that another program runs and waits for, is a `script`. A scheduled script the plan uses unchanged can stay the `script` it was planned as until a plan changes it.

A workflow has two things nobody sees go wrong: a run that never started, and one that stopped halfway. So at least one requirement on it says what each should lead to. `runs-on` says where it runs, and not which program or service starts it. If someone else runs that place, it's an `external` component too.

Not components of their own:

- **A database the owning service runs itself:** it's part of that service. A database hosted by someone else is a `service` with `action: external`.
- **Standing agents:** these are a `skill` plus the `workflow` that starts it.

## Component actions

| Action | Meaning |
| --- | --- |
| `build` | We make it new |
| `reuse` | We control it and use it unchanged |
| `modify` | We control it and change it |
| `external` | Someone else controls it, and we use it |

A component either already exists or gets built under this plan. Something that might come later, like a script that may one day call a service, isn't a component. If the plan needs to support it, write what it needs as a requirement on the component it would call. If it's explicitly out of this plan, list it as a no-go too.

List every system someone else runs that this solution relies on once it's running: what keeps its data, signs its users in, runs its code, or sends and charges for it. Each is its own `external` component, with a connection from every component here that talks to it: the one that relies on it, and a reused one that sets it up. That holds even when a component this plan reuses sets the system up, or wraps it: the plan's data still lives there, and the person approving the plan has to see that. So a reused setup script that makes a hosted database is one component, the hosted database is another, and the service whose data it holds connects to it. Naming the system in the script's `owns` doesn't list it. Ordinary dependencies, like an HTTP client, belong in the component's own spec.

Adding to something versus changing it isn't a separate action: `breaking` captures that. A plugin or wrapper around someone else's tool is a new component with `action: build`, connected to the `external` one. A fork is `modify`, because you now control your copy.

A change under `modify` must fit the component's stated purpose, or `purpose-change` records that the purpose is changing.

## Checks

An approved spec passes all of these:

- **Schema:** the file matches [the schema](solution-spec.schema.json), which covers fields and values but not the checks below that span keys or files.
- **Format link:** `format` points at a fixed version of this reference, such as a tag, never a moving branch.
- **No open findings:** no file in the solution folder's `findings/` touches a component that work is about to start on, or one it relies on (see "What a finding holds back" in the skill). An empty or absent folder holds nothing back.
- **References:** every [reference](#references) resolves, and to the right kind of thing: an entry in `requirements` to a requirement file, and `from`, `to` and `contract-owner` to a component.
- **Requirement files:** every reference in a `requirements` list has a file at its path, every file in a group folder has a key (in a revision, a `.draft.feature` for a new requirement has one in the draft spec), and each file is valid Gherkin with its key as the Feature title, a statement and at least one case. Before a new plan is approved (there is no `solution-spec.yaml` yet), the files are `.draft.feature` with no case.
- **Fields:** each entry has the fields its section and action require, and no others.
- **Statement kind:** each statement is a contract or a problem statement. A protective one names the threat and the harm, and states no limit, timing or mechanism that a caller doesn't code against.
- **Not restated:** nothing in the plan repeats what a component it uses already guarantees (see [What a component already guarantees](#what-a-component-already-guarantees)). The exception is wording a specialist kept after being shown the contract, which its provenance entry says.
- **Grouping:** no two requirements on the same component would be reviewed together. If they would, merge them.
- **Ownership:** every requirement file is listed on at least one component, and every `build` or `modify` component lists at least one requirement.
- **Shared requirements:** if a requirement is on more than one component, each one's part shows in its `owns`.
- **Used:** every `reuse` or `external` component is the `to` of at least one connection. A `reuse` component that people start themselves, such as the skill that runs the others in a plan of what already exists, needs none.
- **Outside systems:** every system someone else runs that the solution relies on once it's running is an `external` component. `node scripts/outside-systems.mjs <solution folder>` makes the plan say who runs each service's hosting, data and sign-in, and finds systems it names and doesn't list; an independent agent checks the answers (see step 8 of the skill's flow).
- **Dependencies:** connections have no cycles, which is also where build order comes from.
- **Contracts:** `contract-owner` is the connection's `from` or `to`, and is always the `external` side if there is one.
- **Workflows:** every job that starts by itself with nobody there is a `workflow`, except a scheduled script the plan uses unchanged (see [Component kinds](#component-kinds)). Each one the plan builds or changes says where it runs, and has a requirement saying what a missed run and a half-done run lead to.
- **Security cases:** before later stages start (step 11 of the skill's flow), `node scripts/unchecked-cases.mjs <solution folder>` prints `NONE LEFT`.
- **Integrations:** each one is listed on at least two components, or on one if its statement names an outside caller.
