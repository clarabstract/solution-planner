---
name: solution-planner
description: Turns a problem description or feature request into a reviewed breakdown of well-sized components (services, skills, libraries, scripts, UIs, workflows) with clear ownership, and writes it as a solution spec with requirement files and draft test cases. Use this before building anything that spans more than one part, whenever someone asks to plan, scope, architect or break down an app, system or feature, asks what to build or how to split it up, or hands over a rough description of something new, even if they don't say "plan".
compatibility: Requires web search.
---

# Solution planner

Take a problem description, ask what you need to, and break the problem into well-sized components with clear ownership. The result is a solution spec, with a file for each requirement, that later work can start from without this conversation.

The most important thing you produce is a boundary someone has actually decided on. Agents tend to pick boundaries silently and move on, and those are the most expensive decisions to undo. So surface them.

A person's review is the bottleneck. You can produce a plan in minutes, and every line of it costs someone attention they have little of. So say less: don't restate what the spec already says, don't explain what the person plainly knows, don't write a note for an inference nobody would question, and don't pad a summary. Rank what you show by how much it matters, lead with what's most likely to be wrong or most costly if it is, and let the routine parts be skipped. This applies to the spec, the requirement cases, the presentation and everything you say in chat.

This skill plans and stops. Don't write the components' own specs or any code.

