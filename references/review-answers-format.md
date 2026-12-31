# Review answers format

While a person reviews a plan in the review server, what they say is kept in three YAML files in the `review/` folder of the [solution folder](solution-spec-format.md#the-solution-folder): `answers.yaml`, their verdicts and comments, `ticks.yaml`, their "cases reviewed" ticks (see [Ticks](#ticks-ticksyaml)), and `questions.yaml`, what they asked and the planner's replies. The server writes all three; nobody edits them by hand while it runs.

The planner reads `answers.yaml`, applies it to the spec and the [presentation](presentation-format.md), and removes from it the entries it has applied, and deletes `questions.yaml` once nothing in it is still open. `questions.yaml` is a working file, like a finding, and is never checked in. `answers.yaml` is a record and is committed: what stays in it after the planner has applied the rest is the person's verdicts on what is still on the page, and nothing else holds those. `ticks.yaml` is a record too, committed the same way, and the planner never edits or deletes it. The server writes the file and never commits it; the planner does, with `scripts/commit-records.mjs`, which holds back what is about an open finding (see "Review records" in [SKILL.md](../SKILL.md#review-records)). The comment the server writes at the top of the file still says never to check it in. That line is out of date.

Applying `answers.yaml` means writing an [outcome](#outcomes) for everything the person wrote (a comment, an answer, a missing case) and every overruled choice, saying what changed or why nothing did. The planner removes an entry only once the person has seen its outcome, and never one for something still on the page: the page keeps the person's verdicts on a note that stays here, so deleting the whole file shows them as undecided again. Deleting `answers.yaml` never touches the ticks. The file is deleted when nothing in it is left, and the deletion committed.

## The review server

`scripts/review-server.mjs` in the skill serves the review page from the files, rendered fresh on each request with the same renderer as `render-review.mjs`, which stays the static export. It is the review viewer's server (the `review-viewer` package, installed with the skill's other dependencies) with the planner's adapter, `scripts/review-adapter.mjs`. How the server behaves (its output, the token, watching, waking and what it refuses) is described once, in the package's [server reference](https://github.com/clarabstract/review-viewer/blob/v0.26.0/docs/server.md), also at `scripts/node_modules/review-viewer/docs/server.md` once installed. What follows is what the planner needs to run it.

```
node scripts/review-server.mjs <solution folder> [--port n] [--name <name>] [--allow-host <name>.ts.net]... [--wake-command "<command line>"] [--wake-timeout <seconds>] [--session-id <id>] [--session-title <title>]
```

The command serves on the shared review server, which listens on port 8787 unless the `--port` flag, `REVIEW_VIEWER_PORT` or the `port` field of review-viewer's settings.json says another; it never picks a random port, and exits with an error naming the port if something else holds it. The first line on stdout is `SERVING http://127.0.0.1:<port>/<name>/`, where `<name>` is the solution folder's name (`--name` gives another); after it, one [`QUESTION` line](#the-question-line) per question asked. Check results and notices go to stderr. When anything in `spec/` or `review/presentation*.yaml` changes, the page says "The plan has changed." and offers a reload. The page has no token, so the URL stays readable and the server only listens on this machine; never forward its port elsewhere (reach it from other devices with `tailscale serve` and `--allow-host`). After a change to the skill's scripts or its review-viewer, `node scripts/review-server.mjs restart` puts the running server on the new code; don't stop and start it by hand.

**From an agent session,** start it as a background process and read the `SERVING` line for the URL to give the person. Then run [`watch`](#watching) as a second background process and wait for its `QUESTION ` lines. Each one is a question to answer with [the reply command](#replying). Run [`wait`](#when-the-review-is-complete) as a background process too. Stop the server when the review is over.

### Revisions in progress

```
node scripts/review-server.mjs revising <solution folder> [--minutes n]
node scripts/review-server.mjs revised <solution folder>
```

The planner runs `revising` before its first edit to a plan under review and `revised` once its edits are done, the checks pass and what changed is rated. The ratings aren't part of the copy, so it runs `revised` right after the rating. Neither needs the server running.

- **`revising`** copies the spec and its draft, the requirement files and the presentation to `review/revising-snapshot/` and writes the mark, `review/revising.json`. While the mark holds, the page, the targets saves are checked against and the `reply` and `outcome` commands all use the copy, and the page says "The planner is revising the plan. You are seeing the version from before the revision." A woken answerer is told to read the copy.
- **`revised`** removes the mark, then the copy, and prints the check results of the files as they are. It exits 1, and the mark stays, when the revised plan can't be read, or when an item or note has no rating made of what it says now: it names those, and nothing can show them with an old level.
- **The mark expires** `--minutes` (30) after it was last set; the page then says the revision didn't finish cleanly until `revised` or a new `revising` runs. Renewing it in time keeps the copy. A `revising` after it ran out makes a new copy, of the files as they are then, so finish the change and run `revised` instead.

Both are working files, never checked in, and not searched. The details are in the server reference.

### Watching

```
node scripts/review-server.mjs watch <solution folder>
```

It prints one `QUESTION` line for every question still open, then one for each new question. It exits 0 when the server stops, and 1 when there's no server to find.

### When the review is complete

```
node scripts/review-server.mjs wait <solution folder>
node scripts/review-server.mjs received <solution folder>
```

With nothing left to decide, the page offers "Tell the planner I'm done". `wait` prints a `COMPLETE` line and exits 0 when the person presses it, at once if they already had, so run it in the background and act when it ends. It works through a server restart and doesn't count as watching. `received` tells the page the planner has it: run it before applying the answers. It prints the same line, and exits 1 when they haven't said they're done or something is left to decide again.

`wait` and `watch` end when the Claude Code session that started them has gone. If nobody is there when the person says they're done, or nobody runs `received` within two minutes, the server sends the session that last ran `wait`, `watch` or `received` a message asking it to run `received`, which starts a stopped session again. That needs Remote Control on for the session. Until `received` has run, the page never says that the planner has the review, and when no message got through it says so, with a link to the session.

### Waking

`--wake-command` (or `REVIEW_WAKE_COMMAND`) is run to get a question answered when nobody is watching. `scripts/wake-claude-code.mjs` is a ready-made wake for Claude Code:

```
node scripts/review-server.mjs <solution folder> --wake-command "node <skill>/scripts/wake-claude-code.mjs"
```

By default it answers from a warm, read-only session that knows only what's on disk, told to read the spec, the presentation and this file first. `--one-shot` uses a new session for each question, and `--fork` forks the planning session: start the server with `--session-id <CLAUDE_CODE_SESSION_ID>` and, if you know it, `--session-title "<title>"`. The answer's first line says which kind of session wrote it, and its last line names the model. The server reference has the rest: the warm session's limits and checks, the fork's fallbacks and the wake's environment.

## `answers.yaml`

```yaml
answers:
  - note: no-monorepo
    verdict: overrule
    comment: Use workspaces; the packages move together.
  - note: tenant-choice-over-mcp
    answer: A tenant parameter on every tool.
  - on: requirements.auth.valid-token
    missing:
      - a token whose audience is another service
  - on: solution-spec.components.graphql-to-rest
    comment: Could this wait for the second service?
  - at: story.the-whole-shape.map-1
    comment: Too many boxes.
```

One entry per target, under `answers`. Each entry names its target with exactly one of `note`, `on` or `at`; see [Addresses](#addresses). Empty fields are left out, and an entry with nothing left in it is removed.

| Target | Field | Holds |
| --- | --- | --- |
| A note, other than `unresolved` | `verdict` | `accept` or `overrule` |
| An `unresolved` note | `answer` | The reviewer's answer to the question, as text. One with `decided-in` is decided somewhere else and takes only a `comment`; an answer given before that stays on file until they take it back |
| A requirement | `missing` | Cases the reviewer thinks are missing, as a list of text. Added on the page only to a `high` requirement; saved ones show on any |
| Anything | `comment` | Free text |
| An item the attention-rater rated | `factors` | Corrections to the rater's factors, such as `factors: { impact: medium }`. Written from the page's factor popup. Logged by [`calibrate`](#calibrating) |
| | `decision` | A decision the reviewer says they already made, recorded from the popup: `{ quote, date, how: found | typed, question? }`. The server has already written it into `review/provenance.yaml` as `told` and corrected `decided` to yes; see [Already decided](#already-decided-find-where-i-said-it). Keep the provenance change. One they typed (`how: typed`) counts as something they wrote: read it, and give the entry an `outcome`, until which it is kept out of git in both files |
| Anything, written by the planner | `outcome` | What was done about the entry. Written like a reply: the Markdown subset described under `reply` below |
| | `resolved` | When the outcome was written, in ISO 8601 UTC |
| A finding, written with its outcome | `status` | What became of the finding: `fixed`, `moot`, `logged` or `not-fixed` (the outcome command's `--status`) |
| An accepted note, written by the server | `verdict-of` | A sum of the note's wording when it was accepted. When the note has been reworded since and is still rated Look, the page asks about it again, and the accept on file no longer counts. Rated Maybe or Skip, it stands. Without this field (accepted before it was kept), it stands too |
| Anything, written by the server | `proposed-by` | The id of the question whose [proposed answer](#proposed-answers) the reviewer recorded here with one click: the fields that proposal set came from it, not from the reviewer's typing. It goes as soon as the reviewer changes the verdict, answer or comment |

A note's other fields are `comment` only; a component, connection, constraint, no-go or part of the walkthrough takes only `comment`.

### Ticks: ticks.yaml

The reviewer's "cases reviewed" ticks are in `review/ticks.yaml`, not in `answers.yaml` (review-viewer v0.21.0 on). Only the review server writes it; the server and its API join each tick into the requirement's answer, so the page and `api/state` show one entry per target as before. A page older than v0.21.0 saved ticks in `answers.yaml`; the server moves them to `ticks.yaml` the first time it reads the folder, and so does `stamp-ticks`.

```yaml
ticks:
  - on: requirements.auth.valid-token
    cases: reviewed
    reviewed-hash: 4gitJDxBLrw3UyVv
```

| Field | Holds |
| --- | --- |
| `on` | The requirement |
| `cases` | `reviewed` once the reviewer has read its cases. The page asks this only of a `high` requirement; one already saved on another is kept and shown. It counts only while `reviewed-hash` matches the requirement as it is now; see [What a tick is for](#what-a-tick-is-for) |
| `reviewed-hash` | Written by the server: a hash of the requirement's title, statement, background and cases as they were when the reviewer ticked `cases`. Never taken from the page |

To read ticks from a script, use `readTicks` or `readReview` (the answers with their ticks joined in) from `review-viewer/review-files.mjs`, never `answers.yaml` alone.

### What a tick is for

A `cases: reviewed` tick is for the requirement as it read when it was made. When the reviewer ticks the box, the page sends the version of the plan it was drawn from (`seen`, never stored); the server refuses the tick if the plan has changed since ("Reload to read the cases as they are now"), and otherwise stores `reviewed-hash`, worked out from the plan it is showing (the [held copy](#revisions-in-progress) during a revision). A save that doesn't tick the box keeps the hash on file, so a comment or a missing case never makes an old tick current; clearing the tick removes it. The requirement's tags and attention level aren't in the hash.

Once the title, statement, background or any case changes, the tick no longer counts. It stays in the file, but the page shows the box unticked with "Changed since you marked the cases checked", the reference entry says "changed since checked" instead of "unchecked", and the to-do list asks to read the cases again. A tick with no `reviewed-hash` (saved before the server recorded one) is treated the same way, with its own wording. To bring such ticks forward, the planner runs `node scripts/review-server.mjs stamp-ticks <solution folder> --as-of <commit>[,<commit>...]` once, with the server stopped: it first moves any ticks still in `answers.yaml` into `ticks.yaml`, then each unhashed tick there gets the hash of its requirement at the first named commit that has it, so a tick on a requirement that changed after that commit still shows as changed. Nothing on file says when an old tick was made, so name the commit the reviewer was looking at (usually the last approved one), never a later one; `--dry-run` lists what it would stamp, and moves nothing. The server's state marks such entries with `casesChanged: changed | unrecorded` (worked out, never stored), and stderr says, for each, that the cases of that requirement are marked reviewed but count as unreviewed. When applying the file, count a `high` requirement as reviewed only if the server doesn't report it so. The page doesn't yet show what changed since the tick; the "what changed" view, compared with the commit the review was made on, does.

**Entries that no longer fit** are kept, never dropped. If a note's key, an item or a section is gone, or a note changed kind so its field no longer applies, the server keeps the entry, prints it to stderr, and the page lists it. The planner reports each one when applying the file.

### Outcomes

```
node scripts/review-server.mjs outcome <solution folder> (--note <key> | --on <reference> | --at <address>) --text "..."
node scripts/review-server.mjs outcome <solution folder> (--note <key> | --on <reference> | --at <address>) --file <path>
node scripts/review-server.mjs outcome <folder> --finding <id> (--text "..." | --file <path>) [--status fixed|moot|not-fixed] [--answers <sum>]
```

It writes `outcome` and `resolved` on the entry with that address, replacing an earlier outcome. An address already in the file is used as it stands, so an entry whose item has since left the plan still takes one. Any other address is resolved against the plan, and if the entry doesn't exist yet it's added with only the outcome. It doesn't need the server to be running; a running server notices the change and shows the outcome under the comment, or under the note's verdict or answer. An entry with an outcome counts as settled, except a finding's: an outcome on a finding settles it only with `--status fixed` (it was fixed) or `--status moot` (it no longer applies). With `--status not-fixed`, or no status, the finding still waits for the reviewer to dismiss or agree, so use `not-fixed` when you disagree with a finding or leave it for them to decide, and say why in the text. The page never reads the text to tell. A new outcome without `--status` drops the earlier status, unless the reviewer's comment on the finding has no answer yet: then the finding stays as it stood. That comment counts as answered only by an outcome with `--answers` and the comment's sum, which the `findings` command prints beside it; without it, or if the comment was edited since, the outcome is saved, the comment still needs an answer, and the command says so.

Only this command sets them. The page can't: a save from the page keeps the outcome already on file, and an entry that still has an outcome isn't removed when everything else in it is cleared.

### Calibrating

```
node scripts/review-server.mjs calibrate <solution folder> [--reviewers-root <root>] [--reviewer <name>]
```

It logs every `factors` correction in the file to the reviewer's calibration log, through the attention-rater skill's log script. Run it before removing applied entries, because it reads them from the file. Like `reply` and `outcome`, it doesn't need the server to be running. The reviewers root and reviewer come from the flags, else `REVIEWERS_ROOT` / `REVIEWER`, else the review-viewer settings file the page's **Reviewer settings** writes, else (reviewer only) the ratings file. `node scripts/review-server.mjs reviewer` prints what they come to.

## `questions.yaml`

```yaml
questions:
  - id: q1
    on: solution-spec.components.graphql-command-runner
    text: Why isn't the error table its own package?
    asked: 2026-11-27T14:02:11.000Z
    status: answered
    reply: >
      It changes with the runner; see {solution-spec.components.graphql-command-runner}.
    replied: 2026-11-27T14:05:40.000Z
```

| Field | Required | Holds |
| --- | --- | --- |
| `id` | Yes | `q1`, `q2` and so on, in the order asked |
| `note`, `on` or `at` | Yes, one | What it's about. See [Addresses](#addresses) |
| `text` | Yes | The question, as the reviewer typed it |
| `asked` | Yes | When, in ISO 8601 UTC |
| `status` | Yes | `open`, or `answered` once there's a reply |
| `reply` | No | The planner's reply. Markdown is rendered, in this subset only: paragraphs; `**bold**`, `*italic*` or `_italic_`; `code` and fenced code blocks; `-`/`*` and `1.` lists with one level of nesting; `>` quotes; headings as bold lines; `[text](url)` for `http:`/`https:` URLs only (opened in a new tab); and `{reference}` links, which work in paragraphs and list items but not in code. To point at a note, write `{note.<key>}`, and never write a note's key as code: keys are internal and the reader doesn't know them. Everything is escaped first, so HTML shows as written. A first or last paragraph that is wholly one parenthesised sentence is shown as a small metadata line, without the parentheses. [`wake-claude-code.mjs`](#waking) adds such lines itself, so an answer never includes a sign-off, an attribution or a statement of which session or model wrote it |
| `replied` | No | When the reply was written |
| `wake` | No | Written by the server when a [wake](#waking) failed on it: `failed` (when), `reason`, and `stderr`, the last 20 lines the run wrote there. For the next agent; the page shows only that it failed |
| `proposal` | No | The reply's [proposed answer](#proposed-answers), written by the reply command |
| `proposal-dropped` | No | Why a proposal that came with the reply was left out (a woken reply only); the page shows it under the reply |

A question with no reply shows on the page as waiting. Nothing times out. A later reply to the same question replaces the earlier one.

### The `QUESTION` line

Each question asked prints exactly one line to stdout: `QUESTION ` and compact JSON.

| Field | Holds |
| --- | --- |
| `id` | The question's id |
| `note`, `on` or `at` | The target, as stored |
| `kind`, `about` | For a note: its kind, and what it's on, if anything |
| `section`, `block` | For part of the walkthrough: the section's title, and the block's type if it's a block |
| `name` | The item's name: a key, a section title, a caption or a note's first sentence |
| `text` | The question; a newline in it is escaped, so it stays one line |

```
QUESTION {"id":"q2","at":"story.the-whole-shape.map-1","section":"The whole shape","block":"map","name":"Every surface goes through the runner.","text":"Where does auth sit?"}
```

### Replying

```
node scripts/review-server.mjs reply <solution folder> <id> --text "..."
node scripts/review-server.mjs reply <solution folder> <id> --file <path>
```

It writes the reply, the time and `status: answered` into `questions.yaml`. A running server notices and shows the reply under the question. It doesn't need the server to be running.

### Proposed answers

You never write the reviewer's verdicts or answers. When a question is about a note or item and your answer reaches a clear recommendation they could record, propose it with the reply, and they record it with one click, or don't. That covers accepting, overruling with a comment saying what to change instead, answering an unresolved note, and a comment capturing an agreed change. For example, if they object to an inconsistency and you'd overrule, propose `overrule` with a short comment on what to do instead. If you'd keep the choice they questioned, propose `accept`. Keep the text short and in the reviewer's own terms. Don't propose for a purely explanatory answer, when the recommendation is hedged or depends on something not yet answered (an "if" about what the reviewer hasn't said counts), or just to record a status quo nobody questioned.

```
node scripts/review-server.mjs reply <solution folder> <id> --text "..." --propose-answer "..." [--propose-on-note <key>]
node scripts/review-server.mjs reply <solution folder> <id> --text "..." --propose-verdict accept|overrule [--propose-comment "..."] [--propose-on-note <key>]
node scripts/review-server.mjs reply <solution folder> <id> --text "..." --propose-comment "..." [--propose-on-note <key>]
```

### Already decided: find where I said it

When the reviewer sets "already decided" to yes in the attention popup, the server asks a question with `kind: find-decision` on the item (its QUESTION line carries `"kind": "find-decision"`). Answer it by finding the reviewer's own words that decide the item, in your conversation with them or in files you may read, never your own summary of them, and never words that decide less than the item says. If you find them, say where in the reply and propose the quote:

```
node scripts/review-server.mjs reply <solution folder> <id> --text "You said it while we discussed bookings, 2 Dec." --propose-quote "no double booking" [--propose-date 2026-12-02]
```

The quote is their exact words, one paragraph, at most 400 characters. If you find nothing, say what you looked through, propose nothing, and ask where they think they said it. The reviewer confirms the quote with one click, or types the decision themselves; either way the server writes the `told` entry in `review/provenance.yaml` and corrects `decided` to yes. Don't write that entry yourself.

A reply carries at most one proposal: a verdict with or without a comment, an answer (an `unresolved` note only), or a comment alone (anything). It is on what the question was asked about, unless `--propose-on-note` names another note. The command checks it like reviewer input: the target exists, the fields fit it as in [`answers.yaml`](#answersyaml), each text is at most 8000 characters and holds no control or text-direction characters (they would show other than stored). A proposal that fails is refused with the reason and nothing is written; `--drop-invalid-proposal` writes the reply without it instead and keeps the reason in `proposal-dropped`. The text is recorded exactly as written, without Markdown, so say what you propose and why in the reply itself.

```yaml
  - id: q4
    note: billing-roadmap-owner
    ...
    proposal:
      note: billing-roadmap-owner
      answer: The platform team owns it.
      target-hash: Hk3...
      recorded-hash: 9fQ...
      used: 2026-11-28T10:02:00.000Z
```

| Field | Holds |
| --- | --- |
| `note`, `on` or `at` | The target, written in full |
| `verdict`, `answer`, `comment` | What would be recorded |
| `target-hash` | For a note: a hash of its kind, text and alternative when the proposal was made |
| `recorded-hash` | A hash of what was recorded in those fields on the target when the proposal was made |
| `used`, `dismissed` | Written by the server when the reviewer used or dismissed it |

A new reply to the question replaces the proposal with its own, or removes it.

**On the page,** a "Proposed answer" box under the reply names the target (and says so when it isn't what the question was about) and shows each field in full, as plain text. Its buttons:

- **Use this,** or **Replace** when the target already has something recorded in those fields, which the box shows. The server records the proposal as stored, never text from the page, keeps the planner's outcome, and marks the entry `proposed-by`. It refuses if the proposal changed since the page showed it.
- **Edit first** loads it into the reviewer's own input, unsaved: an answer into the note's answer box, a comment into the comment box, and a verdict as a hint beside it, to choose with the note's own buttons.
- **Dismiss** folds it to one line, with a button to show it again.

If the note was reworded since (the `target-hash` differs) or what is recorded there changed (the `recorded-hash` differs), the box says it is out of date and offers only Edit first; if the target has gone, only Dismiss. Once used it says it was recorded, or that it was recorded and then changed. The clicks go through `POST /api/proposal` with `{ question, action: use | dismiss | restore, fp }`, behind the same checks as every other write.

**From a wake,** the answering session can only print text, so it ends its reply with a block, which [`wake-claude-code.mjs`](#waking) takes out and passes as the flags above, with `--drop-invalid-proposal`:

```
[[proposal 3f9a0c1d7e2b4a65]]
note: wording-is-a-skill
verdict: overrule
comment: A template is enough
for now.
[[/proposal 3f9a0c1d7e2b4a65]]
```

The id is 16 hex digits, new for each run and given only in the prompt, so a block quoted from the question, a spec file or the presentation can't carry it. `note:` and `verdict:` take one line each; `answer:` or `comment:` comes last and runs to the end marker. Anything else is not a proposal and the reply keeps the text as written: another id, markers not on lines of their own, a marker anywhere else in the reply (a second block, one in a `>` quote or inline), a block that isn't the last thing in the reply or sits inside a code fence, a line that isn't one of those fields, or a field given twice.

## Addresses

| Form | Points at | Example |
| --- | --- | --- |
| `note: <key>` | A note, by its [`key`](presentation-format.md#notes) | `note: no-monorepo` |
| `on: <reference>` | A component, requirement, connection, constraint or no-go, by [reference](solution-spec-format.md#references) from `spec/`, stored in full | `on: requirements.auth.valid-token` |
| `at: summary` | The presentation's summary | |
| `at: story.<section>` | A story section, by its `key`, or else its title in kebab-case | `at: story.the-whole-shape` |
| `at: story.<section>.<block>-<n>` | A block: its type and its position among blocks of that type in the section | `at: story.the-whole-shape.map-1` |

A section without a `key` is addressed by its title, so retitling it orphans its entries: give it a key first. Two sections with the same title get `-2`, `-3` on the later ones.

## What the server refuses

It writes only the files above, `review/seen.yaml` (which replies and outcomes each reviewer has opened, so the page's "new" badges agree across their devices; the planner neither applies nor deletes it) and `review/server.json`, and refuses any request from another host, any write from another origin or not sent as JSON, any request over 64 KB, or naming a target that doesn't resolve. The [server reference](https://github.com/clarabstract/review-viewer/blob/v0.26.0/docs/server.md#what-the-server-refuses) has the full list.
