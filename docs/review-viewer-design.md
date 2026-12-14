# Review viewer: design (draft for discussion)

Status: steps 1 to 3 done (2026-12-03); a first cut of steps 4 and 5 done (2026-12-04, see [As built, steps 4 and 5](#6-as-built-first-cut-of-steps-4-and-5)): the seam is in place and the shared half is the public [review-viewer](https://github.com/clarabstract/review-viewer) package (now v0.1.1), which the planner depends on, and the package has a first set of tests of its own (step 3). Where the build differs from this design, see [As built](#5-as-built-steps-1-to-3). Earlier status: draft, not agreed. Updated 2026-12-04 for the agreed attention-rater design (factors, popup, corrections; no worth-it/waste taps). Written against solution-planner as it is on Clara's PC on 2026-12-04 (including the 3 unpushed commits) and spec-component draft PR #1.

## The short version

Pull the planner's review page out into its own package, `review-viewer`. The package owns the server, the reviewer's state (answers, questions, verdicts, calibration), the page shell and its client scripts, diagrams, and the "what changed" machinery. Each skill plugs in with one **adapter** module that says which files make up the thing under review, how to read them, and what to show.

It happens in two halves, and the first half changes nothing a reviewer can see:

1. **Seam, then move** (as-is): cut the seam inside the planner, then move the generic half into the package. The planner still renders its own HTML. All existing tests pass at every step.
2. **Generic document**: add a renderer-neutral `ReviewDoc` so spec-component and spec-reviewer feed data, not HTML. The planner can stay on its own renderer until the React sketch, which comes after and separately.

The first thing to do is step 1 below: add the adapter seam inside the planner repo, with no files moved.

## 1. What each skill hands the viewer

### The adapter (every skill)

One ES module per feeding skill, e.g. `solution-planner/scripts/review-adapter.mjs`:

```js
export default {
  name: 'solution-planner',            // shown in the page title and in calibration lines
  reviewDir: 'review',                 // where answers/questions/server files go, relative to the folder; configurable
  files(dir),                          // → { watch: [globs], snapshot: [relative paths] }
                                       //   watch: a change offers a reload. snapshot: what `revising` copies.
  load(reader),                        // → { model, problems }  the skill's own model; reader is the viewer's
                                       //   fs/snapshot/git reader, so revisions and diffs work unchanged
  targets(model),                      // → [Target]  everything a reviewer can address (see below)
  render(model, opts),                 // step 1: → HTML string. Step 2: → ReviewDoc (optional once ReviewDoc exists)
  compare(oldModel, newModel, ctx),    // optional → Comparison; omitted = the generic differ (step 2)
  answerer: {                          // what a woken answerer is told and may read
    readFirst(dir),                    //   the "read these first" line, today hard-coded to spec + presentation
    readable(dir),                     //   paths it may Read/Glob/Grep. Never wider than the folder.
  },
};
```

The viewer never reads a skill's files except through `load(reader)` and `files(dir)`. That keeps holdout rules where they belong: the planner's adapter can show cases; spec-component's can't, because a package folder has none and its adapter never looks outside the package.

### Target (what a reviewer can act on)

This is today's `review-targets.mjs` shape, made explicit, plus what the item accepts. Today `review-files.mjs` hard-codes the accepted fields from planner types ("a requirement takes `cases`"); in the package, the target says so instead.

```js
{
  address: { note: 'no-monorepo' } | { on: 'solution-spec.components.billing' } | { at: 'story.shape.map-1' },
  name: 'billing-service',             // short label for lists and the progress pill
  dom: 'component-billing',            // element id on the page
  accepts: ['verdict', 'comment'],     // any of: verdict, answer, cases, missing, comment, factors
  toDecide: true,                      // counts in the pill's "to decide" until settled
  attention: Attention | null,         // null when no rating exists for this item
}

Attention = {
  level: 'review' | 'maybe' | 'skip',  // drawn exactly as today's high / normal / low
  route: 'reviewer' | 'specialist:security',
  factors: {
    decided:     { value: 'yes' | 'partly' | 'no', why, origin: 'told' | 'built-on' | 'own' | 'from-solution', quote },
    uncertainty: { value: 'high' | 'medium' | 'low', why },   // shown, never editable
    impact:      { value: 'high' | 'medium' | 'low', why },
    leverage:    { value: 'high' | 'medium' | 'low', why },   // "reviewer leverage" on the page, in full
  },
}
```

The ratings come from the attention-rater skill (see `attention-rater/docs/design.md`), not from the viewer. The adapter reads them, together with the skill's provenance record, and puts them on the targets. The level for a corrected factor comes from the rater's rule, which the viewer doesn't own (open question 9).

### ReviewDoc (step 2; what spec-component and spec-reviewer return)

A neutral document the package renders, so new feeders never write HTML or CSS:

```js
{
  title, summary,                      // summary is optional
  sections: [{ key, title, text, blocks: [Block] }],
  reference: [ItemRef],                // optional "everything, in full" list at the end; the planner's reference
}
// Block is one of:
{ block: 'items',    items: [Item] }          // cards: components, operations, exports, CLI args…
{ block: 'diagram',  diagram: Diagram }       // map | states | flow
{ block: 'findings', findings: [Finding] }
{ block: 'prose',    text }                   // same prose rules as presentation: `code` and {references}
{ block: 'code',     language, text, lines }  // e.g. a schema excerpt, with per-line targets

Item     = { id, kind, title, body, fields: [{ label, value }], lines: [{ text, attention }],
             links: [{ label, href }], attention, target }   // target: an address from targets()
Finding  = { id, severity, kind: 'code' | 'spec' | 'plan', text, cite: 'path:line', breaks: ref, target }
Diagram  = { kind: 'map' | 'states', layers, conns, groups, subtitles, caption }   // map-layout's input, as today
         | { kind: 'flow', steps, caption }
```

Text in `body`, `text` and `caption` is the same restricted prose the presentation allows today (backticks and braced references). The package escapes it; adapters never hand it HTML. That keeps the one escaping path the planner has now.

### Reviewer state (owned by the package, same files as today)

- `answers.yaml` and `questions.yaml` in the adapter's `reviewDir`, exactly as [review-answers-format.md](../references/review-answers-format.md) describes. Fields stay as they are.
- **Any "reviewed" mark records what was reviewed.** A `cases: reviewed` tick already stores a server-written `reviewed-hash` of the requirement's text and cases, and the page sends the plan version it was looking at; a stale tick is refused, and a changed hash counts as unreviewed. The package keeps this rule for every kind of "reviewed" mark it gains later.
- **Level pill and factor popup.** Every rated item shows a pill with its level. Clicking it opens a popup with the four factors, each with its value and the rater's one-line reason, plus origin and quote for "already decided". No agent round trip is needed to open it.
- **Factor corrections.** Clicking a factor changes it (high / medium / low; yes / partly / no for already decided). The change is saved as a new answer field, `factors`, holding only the changed values, e.g. `factors: { impact: medium }`, and the item re-rates on the page at once. Agent uncertainty can't be changed. There are **no** verdict taps and no "skipped" signals: silence means the rating was right.
- **"Already decided" corrected to yes** when the rater found no decision. The server wakes the feeding skill's answerer through the existing wake queue, with the item and "find where the person decided this". The answerer searches its own transcript (the planner's `--fork` answerer already reads it). It replies with the quote as a **proposal**, using the existing proposal mechanism; the reviewer's click on "use" makes the adapter write a `told` entry in the skill's provenance record. If it finds nothing, its reply asks the reviewer where they said it, and the reviewer can just decide it there, which is recorded as `told` with their typed words as the quote. This keeps the answerer read-only, as it is today (open question 10).
- **"Already decided" corrected to no.** Saved like any other correction; the popup already showed the origin and quote the rater relied on.
- **Calibration log.** The package ships `review-viewer calibrate <folder> --log <file>`, which turns applied `factors` corrections into lines in `<reviewers-root>/<reviewer>/calibration.jsonl`. The skill runs it while applying answers, before it removes the entries. It logs the net change per factor, so clicking a factor back and forth before applying logs nothing. Item references only, never case text. The line format is the attention-rater's:

```json
{"date":"2026-12-05","scope":"room-booking","skill":"solution-planner","item":"requirements.bookings.recurring-clash","kind":"correction","factor":"impact","from":"high","to":"medium","why":"recurring bookings are rare at this stakes level","level":{"from":"review","to":"maybe"}}
```

  Misses are unchanged. Whichever thread traces a miss writes it, through the same command, so every line has one format.

### Configuration

Nothing defaults to a path on anyone's PC. Each setting is a flag with an environment variable fallback; the orchestrator's setting names are used where they overlap.

| Setting | Flag / env | Default |
| --- | --- | --- |
| Reviewers root | `--reviewers-root` / `REVIEWERS_ROOT` | none: the pill and popup still show when ratings exist; corrections still save to answers; `calibrate` refuses |
| Reviewer | `--reviewer` / `REVIEWER` | none (same effect) |
| Review folder | adapter `reviewDir`, `--review-dir` | `review` inside the folder under review |
| Port, allowed hosts, token, wake command | as today | as today |

### Per skill

| | solution-planner | spec-component | spec-reviewer |
| --- | --- | --- | --- |
| Folder | solution folder | package folder | package folder |
| Renders | own HTML (step 1), unchanged page | ReviewDoc | ReviewDoc |
| Walkthrough | yes, from `presentation.yaml` (illustrative only; the spec YAML is the authority) | **no** | no |
| Items | components, requirements, connections, constraints, no-gos, notes | per kind: service operations and entities; library exports; script arguments, exit codes; skill arguments, outputs, promises | none of its own; findings point at contract items |
| Diagrams | hand-written `map`/`flow`/`kind: states` | services: one `kind: states` map per entity lifecycle, generated | none |
| Cases | high requirements' cases | never | never |
| Verdicts | notes: accept/overrule; requirements: cases reviewed | contract items: comment | each finding: accept (send it back) / overrule (not a problem) |
| Attention | attention-rater ratings + factor corrections | attention-rater ratings + factor corrections (`from-solution` origins) | none in v0 |
| Diffs | own `compareModels` (rich: cases, notes, story) | draft vs approved, git; generic differ plus a "breaking" tag from its kind reference | none in v0 |
| Findings file | n/a | n/a | **needs one** (open question 3) |

**Generated state diagrams.** spec-component's adapter turns `lifecycles.<name>` in `entities/<entity>.yaml` into the same `kind: states` map the planner draws by hand, using `map-layout.mjs` unchanged:

- Boxes are the `states`, as plain names. Rows by longest path from `starts`, so arrows run down; every `final` state goes in the bottom row.
- One arrow per `from` → `to` of each transition, labelled with the transition's key. A transition whose `from` is a list gives one arrow per source. Two transitions that are each other's reverse become one arrow with `both: true`. A transition with `after` gets "(on its own)" after its label.
- The caption is generated from the lifecycle (who can cause each change comes from the operation that performs it, via `@effect`).
- The booking example comes out as held → confirmed → cancelled with arrows held→confirmed (`confirm`), held→cancelled and confirmed→cancelled (`cancel`).

## 2. What moves out, what stays

"Moves" means it goes to the package in step 2 unchanged apart from imports. "Seam" means it moves after a planner-specific call is replaced by an adapter call in step 1.

| Moves to `review-viewer` | How |
| --- | --- |
| `review-server.mjs` | seam: `render`, `targetsOf`, `buildComparison`, `listSources` become adapter calls. The CLI (`serve`, `watch`, `reply`, `outcome`, `revising`, `revised`) stays identical |
| `review-files.mjs` | seam: allowed fields come from `target.accepts`, not planner types |
| `review-revision.mjs` | seam: `planFiles` becomes `adapter.files(dir).snapshot` |
| `diff-sources.mjs` | seam: git and draft plumbing moves; "which files make a state" comes from the adapter |
| `wake-claude-code.mjs`, `warm-claude-code.mjs` | seam: `readFirst` and the readable paths come from `adapter.answerer` |
| `review-wake.mjs`, `review-watch.mjs`, `build-id.mjs` | moves |
| client: `review-client.js`, `connection-state.js`, `thread-view.js`, `item-actions.js`, `progress-widget.js`, `changes-client.js`, `page-script.js` | moves, after step 1 switches them to neutral `data-` markers |
| `map-layout.mjs`, `renderMap`/`renderFlow`/`layoutFlow` from `diagrams.mjs` | moves; `layoutMap` (reads `model.drawable`) stays as planner glue |
| `markdown.mjs`, `diff-text.mjs`, `util.mjs` | moves; the planner keeps a copy of `shortRef` (planner-only) |
| `style.mjs` | split: page shell, pill, panels, threads, diagrams move; card styles stay |
| The server half of `review-answers-format.md` (server, watching, waking, revisions, refusals) | moves to the package's own reference; the planner's file keeps the planner's fields and links to it |

| Stays in solution-planner |
| --- |
| `load.mjs`, `resolve.mjs`, `cards.mjs`, `page.mjs`, `links.mjs`, `review-targets.mjs` (now the adapter's `targets`) |
| `diff-model.mjs`, `diff-explain.mjs`, `diff-page.mjs` (the planner's `compare`) |
| `render-review.mjs` (static export; calls the adapter, so `--diff` keeps working) |
| Schemas, presentation format, solution-spec format, slice and statement scripts |
| A thin `scripts/review-server.mjs` that starts the package's server with the planner adapter, so every command in SKILL.md and the format reference still works |

**Tests.** Today's 31 test files split roughly: pure viewer tests (`connection-state`, `thread-view`, `stable-token`, `review-wake`, `warm`, `layering`, `send-shortcut`) move with the code. Tests that start the server on the planner fixture (`review-server`, `item-actions`, `progress-widget`, `proposals`, `review-revision`, `review-outcome`, `diff-server`, `menu`) **stay in the planner** as integration tests of planner + package, because they need a real adapter. The package gets its own copies later, against a stub adapter (step 3). Everything else is planner-only and stays.

## 3. Extraction steps

Each step ends with the full planner suite passing (`npm test` in `scripts/`) and is its own commit. No behaviour change until step 4.

1. **Seam in place.** Add `review-adapter.mjs` to the planner, wrapping `load`/`resolve`/`render`/`targetsOf`/`compareModels`/`planFiles`/`readFirst`. Change `review-server`, `review-files`, `review-revision`, `diff-sources` and the wake scripts to call only the adapter. Add `accepts` to targets. Switch the client scripts from planner classes to neutral `data-` markers (open question 4) and have the planner's renderer emit them. No files move; the page looks the same.
2. **Move.** Create the `review-viewer` repo; move the files in the first table; the planner depends on it in `scripts/package.json` at a tag (open question 1). Keep the thin `review-server.mjs` shim. Tests pass, page looks identical (compare `render-review.mjs` output for the fixture byte for byte before and after).
3. **Package tests.** A stub adapter with a tiny fixture; port the server tests that don't need planner content. Now the package can change without the planner suite as its only safety net.
4. **ReviewDoc and its renderer.** Generic items, findings, diagrams, generic differ. Design it against real spec-component output: run spec-component on one real package first (it exists in draft PR #1 but hasn't been tested), so ReviewDoc fits actual contract files, not the example alone.
5. **spec-component adapter:** contract items per kind, generated state diagrams. This is the reason for the move, so it comes before attention.
6. **Attention.** Three levels (Review / Maybe / Skip on today's rendering, Skip the default), the level pill and factor popup, the `factors` answer field, the "already decided" wake and `told` proposal, reviewer settings, `calibrate` writing correction lines, the `route` badge. It needs the attention-rater skill to exist, since without ratings there's nothing to show.
7. **spec-reviewer adapter** (findings), once open question 3 is settled. Done 2026-12-04: spec-component's page shows `review/findings.yaml` (see section 9).
8. **Later, separately:** the React sketch. Not mixed with any step above.

## 4. Open questions

1. **How skills get the package.** A git dependency at a tag (`"review-viewer": "github:clarabstract/review-viewer#v0.1.0"`) works with the `npm install` the planner already asks for. Publishing to npm is friendlier to other people. Either way the package must be **public**, or the public planner stops installing. **Settled (Clara, 2026-12-09):** git tag now, npm when someone else uses it; both repos are public. The zip doesn't bundle the package: `npm install` in `scripts/` fetches it from GitHub. But `dist/solution-planner.zip` dates from 2026-11-09 and holds no `scripts/` at all, so it can't run the review server either way; it needs rebuilding, without `node_modules`.
2. **Name.** `review-viewer` is a placeholder. It also serves (answers questions, wakes agents), so `review-server` or `review-page` might be truer. **Settled (Clara, 2026-12-09):** keep `review-viewer`. The name is free on npm (checked 2026-12-09, as were `reviewviewer`, `review_viewer` and `review.viewer`).
3. **Where spec-reviewer's findings live.** Its skill says one line per finding in its reply, and only plan findings go to `findings/`. The viewer needs a file. Proposal: `<package>/review/findings.yaml` for all three kinds, written by spec-reviewer, gitignored like answers. The orchestrator then relays plan findings from there instead of from a reply. **Settled (Clara, 2026-12-09), as built:** spec-reviewer writes `review/findings.yaml`. `spec/` holds only the approved record, so review output stays in `review/`; a plan finding goes to `findings/` only once agreed, since anything there stops spec-component.
4. **DOM contract: decided in step 1, not later.** The client scripts query planner markup directly (`article.req`, `aside.note[data-note]`, `.case-state`, `data-rv-cases`). spec-component is the reason for the move, so the scripts must find items by neutral markers before they move: `data-target` (the address), `data-accepts`, `data-attention`. The planner's renderer emits those alongside its existing classes, so its page looks the same. Planner class names may remain for styling only, never for behaviour.
5. **Where the ratings file lives.** Settled in principle: attention-rater rates contract items too. Still open (also open in its design): the rater's output file, which the adapter reads. It needs every factor's value and reason, so it can't stay as `level` in presentation.yaml. **Settled, as built:** `review/attention.json` in the folder under review (solution or package), in the attention-rater's ratings format; the presentation's `attention` list keeps only single-line flags.
6. **Breaking-change tags.** Is "breaking" worked out by spec-component's adapter from its kind reference (removed operation, narrowed argument…), or by a separate checker the adapter calls? The second is reusable by spec-reviewer's later "breaking-change flags". **Settled (Clara, 2026-12-09):** a separate checker, which spec-component's adapter calls and spec-reviewer reuses for its breaking-change flags. Built: see section 9.
7. **Upward arrows in generated state diagrams.** A lifecycle with a cycle that isn't a simple reverse pair (A→B→C→A) can't be drawn with every arrow pointing down; today's check reports an upward arrow as a probable mistake. For generated maps, allow it silently or keep reporting it?
8. **One server per folder, or one for many.** Today each folder gets its own server and token. Reviewing a solution and its five packages means six tabs. Fine for v0, but the orchestrator may want one server serving several folders later. Not designed here. **Settled (Clara, 2026-12-09): one server, many folders.** Each skill keeps its own review-viewer copy in its own `scripts/node_modules`, as skills do; no global install. `review-server.mjs <folder>` registers the folder and its adapter with a running server, or starts one if none is running. Each folder's `review/server.json` points at the shared port and a path for that folder, so `watch`, `reply`, the token and the wake command stay per folder. A folder that fails to load shows its error in its own section without stopping the others. On registration the server compares the skill's pinned review-viewer major version with its own: a match joins, a mismatch falls back to a server of its own, as today, and says why. solution-planner and spec-component update in lockstep, so the fallback is for external users who update one skill and not the other. Built in review-viewer v0.7 (`review-hub.mjs`; see its docs/server.md): the fallback also covers another `ATTENTION_RATER_DIR` and skill code changed since the shared server loaded it, `--own-server` asks for a server of its own, and when the shared server stops a registered folder takes over on the same port.
9. **Who owns the re-rate rule.** A corrected factor re-rates the item on the page at once, so the rule has to run in the server or the browser. Proposal: attention-rater ships the rule as a small pure function module, and the adapter passes it to the viewer (`adapter.attention.rate(factors)`). The viewer never hard-codes the rule, so changing it is one place. **Settled (Clara, 2026-12-09), as built.**
10. **Who writes the `told` entry.** The rater design says the skill "writes a told entry" after searching its transcript. Here the answerer stays read-only and *proposes* the quote; the reviewer's click makes the adapter write it. That's one extra click, but a woken agent never writes to the plan. Does that conflict with what was agreed? **Settled (Clara, 2026-12-09), as built:** the answerer proposes, the reviewer's click writes.

## 5. As built (steps 1 to 3)

Small choices made while building, where the result differs from the text above:

- **`files` is an object, not `files(dir)`:** `{ watch, state(rel), snapshot(reader), drafts(reader) }`. `watch` is globs; the server watches their base folders. Readers (`readers.mjs`) stand for "the files" everywhere, so a git commit or a revision copy reads like the disk.
- **More markers than the three named in question 4.** Besides `data-target`, `data-accepts` and `data-attention`: `data-target-head` (where the actions go), `data-cases`, `data-case-state` and `data-cases-fold` (requirements' cases), `data-progress-after` (the progress line), and `data-preview` and `data-copy` (popups and copies that get no controls). The package README lists them. Page tests match the planner's own markup with the markers stripped; `dom-markers.test.mjs` checks the markers.
- **`page-script.js` and `changes-client.js` stay in the planner.** They belong to the planner's renderer and its "what changed" view, not to the viewer; the adapter hands them over (`codeFiles`, `clientFiles`) so they still count toward the build id.
- **`style.mjs` isn't split yet.** Nothing outside the planner renders a page until step 4, so the split waits for the ReviewDoc renderer, which will show what the shell needs.
- **`diagrams.mjs` moved, less `layoutMap`;** `diff-text.mjs` and `map-layout.mjs` moved whole. `util.mjs` moved without the prose helpers (`plain`, `noteRefKey`, `PROSE_TOKENS`) and `shortRef`, which stay in the planner's `util.mjs`, which re-exports the rest.
- **Tests:** the planner's stay, importing from the package; even the "pure viewer" ones start the server on the planner fixture. Step 3 gave the package its own tests against a stub adapter (a folder of notes), and `send-shortcut` moved there. Porting the rest is still to do.
- **Two planner shims:** `scripts/review-server.mjs` (the package's `runCli` with the planner adapter, plus `stamp-ticks`) and `scripts/wake-claude-code.mjs` (the package's wake, with the planner adapter when the server names none). The server names its adapter to every wake in `REVIEW_ADAPTER`.
- **The review folder stays `review`;** no `reviewDir` setting yet.
- **Planner wording is still in the package** where the page shows it: "Ask the planner", "The plan has changed.", the revision banner, the answers file header, and the reference-shortening in two client scripts. Moving it into the adapter is part of step 4.
- **Server reference:** the server half of `review-answers-format.md` is now the package's `docs/server.md`; the planner's file keeps the commands and what the planner needs, and links to it.

## 6. As built: first cut of steps 4 and 5

Asked for as "step 3" on 2026-12-04; it is steps 4 and 5 above, cut to what spec-component's page needs. Built and tested against `scratch/spec-component-trial` and `scratch/spec-component-fix-verify/rerun/graphql-command-runner` only, and kept lean (credits were low), so no browser check of the served page was run. Choices made:

- **ReviewDoc lives in the package** as `src/review-doc.mjs` (review-viewer v0.2.0): `renderDoc`, `docTargets`, `drawDiagram` and `docAdapter({ ...base, doc(model) })`, which fills `render`, `title`, `targets` and `richText`. Plain server-rendered HTML like the planner's page, not React: the React sketch stays step 8.
- **Subset of the designed ReviewDoc.** Blocks: `items` (with an optional fold after the first n), `diagram` (`states` or `map`), `prose`, `code`. No `findings` block and no `reference` list yet. Items gained `code` (title in code), `tags`, `where` (file:line), `codeText`/`codeOpen` (a folded declaration) and `refs` (extra names that `{…}` links to).
- **Provisional choices are notes.** Verdict buttons only attach to `note:` targets, so an item whose target is `{ note }` takes Accept / Overrule and a comment; `{ on }` takes a comment. Accept keeps a choice; Overrule sends it back. Choices are the provenance entries with origin `own` or `built-on`, listed first. The note key is the provenance key.
- **Wording comes from the adapter:** `words: { agent, work }`, sent to the page in `REVIEW_SERVER.words`; "planner" and "plan" stay the default. spec-component's are "spec agent" and "contract". The planner tests that read the client source were updated to match.
- **"What changed" for docs (review-viewer v0.3.7):** the generic differ is `doc-diff.mjs`. It loads both sides of a source with the adapter's own `load` and `files`, builds both documents, and matches items by kind and id and sections by key. Changed fields get word diffs; a changed diagram is only named, not drawn twice. `doc-changes-client.js` draws it: the same source control as the planner's, a "What changed" list at the top (removed items are only listed there), a tag on each added or changed item that opens what changed, and "Changed only". It does not do the planner's popovers, ghost lines or ghost maps; those stay planner-only. spec-component's `files.drafts` stays empty, so its sources are git only (last commit, since pull, uncommitted, or a typed range).
- **Shell CSS is a copy, not a split:** `DOC_CSS` copies the planner's variables and map styles it needs; `style.mjs` still isn't split.
- **spec-component's adapter** is in its `scripts/` (`review-adapter.mjs`, `review-model.mjs`, `review-doc.mjs`, `lifecycle-diagram.mjs`, plus `review-server.mjs` and `wake-claude-code.mjs`), depending on review-viewer at `#v0.2.0`. It handles libraries and services; scripts and skills get a load error saying so. Requirement statements come from slices inside the package (`spec-locations.yaml` entries under the folder), never from outside it. `library-api.mjs` gained `parseLibraryApi` (no disk reads, since `load` is synchronous and reads through the viewer's reader) and each export's declaration span.
- **Open question 7 (upward arrows):** generated diagrams draw an upward arrow when a cycle isn't a reverse pair, silently. A state not reachable from `starts` goes in the top row.
- **Caption:** who causes each change is the operations whose `@spec(performs:)` names the transition, with their `@allow` roles, linked to the operation's card; an `after` transition says it happens on its own.
- **Not done:** attention (step 6), spec-reviewer findings (step 7), breaking-change tags (open question 6), SKILL.md wording telling spec-component to start the server at step 6, and a port of the remaining server tests to the package.

## 7. As built: step 6 (attention), first cut

Built 2026-12-04 in review-viewer v0.4.0 (unreviewed, not browser-checked). Not wired into the planner or spec-component yet.

- **Open question 9 settled as proposed, through the adapter:** `adapter.attention = { file?, targetOf?(ref), rater?() }`. `rater()` resolves to `{ rate, log }`, the attention-rater's `rule.mjs` `rate` and its `calibration-log.mjs` module, or null. The viewer has no copy of the rule and imports nothing from a fixed path; `loadRater(dirs)` in `src/attention.mjs` imports both from the first folder that has them (skills pass `[ATTENTION_RATER_DIR, <sibling>/attention-rater]`).
- **The ratings file is the rater's** (`review/attention.json` by default, as in `ratings-format.md`), not presentation.yaml. Target ids come from `targetOf(ref)`, `'on:' + ref` by default.
- **Pill and popup are a client script of their own** (`attention.js`), found by `data-target`/`data-target-head` only. The data goes in the server's state (`attention.items`), not embedded JSON, so a correction or a new ratings file shows without a reload. Review / Maybe / Skip set `data-attention` to high / normal / low.
- **Corrections:** `POST /api/factors { target, factor, value }`, saved as the net `factors` answer, re-rated at once with `specialist` and `specialistCantDecide` from the item. A page save of the same target keeps `factors`. Without a rater, the popup is read-only and the server refuses corrections.
- **`calibrate <folder> --reviewers-root --reviewer`** instead of `--log <file>`: the path is the log module's `logPath`, so the layout has one owner. The reviewer falls back to the ratings file's. `level.to` is the level with all of the item's corrections, the same on each of its lines.
- **ReviewDoc** items get their level from the ratings (`docAdapter` reads them with each `load`); `item.level` stays the fallback.
- **Not done:** the "already decided → find the quote" wake and `told` proposal flow, reviewer settings, a page for a skill whose rated items aren't `on:` targets without its own `targetOf`, and the planner and spec-component wiring.

## 8. As built: the rest of step 6, and step 8's first cut

- **"Already decided" and reviewer settings** are in review-viewer v0.5.0, as the package's [docs/server.md](https://github.com/clarabstract/review-viewer/blob/main/docs/server.md) describes. Open question 10 settled as proposed: the woken answerer only proposes the quote (`reply --propose-quote`), and the server writes the `told` entry in `review/provenance.yaml` when the reviewer confirms it or types the decision. The reviewers root and reviewer come from flags, then `REVIEWERS_ROOT` / `REVIEWER`, then the settings file the page writes; `review-server.mjs reviewer` prints what they come to.
- **Planner wiring:** the adapter's `attention.rater()` loads the attention-rater from `ATTENTION_RATER_DIR` or the sibling folder; item levels come only from `review/attention.json` (the presentation's `attention` list holds single-line flags). `test/already-decided.test.mjs` runs the flow through the planner's adapter with a stand-in rater.
- **React (step 8):** review-viewer v0.6.0 draws the ReviewDoc page (spec-component's, not the planner's) with React, server-rendered, with only the contents sidebar live in the browser. The planner's page is still its own server-rendered HTML; it only shares the package's phone menu.
- **Plans written before the ratings file** (framework-runtime is one) still set item levels in their presentation. The renderer reports each such entry and the schema refuses them; they need the rater run and those entries removed. `schema.test.mjs` skips the real-plan check until that plan has a ratings file.
- **Package tests (the rest of step 3):** the server tests that ran only in the planner's suite (security, stable token, answers and events, outcomes, proposals, revisions, waking, the watch command, the warm answerer, connection state, thread markup, page scripts) now also run in review-viewer's own suite against its stub adapter. The planner keeps its copies as integration tests on a real plan.

## 9. As built: step 7, and open questions 6 and 8

- **Step 7 (2026-12-04):** no adapter of spec-reviewer's own. spec-component's page reads `review/findings.yaml` into a Findings section first on the page: each finding with its cited lines, the item it breaks (which gets a tag and a link back) and what the reviewer said about that item. A target can be `finding: <id>`, agreed unless dismissed; each finding takes Dismiss and a comment, and the section takes Approve list. `outcome --finding` answers one (review-viewer v0.3.1, spec-component `4f73a09`).
- **Open question 6 (2026-12-09):** `spec-component/scripts/breaking-changes.mjs` gives a verdict per changed item, `major`, `check` (a person decides) or `minor`, from the kind's "Breaking changes" rules, and the version effect. Services use graphql's own breaking and dangerous changes for the schema, plus entity rules: a new rule, a removed property or state, a property made required or unchangeable is major; additions are minor; changed rules, definitions and descriptions are `check`. Libraries compare each function's parameters (removed, moved or newly required is major, a new optional one minor, a changed type `check`); any other changed declaration or doc comment is `check`. Scripts and skills aren't covered, as the page doesn't cover them. It runs on the command line against a git ref, for spec-component's summary and for spec-reviewer, and through the adapter's `classify` hook (review-viewer v0.7.2), which tags each item in the "what changed" view and gives the version effect at the top.
- **Open question 8 (2026-12-09):** review-viewer v0.7.1, `review-hub.mjs`. See question 8 above and the package's docs/server.md.

## 10. As built: the planner's page is a ReviewDoc

- **2026-12-13, review-viewer v0.12.0:** the planner's page is drawn from a ReviewDoc (`scripts/doc-page.mjs`, with `scripts/diff-doc.mjs` putting the planner's comparison in the viewer's shape), the only page there is. The string-built page (`page.mjs`, `cards.mjs`, `style.mjs`, `page-script.js`) and its "what changed" client (`changes-client.js`) are gone, and so are the viewer's pieces only they used (the plain menu script, `clientFiles`, `GET /api/changes/sources`). Element ids and addresses are the old page's, so answers and links carry over. `--doc-page` is still accepted by the server and the export, and ignored.