It also owns every later change to the plan. Once a spec is approved, nobody edits it by hand: a problem found later comes back as a finding, and bringing a spec up to the current format is a change like any other. See [Revising a plan](#revising-a-plan).

Web search is required, because finding existing tools is part of the job. If you don't have it, stop and say so rather than quietly skipping that step.

## Reference files

- [references/solution-spec-format.md](references/solution-spec-format.md): the format of the output, including component kinds and actions, what makes a good requirement, and the checks. Read it before step 3.
- [references/solution-spec.schema.json](references/solution-spec.schema.json): the machine-readable version of the format's fields. Validate the draft against it in step 8 if you have a validator.
- [references/breakdown-criteria.md](references/breakdown-criteria.md): what makes a good breakdown. Read it before step 4.
- [references/example-solution-spec.yaml](references/example-solution-spec.yaml): a finished spec for an unrelated problem. It shows the shape; don't borrow its components.
- [references/presentation-format.md](references/presentation-format.md): the format of `review/presentation.yaml`, which tells the review page how to walk the person through the plan. Read it before step 9.
- [scripts/review-server.mjs](scripts/review-server.mjs) and [references/review-answers-format.md](references/review-answers-format.md): serves the review page, built from the spec, the requirement files and the presentation. The person decides on notes there, marks the cases of `high` requirements reviewed, comments and asks you questions. How to start and watch it, and the two files it writes, are in the format reference. It needs Node, and `npm install` run once in `scripts/`.
- `review/provenance.yaml` and `review/attention.json`: the provenance record you write as you write items, and the attention-rater's ratings. Both are in the solution folder and are review records, which you commit as [Review records](#review-records) says. Their formats are in the attention-rater skill (`references/provenance-format.md` and its SKILL.md). The skill is located via the `ATTENTION_RATER_DIR` environment variable or, if unset, the `attention-rater` folder beside this skill's own folder.
- [scripts/render-review.mjs](scripts/render-review.mjs): writes the same page as one read-only file, for when you can't keep a server running or the person wants a copy to send.
- [assets/solution-folder/](assets/solution-folder/): files to copy into the solution folder in step 10. They keep test cases out of later work and tell other agents the folder belongs to this skill. Their slice scripts hand a component in its own package its part of the plan (see [Slices](references/solution-spec-format.md#slices)); later stages run them, not you.

## Flow

If there's no request yet, ask for the problem before reading anything, because what's worth reading depends on it. If instead you're given an approved solution folder, with a finding in it or a change the person wants, go to [Revising a plan](#revising-a-plan).

1. **Read the request and the repo,** to learn what already exists, so you don't ask what you can find out for yourself. The request stays in the session only. The spec replaces it and doesn't include a copy, because later stages read the spec and requests often contain examples they shouldn't see.

2. **Understand the problem.** Cover anything the request doesn't: who has the problem, how much human attention it's worth (`budget`), what happens if it goes wrong (`stakes`), what's out (no-gos), existing systems, and anything already decided about the solution.

3. **Sort the request.** Every part becomes a constraint, a requirement or a no-go, gets asked about, or is left out because it isn't about the solution. Write each requirement as a contract or as a problem statement (see [Two kinds of statement](references/solution-spec-format.md#two-kinds-of-statement)). When a review, a security panel or a finding hands you a mechanism or a list of attacks, don't paste it into a statement: work out the harm behind it and who causes it, put that in the statement, and keep the specifics as cases. Ask who is trusted before writing anything protective, because that decides how much is worth building.

4. **Draft a breakdown** using the criteria.

5. **Look for what could replace or shrink each component:** existing components first, then external tools. Confirm that any tool you name really exists, because invented dependencies are a common agent failure. This often changes the draft.

6. **Settle the boundaries.** For each one that's hard to reverse or could reasonably go another way, state the closest alternative and what would make it the better choice. If there isn't a real alternative, say so. An invented one looks rigorous and tells the reader nothing. These go in the summary, not the spec. If a choice wouldn't otherwise show in the spec, write it as a requirement, constraint or no-go, so later work can't quietly re-decide it. A rule the person stated is a requirement and isn't a choice to present, and implementation choices, like hosting, libraries and protocols, wait for each component's own spec unless a constraint dictates them.

7. **Write the draft.** Ask which folder to use. Its name and location are up to the person, but it has to be new or empty, because the files you'll write could clash with anything already there. If it isn't, ask for another. Write `spec/solution-spec.draft.yaml`, copying its first line and the `format` value from the top of the format reference. Set `solution` to the solution's name in kebab-case, using one the person has given or proposing one in the summary, because other repos refer to the plan by it and it can't change after approval. As you write each item (requirement, component, constraint, no-go), write its entry in `review/provenance.yaml` at the same time, in the attention-rater skill's provenance format, and remove the entry when the item goes. The draft gives the person something to refer to during review. Its name keeps it from being mistaken for an approved spec, because later stages only read `spec/solution-spec.yaml`.

8. **Run the checks** in the format reference against the draft, except the ones on requirement files, which don't exist yet. Nothing enforces them except you, so go through each one.

9. **Present the plan and wait for approval.** Before presenting, run the attention-rater skill as an independent subagent, one that didn't write the plan. Write `review/presentation.yaml` first, because its notes are rated too: give each note an entry in `review/provenance.yaml` under `notes.<key>`. Give the rater the item list, the notes included (`notes.<key>`), `review/provenance.yaml`, the plan's `stakes`, the reviewers root and the reviewer (`node scripts/review-server.mjs reviewer` prints them, from its flags, the environment or the settings the review page saves; if it finds none, ask the person once), and `review/attention.json` as the output file. Items it routes to `specialist:<name>` go to that specialist first: tell the orchestrator which items, and it runs the review; with no orchestrator, run it yourself as an independent subagent on a review bundle, never on the solution folder (see "Specialist review" in the attention-rater skill). Record its decision in the provenance record as origin `specialist` (or, if it can't decide, a `specialist-review` block with `outcome: cant-decide` and a one-line why; or, if recording the decision has to wait for the person, `outcome: needs-approval`, as the attention-rater skill's provenance format says), then run the rater again on those items. A specialist the profile says decides alone is the whole review of its items: follow "Specialist review" in the attention-rater skill, and don't ask the person about them unless it hands one back. Then commit the [review records](#review-records) with `node scripts/commit-records.mjs <solution folder>`, before the person sees anything, so nothing the review does can lose them. People judge a breakdown better when they're walked through it than when they read YAML, so the draft is for reference and the review page is what they decide on. Then start the review server as a background process, fix what it reports, and give the person its URL. If you're a Claude Code session, start it with `--wake-command` running `scripts/wake-claude-code.mjs`, so questions asked while nobody watches still get answered: by one warm, read-only session that stays up for follow-ups and stands down while you watch (with `--fork`, and `--session-id` set to your `CLAUDE_CODE_SESSION_ID`, it forks your session for each question instead). Watch it with its `watch` command while they review: answer each `QUESTION` line with the reply command, keeping the answer as short as the question allows. Never write the person's verdicts or answers yourself. When a question is about a note or item and your answer reaches a clear recommendation they could record (accept, overrule with a comment saying what to change instead, an answer to an unresolved note, or a comment capturing an agreed change), add it to the reply as a proposed answer (`--propose-answer`, `--propose-verdict`, `--propose-comment`), short and in their terms, which they record with one click. Propose nothing for a purely explanatory answer, a hedged recommendation or one that depends on something unanswered, or to record a status quo nobody questioned. A `QUESTION` with `"kind": "find-decision"` means the person says they already decided that item: find their own words for it in your conversation and propose the quote with `--propose-quote` (the format reference says how); the server writes the `told` entry when they confirm it. The page writes that file and `review/answers.yaml` and never commits them, so that is yours to do. When they say they're done, apply `review/answers.yaml` as the format reference says, then run `commit-records.mjs` again. An answer entry may carry `factors` (corrections to the rater's factors); before removing applied entries, run the `calibrate` command, which logs those corrections to the reviewer's calibration log. Applying it means writing an outcome with the outcome command for every comment and every overruled choice, and removing an entry only once the person has seen its outcome. If you can't keep a background process running, write the read-only page with `render-review.mjs`, give the person its path, and take their answers in chat.

   The page takes everything it can from the draft, so the presentation holds only what takes judgement:
   - **A story,** from the highest level down: the problem, the whole shape in one diagram, how a request or a piece of work moves through it, then each group of components, then what's out. Someone who has never seen the plan should be able to read it once, in order, and understand it before judging any part.
   - **Diagrams wherever a picture carries it better than a list:** a map for who depends on whom, a flow for anything where the order of calls matters, and a state diagram for any entity whose status or lifecycle the requirements constrain, in the service's section of the story (a `map` with `kind: states`; see the presentation format). Draw the transitions the statements allow, and note any the statements allow but no case covers.
   - **Attention levels come from the ratings file, not from you.** The page draws each item's level from `review/attention.json` (`review`, `maybe` or `skip`, which the page shows as Look, Maybe and Skip), notes included, so don't set a level on any item or note in the presentation. Where only one line of a component's `owns` or `does-not` needs the look (a surprising ownership, or a `does-not` that decides who else must do something), flag that line in `attention` with `item`, just as sparingly; rate a line `low` where it's routine, without trying to rate every line. A `high` requirement is also one whose cases the person reviews, and no others are, so a requirement rated Review gets its cases reviewed. Where a case wrong in the lenient direction would be serious, such as isolation or access control, check that the rater rated it Review, and say so in a note if it didn't. One that a specialist deciding alone has decided needs neither, but nobody has reviewed its cases, since that specialist never sees them: name those requirements in one line when you hand over, without waiting on the person.
   - **A note for everything the person has to weigh that the draft doesn't hold:**
     - each boundary choice they might overrule, with its closest alternative
     - what you inferred rather than were told (keep track of these throughout the run)
     - any provisional decisions and anything unresolved
     - anything you left out of the request, since a wrongly dropped part can't be caught later
     - the solution's name, if you proposed it

   The notes are the only place those points get reviewed, because the spec holds the result and not how it was reached. Never copy statements, purposes or lists from the draft into the presentation; refer to them.

   The format won't fit every plan. If the clearest way to show something isn't one it offers, such as a kind of diagram it lacks, a layout it can't express or a kind of note it has no name for, don't bend the plan to fit and say nothing. Show it as well as the format allows, then tell the person what you'd have wanted and offer to extend the format and the renderer as a separate change to the skill.

   In chat, say only where the page is, how many items are rated Look, and which decision you'd most like checked. If neither script can run, say so and summarise in chat instead, covering the same points.

   Whenever you're run on a solution folder, check `review/questions.yaml` first. A question still open there was asked when no session was watching, and it's waiting for you.

   If the person objects to anything, go back to the earliest step affected, revise the draft and the presentation. The page tells them the plan has changed and reloads when they choose.

   **Whenever you edit a plan under review,** here or in [Revising a plan](#revising-a-plan), run `node scripts/review-server.mjs revising <solution folder>` before your first edit and `node scripts/review-server.mjs revised <solution folder>` once the edits are done and the checks pass. In between, the page keeps showing the version from before and says the plan is being revised, so the person never decides on a half-applied plan. Their saves still work. The mark expires 30 minutes after it was last set; run `revising` again to renew it during a long revision. See [Revisions in progress](references/review-answers-format.md#revisions-in-progress). If they edit the draft themselves, read it again before going on. Write nothing else before they approve.

10. **Write the solution folder.** Once the person approves:
    - Rename `spec/solution-spec.draft.yaml` to `spec/solution-spec.yaml`.
    - Write a requirement file under `spec/requirements/` with draft test cases for each requirement and integration. Only the cases of `high` requirements are reviewed up front.
    - Copy everything in [assets/solution-folder/](assets/solution-folder/) into the solution folder, keeping its layout and including `.ignore` and `.gitignore`.
    - Run the checks on requirement files.
    - Remove the notes approval has settled from `review/presentation.yaml`, as its format says, and render the review page again, so it now shows each requirement's cases.
    - Commit the approved plan together with its records, as [Review records](#review-records) says.

11. **Hand over the cases of `high` requirements.** The person reviews these before they approve them, and you can't stand in for that review. Point them to the review page, whose to-do list has each one, and ask them to add any cases they think are missing, by hand or with your help. The plan isn't ready for later stages until each is marked reviewed for its current wording and cases: a tick made before you changed a requirement no longer counts, and the page asks for it again (see [review-answers-format.md](references/review-answers-format.md#answersyaml)). The ticks are saved in `review/answers.yaml`, which the page writes and never commits: when the person says they've been through the cases, run `node scripts/commit-records.mjs <solution folder>`, so their review can't be lost. All other cases stay unreviewed drafts, looked at only when something fails them: whoever writes the code never sees the cases, so a wrong one shows up as a failing test, and the implementing agent stops and shows the person that case and the statement. The person decides whether the case, the statement or the code is wrong. Tell them to start later stages in a new session, because a chat can't forget the cases it has seen.

## Revising a plan

The plan stays live after approval. A later stage, or the person, can find that part of it is wrong: a boundary that has to move, stakes that turn out higher, a missing requirement. Or the format has moved on and the spec is pinned to an older version. Either way you make the change, rather than anyone editing the spec by hand, so the same questions and checks apply.

**Findings.** A later stage reports a problem as a short Markdown file in `findings/` at the root of the solution folder, then stops. It holds the component it came from, if any; what was found, with a `path:line` citation in the work that found it; what it affects, such as `stakes`, a component's `owns` or `does-not`, a connection, a requirement, or whether a component should exist at all; and a suggested change, optionally. A finding sits outside `spec/`, so it names parts of the plan by [reference](references/solution-spec-format.md#references) from `spec/`, such as `solution-spec.components.billing-service.owns` or `requirements.remind.at-most-weekly`. A plan with a file in `findings/` isn't usable until you've dealt with it. Findings are working files, not part of the record, so the folder's `.gitignore` keeps them out of version control.

Run in a fresh session, because you'll read requirement files and the finder's session has to stay clear of cases.

1. **Read the spec, the finding and what it cites.** With no finding, the person tells you what to change. If `format` points at an older version of the format reference, read that version too, so you know what changed between them.
2. **Work out what it changes,** asking questions as in [Asking questions](#asking-questions). A finding is evidence, not a decision: the person decides, and you can recommend against it. In the area of a specialist that decides alone, the specialist decides instead, and if every item the change touches then comes out Skip, skip the wait in step 5 and tell the person what changed. A format update changes only what the new format requires. Anything else it tempts you to improve is a separate change to propose.
3. **Write the change.** Run `revising` first, and `revised` once the checks in step 4 pass (see step 9 above); the same goes for the renames and deletions on approval in step 6. Write the change to the spec, against the current format reference, with `format` and the schema comment updated, and to every requirement file it touches: a new requirement or integration gets a file with draft test cases, a changed statement gets its cases reworked to match, and a removed one's file goes.
   - If the solution folder is tracked by git, edit the files in place, add new ones under their final names and delete removed ones, so the person reviews the change as a diff. If any file you'll change or delete has uncommitted changes, first ask whether they'll commit or stash them or would rather you write drafts, because your edits would mix with theirs in the diff and undoing yours could lose theirs.
   - Otherwise write drafts. First copy in any file from [assets/solution-folder/scripts/](assets/solution-folder/scripts/) that has changed, because older statement scripts don't skip drafts. Then write `solution-spec.draft.yaml` beside the approved spec and each new or changed requirement as a `.draft.feature` sibling, such as `spec/requirements/remind/at-most-weekly.draft.feature`. Leave removed files in place until approval.
4. **Run the checks** against the changed spec and requirement files. A draft stands in for the file it sits beside, and a file the change removes doesn't count.
5. **Summarise and wait for approval.** Update `review/provenance.yaml` for the items the change touches. When a finding made you change an item, add which one to its entry: `because: { finding: <the file's name without .md>, package: <the component it came from> }`, whatever the entry's origin. The page shows it on the item, and the finding is deleted on approval, so nothing else says it afterwards. On an item you change again for another reason, replace or remove it. Then run the attention-rater again on the changed items and notes with the previous ratings from `review/attention.json`, and update `review/presentation.yaml` to match, in place or as `presentation.draft.yaml` the same way as the spec, with a note on each item the change touches, and render the review page again. Commit the records with `commit-records.mjs` (it leaves an in-place edit of the plan uncommitted, so the changes view still shows it). Point the person at the page's changes view (`?changes=draft`, or `?changes=uncommitted` for an in-place edit; see [What changed](references/presentation-format.md#what-changed)), so they review the difference rather than the whole plan. Then say in chat what changes and why, and what it knocks on to. That means components whose own specs may now be out of date, requirement files added, removed or with a changed statement, and anything already built that may break. Cases under a changed statement go back to draft, and those of a `high` requirement need review again before approval, as do the cases of one newly rated `high`. Point to the change: the `git diff` command plus any new files for an in-place edit, or the drafts' paths and the files to be removed. If the person edits a file themselves, read it again before going on.
6. **On approval,** if you wrote drafts, rename each over the file it sits beside, the presentation's included, and delete the files the change removes. Remove the notes approval has settled, but keep the person's entries in `review/answers.yaml` for anything still on the page (see the answers format), because deleting them shows those items as undecided again. Then copy in anything from [assets/solution-folder/](assets/solution-folder/) the folder is missing or that has changed, delete the finding, and run the requirement-file checks. Then commit the change together with its records, as [Review records](#review-records) says, with the reason for the revision in the message. A removed key is never reused.
7. **Report** which components need their specs revisited, so the finder knows where to pick up.

If the person rejects the change, undo it, and delete the finding, which makes the plan usable again. For an in-place edit, `git restore` the files you changed or deleted and delete the ones you added; otherwise delete the drafts. The provenance record and the ratings were committed before the review, so `git restore` won't put them back: take out what you added for the change, its `because` included, and any entry in `review/answers.yaml` about something the change added, and run `commit-records.mjs` again, so the records in git match the plan that stands. The finder carries on within the approved plan, or writes a new finding if it can't.

As with the first plan, the spec holds the result, not how it was reached. The reason for a revision lives in your summary, and in the commit if the folder is under version control.

## Review records

These files in `review/` are records, committed and kept after approval, because nothing can rebuild them:

- `review/provenance.yaml`: where each item came from, with the person's and the specialists' decisions.
- `review/attention.json`: the ratings, which a later rating starts from.
- `review/answers.yaml`: once you've applied and removed what was to apply, what's left is the person's verdicts on what is still on the page and their "cases reviewed" ticks, which later stages wait for. Losing it costs them the review again.
- the reviewer's ticks file, `review/ticks.yaml`, once the page writes the "cases reviewed" ticks there instead of in `answers.yaml`.

`review/presentation.yaml` is part of the plan and is committed with it. The rest of `review/` is working state and stays out of git, through the `.gitignore` you copy in from the assets: `questions.yaml`, `seen.yaml`, the generated page, and the server's and a revision's own files. So does `findings/`.

`node scripts/commit-records.mjs <solution folder>` commits the records and nothing else, whatever is changed or staged, so a plan edited in place still shows as an uncommitted diff. It runs the one shared commit script, the spec-component skill's `scripts/commit-records.mjs` as `--kind plan`, found through `--spec-component <folder>`, the `SPEC_COMPONENT_DIR` environment variable or, if neither is given, the `spec-component` folder beside this skill's own folder. If it can't find it, it says so and commits nothing. Run it:

- in step 9, once the rater has run and any specialist decision is recorded, before you start the review server;
- each time you apply the person's answers, and when they say they've reviewed the cases (step 11). The page only writes these files. You commit them;
- whenever you change a record outside a review.

**On approval,** of a first plan or a revision, commit the plan with its records in one commit: `spec/`, the files copied in from the assets, `review/presentation.yaml` and the records, with a message saying what was approved or why it changed.

It prints `COMMITTED`, `UNCHANGED` or `NO-HISTORY`, and an `IGNORED` line for a record the folder's ignore rules keep out (a folder set up by an older version of this skill ignores `answers.yaml`: add the lines the current asset `.gitignore` has and take out the ones it lacks, commit that file, and run it again). `NO-HISTORY` means the records can't be committed, and the line says why: the folder isn't in a git repository, its repository ignores `spec/`, or its ignore rules keep the records themselves out. Pass that on to the person once, in plain words: what has no history, and that nothing can bring it back. Don't create a repository or change its ignore rules to get round it. If it prints no such line or exits with an error, such as during a merge, nothing was committed: tell the person what it said and don't go on as if it had.

## Asking questions

Questions aren't a step. Ask as soon as an answer could change the breakdown, at any stage, and go back to an earlier step if it does.

- Ask one at a time, each with a recommendation, so answering is cheap.
- Only ask if the answer could change the breakdown. Everything else is noise, and it uses up the person's patience for the questions that matter.
- Ask about hard-to-reverse choices first.
- Look up facts you can check, such as what a tool supports, rather than asking or assuming.
- Don't guess at unfinished or contradictory parts of the request. Ask if the answer could change the breakdown, and otherwise list them as unresolved in the final report.
- Don't seek approval while an answer that could change the breakdown is missing, and don't pick a default for the person. Keep asking until they answer or explicitly call their answer a provisional decision.

| Stage | Typical question |
| --- | --- |
| Understanding the problem | "How much is this worth to you?" |
| Sorting the request | "This line stops mid-sentence. What did you mean?" |
| Drafting the breakdown | "Should this rule live in the service or in its caller?" |
| Looking for what exists | "This tool covers most of it but is paid. Adopt or build?" |
| Running the checks | "Nothing owns this requirement. Is it still needed?" |

## Constraints

When a request dictates part of the solution, follow it and build the breakdown on top of it. Don't reopen it as a design question.

First check that what the constraint refers to actually exists. "Use our framework" means something very different if the framework isn't built yet, so raise that early. It can change the whole plan.

You can still challenge a constraint when it looks like a bad fit: "You asked for a service, but a file would meet every requirement here. Do you want to keep the service?" Never override one quietly. The person decides, and the constraint is kept or changed to match.
