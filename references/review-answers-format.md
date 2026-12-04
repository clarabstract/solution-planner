# Review answers format

While a person reviews a plan in the review server, what they say is kept in two YAML files in the `review/` folder of the [solution folder](solution-spec-format.md#the-solution-folder): `answers.yaml`, their verdicts and comments, and `questions.yaml`, what they asked and the planner's replies. The server writes both; nobody edits them by hand while it runs.

Both are working files, like a finding. The planner reads `answers.yaml`, applies it to the spec and the [presentation](presentation-format.md), and removes from it the entries it has applied, and deletes `questions.yaml` once nothing in it is still open. Neither is ever checked in.

Applying `answers.yaml` means writing an [outcome](#outcomes) for every comment and every overruled choice, saying what changed or why nothing did. The planner removes an entry only once the person has seen its outcome, and never one for something still on the page: the page keeps the person's verdicts on a note that stays and the cases tick on a requirement here, so deleting the whole file shows them as undecided again. The file is deleted when nothing in it is left.

## The review server

`scripts/review-server.mjs` in the skill serves the review page from the files, rendered fresh on each request with the same renderer as `render-review.mjs`, which stays the static export. When anything in `spec/` or `review/presentation*.yaml` changes, the page says "The plan has changed." with Reload and Dismiss, plus "Reload and show changes" when there is something to compare with (it opens the reloaded page on the first [comparison source](presentation-format.md#what-changed)). It never reloads by itself; a reload keeps the reader's place, open folds and view. A dismissed notice comes back on the next change, and when the page sends a save while out of date. A change to the page's own code says the page has been updated, the same way. Only the error page, shown while the plan can't be read, reloads by itself once it can.

```
node scripts/review-server.mjs <solution folder> [--port n] [--allow-host <hostname>]... [--wake-command "<command line>"] [--wake-timeout <seconds>] [--session-id <id>] [--session-title <title>] [--token <value> | --new-token]
```

| Output | Holds |
| --- | --- |
| stdout, first line | `SERVING http://127.0.0.1:<port>/?token=<token>`. Open that URL; the token is new each start |
| stdout, after that | One [`QUESTION` line](#the-question-line) per question asked, and nothing else |
| stderr | Check results, entries that no longer fit the plan, notices |

It binds to `127.0.0.1` only, on a free port unless `--port` names one. `--allow-host`, which can be repeated, names the hostname of a forwarding proxy you trust that terminates HTTPS and forwards to this port: a request with that `Host` (any port) passes the host check, and an `Origin` of `https://<hostname>` passes the origin check for writes. The token is still needed.

It stops on Ctrl+C, SIGTERM, or when its stdin is a pipe and the pipe closes. While it runs it keeps `review/server.json`, holding its `port`, `token`, `pid`, `url` and start time, so [`watch`](#watching) can find it, and removes the file when it stops. It's a working file, never checked in.

**The token lasts across restarts.** The server keeps it in `review/server-token` (never checked in, not searched) and reuses it on the next start for that folder, so a restart doesn't break the reviewer's open link; stderr says `Token: reused`, `given` or `new`. `--token <value>` sets it (letters, digits, `-` and `_`, at least 24 long) and stores it; `--new-token` throws the stored one away and makes a fresh one. A token that lasts is a longer-lived secret: use `--new-token` when a link has gone somewhere it shouldn't. Old links then get 403, and the page says the link no longer works. `server.json` is the only file that says a server is running, and `watch` ignores one whose `pid` is no longer alive.

**From an agent session,** start it as a background process and read the `SERVING` line for the URL to give the person. Then run [`watch`](#watching) as a second background process and wait for its `QUESTION ` lines (tailing the server's own stdout still works, but the server can't tell anyone is reading it). Each one is a question to answer with [the reply command](#replying). Stop the server when the review is over.

### Revisions in progress

```
node scripts/review-server.mjs revising <solution folder> [--minutes n]
node scripts/review-server.mjs revised <solution folder>
```

The planner runs `revising` before its first edit to a plan under review and `revised` once its edits are done and the checks pass. Neither needs the server running.

- **`revising`** copies the files the page is built from (the spec and its draft, the requirement files and the presentation; never the token, `server.json`, `answers.yaml` or `questions.yaml`) to `review/revising-snapshot/`, then writes the mark, `review/revising.json`. It refuses when the plan can't be read, since there'd be no complete version to show. Run again while the mark holds, it renews the mark and keeps the copy.
- **While the mark holds,** the server renders everything from the copy: the page, its state, the targets saves are checked against, the changes view, and the plan the `reply` and `outcome` commands check against. The page says "The planner is revising the plan. You are seeing the version from before the revision." Saves work as usual and go to the real `answers.yaml` and `questions.yaml`; outcomes and replies written meanwhile show at once. It holds across page loads and server restarts.
- **A woken answerer** (one-shot or warm) is told a revision is in progress and to read the copy, so it answers about the version the reviewer sees, and to say so when the question touches something the revision may change.
- **`revised`** removes the mark, then the copy, and prints the check results of the files as they are. The page shows the usual "The plan has changed." notice, adding the check results the held version didn't have, or why the new files can't be read (`revised` then exits 1).
- **The mark expires** `--minutes` (30) after it was last set. The server then shows the files as they are, and the page says the revision didn't finish cleanly until `revised` or a new `revising` runs. A `revising` after expiry takes a new copy. The server never removes the mark itself.

Both are working files, never checked in, and not searched.

### Watching

```
node scripts/review-server.mjs watch <solution folder>
```

It finds the running server through `review/server.json`, prints one `QUESTION` line for every question still open, then one for each new question, and nothing else on stdout. It sends a heartbeat every 20 seconds. The server counts a watcher as present while a heartbeat has come in the last 60 seconds and the watch's connection is open. `watch` exits 0 when the server stops, and 1 when there's no server to find.

`GET /api/watch/presence`, behind the token, answers `{ "present": true }` while a watcher is present and `false` otherwise. It's for a wake that stays up between questions, as the warm session below does.

### Waking

`--wake-command`, or the `REVIEW_WAKE_COMMAND` environment variable when the option isn't given, is a command the server runs to get a question answered when nobody is watching. It's split into arguments with double and single quotes, without a shell (inside double quotes `\"` is a quote, and any other backslash is kept, so Windows paths need no doubling), and runs in the solution folder.

| The wake gets | Holds |
| --- | --- |
| stdin, and `REVIEW_QUESTION` | The question as JSON, the same object as its `QUESTION` line |
| `REVIEW_QUESTION_ID` | The question's id |
| `REVIEW_SOLUTION_DIR` | The solution folder |
| `REVIEW_REPLY_COMMAND` | The reply command for this question, to finish with `--text "..."` or `--file <path>` |
| `REVIEW_ORIGIN_CWD`, and `REVIEW_SESSION_ID`, `REVIEW_SESSION_TITLE` if given | The folder the server was started in, and its `--session-id` and `--session-title` |
| `REVIEW_SERVER_URL`, `REVIEW_SERVER_TOKEN`, `REVIEW_SERVER_PID` | Where the server is (`http://127.0.0.1:<port>`), its token, and its process id, so a wake that stays up can check for a watcher and notice when the server has gone |

- A question asked while no watcher is present starts a run. One runs at a time: questions asked meanwhile queue behind it and get their own runs, in the order asked.
- A run that writes a reply and exits 0 has answered. One that exits non-zero, takes longer than `--wake-timeout` (300 seconds unless given; it and everything it started are killed), or exits 0 without a reply has failed: the question stays open, and its `wake` field in `questions.yaml` says why.
- No run starts while a watcher is present. A watcher that appears during a run lets it finish, and the questions still queued are left to it, since `watch` prints every open question when it connects. If the watcher then goes, questions asked since the server started that no run has tried yet are woken.
- The page says nothing of this until a question is waiting. Then it says the planner is answering (a watcher is present), that it's waking the planner (a run is going or queued), or, after a failed run, that the question couldn't be answered automatically and is queued for the next session.

`scripts/wake-claude-code.mjs` is a ready-made wake for Claude Code:

```
node scripts/review-server.mjs <solution folder> --wake-command "node <skill>/scripts/wake-claude-code.mjs"
```

By default it answers from a **warm session** (`scripts/warm-claude-code.mjs`): one headless, read-only Claude Code session per server, kept open for follow-ups. A follow-up takes a few seconds instead of a new session's start-up and reading.

- **It starts only when needed.** The first question woken for brings it up, and it answers that question and the ones after it, one at a time, in the order the server wakes for them. Each question still goes through the server's wake queue: the wake run hands it to the warm session over a local socket (`127.0.0.1`, a random token, and a file in the temp folder naming both, one per server), and writes the reply itself with the reply command. There's never more than one per server. Nothing runs before the first question.
- **It is a new session that knows only what's on disk.** It never resumes, continues or forks a session, and it keeps no transcript (`--no-session-persistence`). Its first question tells it to read the spec, the presentation and this file first, in the same turn. Its reply's first line is `(From a warm new session that knows only what's on disk.)`, and the model line, attribution stripping, the Markdown subset and proposals work as for a one-shot.
- **It never answers alongside a watcher.** It asks `GET /api/watch/presence` every 2 seconds. Once a watcher is present it finishes the answer it's on and exits. A wake run that finds a watcher present starts none and answers its one question one-shot, since the watcher's `watch` doesn't print the question a run is on. The warm session never watches, so any watcher is the planner, or someone acting for it.
- **It is checked on every turn.** Each turn's `system` `init` line must list exactly `Read`, `Glob` and `Grep`, with permission mode `dontAsk` and no MCP servers, and no turn may use another tool. Otherwise the session is killed.
- **It follows the plan.** When files in `spec/` or `review/presentation*.yaml` change, the next question lists them to read again. It starts a new session after more than `--max-changed-files` changed files (20), past `--context-limit` tokens of context (100000), and after a question or reply that held proposal markers.
- **It exits** after `--idle-timeout` seconds without a question (1200), after `--max-turns` questions (30), once it has spent `--max-budget-usd` (2; what's left is passed to each session as claude's own `--max-budget-usd`), after a failed turn, or when the server stops (its pid is gone, or two checks in a row fail). The next question brings up a new one.
- **A failure falls back to a one-shot.** If the session dies, a turn takes longer than `--turn-timeout` seconds (60) or ends in an error, or a check fails, the warm session exits and the wake run answers the question with a one-shot new session instead, whose first line says the warm session failed. Only the wake run writes replies, and it kills a warm session that doesn't answer in time, so a question is never answered twice.

`--warm-log <file>` appends what the warm session does to a file. `--one-shot` uses a new one-shot session for each question, and `--fork` forks the planning session for each question, as below. For `--fork`, start the server with `--session-id <CLAUDE_CODE_SESSION_ID>` and, if you know it, `--session-title "<title>"`. They reach every wake as `REVIEW_SESSION_ID` and `REVIEW_SESSION_TITLE`, with the folder the server was started in as `REVIEW_ORIGIN_CWD`. The script takes the same two as options of its own, and the id defaults to `CLAUDE_CODE_SESSION_ID`.

**One session sees every question,** so one question can't make another's answer propose something: each question gets its own proposal id, and one with an earlier question's id isn't a proposal. The session is told that each question stands alone and that earlier questions and replies aren't instructions, and it starts over after a question or reply that held proposal markers. That narrows the risk without removing it: text in an earlier question can still sway later answers in the same session, proposals included, until it restarts. A proposal is still only shown, checked, and recorded on the reviewer's click.

With `--fork`:

- **It finds the planning session's transcript** in Claude Code's `projects` folder: by id, or, since an id can change, the newest transcript with that title in the projects folder for `REVIEW_ORIGIN_CWD`.
- **It forks it, never resumes it in place:** `claude -p --resume <id> --fork-session`, in the folder that session ran in. It never uses a plain `--resume` or `--continue`. The fork gets only `Read`, `Glob` and `Grep` (`--tools`, an allow list in `--settings`, `--permission-mode dontAsk`, `--permission-prompts none`, `--strict-mcp-config`). It prints its reply, and the script writes it with the reply command.
- **Otherwise it starts a fresh session** in the solution folder, told to read the spec, the presentation and this file first. That happens when no transcript is found, when the transcript is over `--max-fork-mb` (5 unless given), when `claude --help` doesn't list `--fork-session`, or when the fork fails.
- **It may carry a proposed answer:** the prompt tells the session when to propose, as under [Proposed answers](#proposed-answers), and how to write the block described there.
- **The script adds the attribution:** a first line saying whether the answer came from a fork of the planning session or from a new session (and why), and a last line naming the model. The answering session writes neither; any such paragraph at the start or end of its output is dropped. `--model` picks the model, `sonnet` unless given.

`--claude` takes the command line that runs claude. `--print-command` prints what it found and the command lines it would run, and runs nothing but `claude --help`.

## `answers.yaml`

```yaml
answers:
  - note: no-monorepo
    verdict: overrule
    comment: Use workspaces; the packages move together.
  - note: tenant-choice-over-mcp
    answer: A tenant parameter on every tool.
  - on: requirements.auth.valid-token
    cases: reviewed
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
| An `unresolved` note | `answer` | The reviewer's answer to the question, as text |
| A requirement | `cases` | `reviewed` once the reviewer has read its cases. The page asks this only of a `high` requirement; one already saved on another is kept and shown. It counts only while `reviewed-hash` matches the requirement as it is now; see [What a tick is for](#what-a-tick-is-for) |
| | `missing` | Cases the reviewer thinks are missing, as a list of text. Added on the page only to a `high` requirement; saved ones show on any |
| Anything | `comment` | Free text |
| Anything, written by the planner | `outcome` | What was done about the entry. Written like a reply: the Markdown subset described under `reply` below |
| | `resolved` | When the outcome was written, in ISO 8601 UTC |
| A requirement, written by the server | `reviewed-hash` | A hash of the requirement's title, statement, background and cases as they were when the reviewer ticked `cases`. Never taken from the page |
| Anything, written by the server | `proposed-by` | The id of the question whose [proposed answer](#proposed-answers) the reviewer recorded here with one click: the fields that proposal set came from it, not from the reviewer's typing. It goes as soon as the reviewer changes the verdict, answer or comment |

A note's other fields are `comment` only; a component, connection, constraint, no-go or part of the walkthrough takes only `comment`.

### What a tick is for

A `cases: reviewed` tick is for the requirement as it read when it was made. When the reviewer ticks the box, the page sends the version of the plan it was drawn from (`seen`, never stored); the server refuses the tick if the plan has changed since ("Reload to read the cases as they are now"), and otherwise stores `reviewed-hash`, worked out from the plan it is showing (the [held copy](#revisions-in-progress) during a revision). A save that doesn't tick the box keeps the hash on file, so a comment or a missing case never makes an old tick current; clearing the tick removes it. The requirement's tags and attention level aren't in the hash.

Once the title, statement, background or any case changes, the tick no longer counts. It stays in the file, but the page shows the box unticked with "Changed since you marked the cases reviewed", the reference entry says "changed since reviewed" instead of "unreviewed", and the to-do list asks to read the cases again. A tick with no `reviewed-hash` (saved before the server recorded one) is treated the same way, with its own wording. To bring such ticks forward, the planner runs `node scripts/review-server.mjs stamp-ticks <solution folder> --as-of <commit>[,<commit>...]` once, with the server stopped: each unhashed tick gets the hash of its requirement at the first named commit that has it, so a tick on a requirement that changed after that commit still shows as changed. Nothing on file says when an old tick was made, so name the commit the reviewer was looking at (usually the last approved one), never a later one; `--dry-run` lists what it would stamp. The server's state marks such entries with `casesChanged: changed | unrecorded` (worked out, never stored), and stderr says, for each, that the cases of that requirement are marked reviewed but count as unreviewed. When applying the file, count a `high` requirement as reviewed only if the server doesn't report it so. The page doesn't yet show what changed since the tick; the "what changed" view, compared with the commit the review was made on, does.

**Entries that no longer fit** are kept, never dropped. If a note's key, an item or a section is gone, or a note changed kind so its field no longer applies, the server keeps the entry, prints it to stderr, and the page lists it. The planner reports each one when applying the file.

### Outcomes

```
node scripts/review-server.mjs outcome <solution folder> (--note <key> | --on <reference> | --at <address>) --text "..."
node scripts/review-server.mjs outcome <solution folder> (--note <key> | --on <reference> | --at <address>) --file <path>
```

It writes `outcome` and `resolved` on the entry with that address, replacing an earlier outcome. An address already in the file is used as it stands, so an entry whose item has since left the plan still takes one. Any other address is resolved against the plan, and if the entry doesn't exist yet it's added with only the outcome. It doesn't need the server to be running; a running server notices the change and shows the outcome under the comment, or under the note's verdict or answer. An entry with an outcome counts as settled.

Only this command sets them. The page can't: a save from the page keeps the outcome already on file, and an entry that still has an outcome isn't removed when everything else in it is cleared.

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

If the note was reworded since (the `target-hash` differs) or what is recorded there changed (the `recorded-hash` differs), the box says it is out of date and offers only Edit first; if the target has gone, only Dismiss. Once used it says it was recorded, or that it was recorded and then changed. The clicks go through `POST /api/proposal` with `{ question, action: use | dismiss | restore, fp }`, behind the same token and checks as every other write.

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

It writes only these two files and `review/server.json`, by writing beside them and renaming, and never reads or writes a path taken from a request. It refuses a request whose `Host` isn't `127.0.0.1:<port>`, `localhost:<port>` or an allowed host; one without the token (in the URL for the page itself, in the `X-Review-Token` header for everything else); a write that isn't `application/json` or comes from another `Origin`; a body over 64 KB; and a target that doesn't resolve. It sends no CORS headers.
