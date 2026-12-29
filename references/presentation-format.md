# Presentation format

A presentation is a YAML file that tells the review page how to walk a person through a plan. It's named `presentation.yaml` and sits in the `review/` folder of a [solution folder](solution-spec-format.md#the-solution-folder). The page itself, `review/index.html`, is generated from the spec, the requirement files and this file by `scripts/render-review.mjs` in the skill.

A person's review time is the scarcest thing in the whole process, and every line the page shows spends some of it. So the presentation's job is as much to say what can be skipped as to say what to read: it ranks everything by how much [attention](#attention) it deserves, and the page shows the minimum by default.

The presentation holds only what takes judgement: the order to read things in, which diagrams to draw, the notes a reviewer needs, and what deserves their attention. Everything else on the page comes from the spec and the requirement files. Never copy a statement, a purpose or an `owns` list into it; name the item by [reference](solution-spec-format.md#references) and the page shows it.

The presentation is part of the record: it's kept under version control and changes whenever the spec does, so its diff shows how the explanation of the plan moved with the plan. The page is generated, so it stays out of version control, and it shows test cases, so later stages must not read `review/`.

A revision outside version control drafts its changes as `presentation.draft.yaml` beside the file, and the renderer uses the draft when there is one.

## Top-level fields

| Field | Required | Holds |
| --- | --- | --- |
| `summary` | Yes | The plan in two or three sentences, for someone who reads nothing else |
| `story` | Yes | The sections, in reading order. See [Story](#story) |
| `notes` | No | What the reviewer has to weigh. See [Notes](#notes) |
| `attention` | No | Single lines of a component's `owns` or `does-not` to flag. Item levels come from `review/attention.json`. See [Attention](#attention) |
| `relies-on` | When the plan builds or changes a service, UI or workflow | Who runs each one's hosting, data and sign-in. See [Outside systems](#outside-systems) |
| `outside-names` | When the plan has such names | What each proper name in the plan is, when it isn't an external component's own name. See [Outside systems](#outside-systems) |

## Story

The story goes from the highest level down: the problem, then the whole shape in one diagram, then how a request moves through it, then each group of components, then what's out. Each section should make sense having read only the ones before it. Aim for five to nine sections.

Each section has a `title`, an optional `text` (a short paragraph) and a list of `blocks`. It can also have a `key`, in kebab-case and unique within the story, which the reviewer's [answers and questions](review-answers-format.md#addresses) use to point at it. Without one they use the title, so give a section a key before retitling it once a review has started.

Wherever the file holds prose (`summary`, a section's `text`, a `caption`, a note's `text` or `alternative`), two things are allowed inside it: `code` in backticks, and a reference in braces, such as `{solution-spec.components.billing-service}`. The page shows a braced reference as the item's name, linked to its entry, with a preview on hover. Name things this way instead of spelling their keys out, so the page can link them and a renamed key shows up as a broken reference. A note is named the same way, as `{note.<key>}` with its [key](#notes): the page shows its kind and first few words, linked to its first card, with that card as the preview.

A section doesn't have to cover everything. The page ends with a reference of every component, requirement, constraint and no-go, generated from the spec, and every name on the page links to its entry there. The page also lists any item the story never shows, so nothing is hidden by omission.

## Blocks

Each block has a `block` field naming its type. References are written from `spec/`, as in a finding: `solution-spec.components.billing-service`, `requirements.remind.at-most-weekly`.

| Block | Fields | Shows |
| --- | --- | --- |
| `facts` | `fields`: any of `problem`, `budget`, `stakes` | Those top-level fields of the spec |
| `map` | `layers`, optional `kind` (`states`), `subtitles`, `labels`, `arrows`, `groups`, `highlight`, `caption` | A diagram of components and their connections |
| `flow` | `steps`, optional `caption` | A sequence diagram of one path through the components |
| `decision` | `questions`, `outcomes`, optional `caption` | A decision chart: yes/no questions and what each answer leads to |
| `components` | `items` | A card per component: purpose, owns, does-not, why-separate, its requirements and its connections |
| `requirements` | `items` | Each requirement's statement, with its owners and cases a click away |
| `constraints` | optional `items` | Constraint statements; all of them if `items` is left out |
| `no-gos` | optional `items` | No-go statements; all of them if `items` is left out |
| `order` | `steps` | A build order |
| `notes` | optional `kinds`, `on`, `remaining` | The matching [notes](#notes), collected in one place |

### `map`

`layers` is a list of rows, top to bottom. All rows share one grid of equal columns, as many as the widest row needs. A row's cells fill the columns from the left, so a shorter row needs empty cells to sit anywhere else. Each cell of a row is one of:

- a component reference, which takes one column
- `{item: <reference>, span: <n>}`, a box `n` columns wide
- `~`, an empty cell
- a plain name, alone or as an `item`, for someone or something outside the plan that the picture needs, such as `caller` or `your handlers`

Every connection between two components on the map is drawn as an arrow from `from` to `to`. Where the two boxes overlap horizontally the arrow runs straight down, and otherwise it turns at right angles through the gaps between boxes. Arrows never cross a box.

Lay the map out the way you'd draw it on a whiteboard:

- **Put callers above what they call.**
- **Make a box as wide as what sits under or over it.** A core that four adapters call spans all four columns, so each arrow drops straight down. This does more for a map than anything else.
- **Put what everything calls in a column of its own at the side,** such as a token check or a logger, not in a row with the rest.
- **Leave cells empty** to line a box up under the one it belongs to.
- **Keep to about twelve boxes.** Draw the whole shape once, then smaller maps per group.

Other fields:

- `subtitles`: a map from a component reference or outside name to a few words shown under its name in the box, saying what it does in this picture. The spec's `purpose` is a sentence, which is too long for a box.
- `labels`: a map from a connection reference to a few words for its arrow, such as the call made or the route taken. Label the arrows the picture is about.
- `arrows`: extra arrows, each with `from`, `to` and an optional `label`, and `both: true` for a head at each end, for anything that involves an outside name. Connections between components always come from the spec, so an extra arrow between two components is reported and not drawn.
- `groups`: a list of groups, each with a `title` and `items`, components that sit side by side in one row. The map draws a frame around them. Where every member has a connection to the same component, or from it, and the arrows wouldn't be straight, the map draws one arrow to or from the frame in place of one per member.
- `highlight`: component references to emphasize; the rest are dimmed.
- `caption`: one sentence stating what the picture shows.

```yaml
- block: map
  layers:
    - [{item: solution-spec.components.send-reminders, span: 3}]
    - [solution-spec.components.billing-service,
       solution-spec.components.write-reminder,
       solution-spec.components.email-provider]
  subtitles:
    solution-spec.components.send-reminders: the weekly round
    solution-spec.components.write-reminder: wording only
  labels:
    solution-spec.connections.script-reads-billing: lists overdue
  caption: The script drives everything; nothing calls it.
```

### `flow`

`steps` is a list in time order. Each has `from`, `to` and `label`. `from` and `to` are component references, or a plain name for someone outside the plan, such as `caller` or `bookkeeper`. Lifelines appear in the order they're first mentioned. Use a flow where the order of calls matters, which a map can't show.

```yaml
- block: flow
  steps:
    - {from: bookkeeper, to: solution-spec.components.send-reminders,
       label: starts the weekly round}
    - {from: solution-spec.components.send-reminders,
       to: solution-spec.components.billing-service,
       label: lists overdue invoices}
  caption: One weekly round.
```

### `decision`

A decision chart, for a run of checks (what is asked before a call is let through, and how each check can fail) or for rules that branch. `questions` is a map from a key to a question: `ask`, the question in plain words, and `yes` and `no`, each the key of the question or outcome that answer leads to. The first question is where the chart starts. `outcomes` is a map from a key to a few plain words saying what happens. Keys are in kebab-case, start with a letter, and are never shown.

```yaml
- block: decision
  questions:
    paid: {ask: Is the invoice paid?, yes: nothing, no: late}
    late: {ask: Is it more than a week late?, yes: reminded, no: nothing}
    reminded: {ask: Was the client reminded in the last week?, yes: nothing, no: send}
  outcomes:
    nothing: Nothing is sent
    send: A reminder is sent
  caption: Who gets a reminder in the weekly round.
```

The page works out where everything goes: questions run down, and an outcome sits to the right of its question. Write each question so that the usual path is the one that carries on. An outcome several answers lead to is drawn once, with an arrow from each; give two outcomes of their own where the difference matters, such as two refusals that say different things. Put a text that holds a comma, or a colon and a space, in quotes. Every question needs both answers, and the chart can't loop: something that goes back to an earlier state is a [state diagram](#state-diagrams). Build it from the statements, not from the cases; an order of checks the statements don't settle goes in an `inferred` note. Keep to about ten questions, most of them in one run: a chart where both answers keep branching gets a column for nearly every outcome and has to be scrolled sideways, so split it into one chart per branch.

### State diagrams

For an entity with a status or lifecycle that the requirements constrain, which means which changes of state are allowed and which are not, show it as a `map` with `kind: states`, whose boxes are the states, written as plain names, with an extra arrow for each allowed transition. `kind: states` draws the states as solid boxes and gives the legend "can change to" in place of "calls", with no "outside the plan". Order the rows so the arrows run downwards: the starting state at the top and the final one at the bottom. Where two states can change either way, draw one arrow with `both: true`, which has a head at each end. Say in the caption who or what can cause a change and what never happens. Build it from the statements, not from the cases, and leave out a state or move only a draft case mentions. A transition the statements allow but no case covers goes in an `inferred` note.

### `order`

`steps` is a list, each with a `title`, a list of `components` and an optional `text`. The spec has no build-order field, so this is where an order the person asked for is shown. If the order is binding, it also has to be a constraint in the spec.

## Notes

A note is something the reviewer has to weigh that the spec doesn't hold: what a decision will mean for them, and what they could have instead. It isn't the story of how the decision was reached. Notes are the only free text in the file that carries substance, so keep each to a few sentences.

Approval settles some notes. Once a plan is approved, its `inferred` and `provisional` notes are removed, since the person has now confirmed them. So is an accepted `choice`, since the spec holds the result, and so is an `unresolved` note the person answered: if the answer binds later work it goes in the spec, and if it is only something to do later it goes in the summary. An `unresolved` note stays only if the person chose to approve with it still open and unanswered. `left-out` notes stay, so a later reader can see what was dropped on purpose, since the spec can't show it. A `choice` the person overruled is a change to the plan, not a note.

| Field | Required | Holds |
| --- | --- | --- |
| `key` | Yes | The note's name, in kebab-case and unique within the file, such as `no-monorepo`. The reviewer's [answers](review-answers-format.md) point at a note by it, so keep it when the note's text changes |
| `kind` | Yes | One of the kinds below |
| `title` | Yes | What the note is called everywhere on the page, in at most ten plain words. It says the decision itself, with the part that matters most to the person ("Exports run overnight, not on request"), or asks the question. Someone who reads only the titles should know what is being decided. Never the start of the text, cut off |
| `on` | No | A reference to the item it's about. Left out, the note is about the whole plan |
| `text` | Yes | The note. For a `choice`, one or two sentences: what happens, as the person would see it |
| `decided-in` | No | Only for an `unresolved` note whose question is being decided somewhere else, such as another component's review page: where, with a link if there is one. The page then shows no answer box, and the note should come out as Skip. The text says only what this plan assumes until then. Leave the note out if nothing here depends on the answer. If part of it can be decided here, write that part as its own note, without this field |
| `gets` | For `choice` | What it buys the person. See [Choices](#choices) |
| `costs` | For `choice` | What it costs the person, with how often and how much |
| `alternative` | For `choice` | The closest alternative: `text` (what would happen instead), and its own `gets` and `costs` |

Any other kind may have `gets`, `costs` and `alternative` too, all together. Give them to a `provisional` note that settles something the person will notice.

| Kind | Means |
| --- | --- |
| `choice` | A boundary that could reasonably go another way |
| `inferred` | Something the planner worked out rather than was told |
| `provisional` | A guess the planner went ahead on, or a decision made for now, to be confirmed |
| `unresolved` | A question nobody has answered |
| `left-out` | A part of the request that isn't in the plan |

`on` can name anything a reference can: one component or requirement, a whole section such as `solution-spec.components`, or the spec itself as `solution-spec`.

A decision is shown only once the reader has what they need to make it. So the page places a note on a component, requirement, constraint or no-go right after the block that first shows that item in full: its `components`, `requirements`, `constraints` or `no-gos` block, not a `map`, a `flow` or a `decision`. A note on a connection goes after the first `components` block that shows either end. Several notes after one block are grouped, high first. Notes on a section, a group, a top-level field or the spec aren't placed. The planner writes `notes` blocks only for those and for notes about the whole plan, or to bring a note up again later.

A note with `on` also shows as a marker beside that item wherever the page shows it, and opens in place. The exception is a note on a top-level field that a `notes` block in the same section as the `facts` collects: it shows there only, so it isn't on the page twice in a row. A `notes` block collects notes, filtered by `kinds`, by `on`, or both. A block's `on` matches notes on that item and on anything under it, so `on: solution-spec.components` collects the notes on every component. It leaves out a note already placed earlier, unless its `on` names that note's own target. With `remaining: true` it collects only the notes shown nowhere else: not placed, and not in an earlier `notes` block. Every note has to be placed or collected, or the page says which aren't.

### Choices

A choice is on the page so the person can decide it, and they decide by weighing what they get against what it costs them. Write it for someone who will live with the result and hasn't read the plan. After reading it they should be able to say what they are buying, what they pay, and what they'd have instead.

```yaml
- key: export-runs-overnight
  kind: choice
  on: solution-spec.components.export-invoices
  title: Exports run overnight, not on request
  text: The invoice export runs once a night, not when you ask for it.
  gets: The site stays fast during the day, whatever the export's size.
  costs: >
    An invoice you enter today isn't in the accounts until tomorrow
    morning. At month end that can hold you up by a day.
  alternative:
    text: A button that exports right away.
    gets: The accounts are up to date within about five minutes.
    costs: The site is slow for everyone for those five minutes.
```

- **Costs are what the person will run into:** what they have to do, wait for, pay or give up, how often, and how much. "You sign in again every hour" is a cost. "The session is short-lived" leaves them to work it out. Look for the cost that would make them say no, and put it first. If you don't know the number, find it out, or say it's a guess.
- **The alternative is said in the same terms,** so the two can be compared line by line. If something is a cost of one and not of the other, both sides show it.
- **Every name is explained where it's used.** The plan's words for its parts ("the host", "a surface", "the runner") mean nothing on their own, so say what the thing does: "the web server that every API runs in". Say "logs" as what is written down and when. A cost that takes something away ("no longer safe without the host") says what the person could do before, and whether anything does it today: losing an option nobody uses is a small cost, and has to read like one.
- **Nothing about how the choice came about.** Leave out which finding or review it came from, what was refused on the way, and what it changes in the plan or the specs. That belongs in the note's entry in `review/provenance.yaml`. If a refused option is the real alternative, it goes in `alternative`. If accepting means more work or a later start, say that as a cost, in days or in what waits.

The page checks what a script can: every part is there and short, no finding numbers, reviews or plan changes, no "regularly" without how often, and nothing that runs out without after how long. It can't see a cost you left out, so the attention-rater looks for that.

Write a note only when the person could reasonably decide differently, or would be surprised later not to have been told. An inference nobody would question isn't worth a note.

## Attention

Every reviewable item has an attention level. Item levels come from the ratings file, `review/attention.json`, written by the attention-rater skill (see its SKILL.md), not from this presentation. The page says Look, Maybe and Skip (the ratings file says `review`, `maybe` and `skip`); in its markup and in line flags they are `high`, normal and `low`. Skip is the default: an item is only shown at a higher level because the rater found a reason. An item with no rating (the rater hasn't run yet, or the item was added since) shows at normal with no level pill. Each rated item shows a level pill and a popup with the factors behind it. The reviewer can correct "already decided", impact and reviewer leverage there, and the item is re-rated with the rater's rule. Notes are rated too, under `notes.<key>`. A `level` written on a note is used only until the rater has rated it, and is reported.

The `attention` list holds only single-line flags. They emphasise one line inside a component, not an item level:

```yaml
attention:
  - on: solution-spec.components.billing-service.does-not
    item: send anything to a client
    level: high
    why: Whoever sends has to be someone else.
```

One line of a component's `owns` or `does-not` can be flagged without rating the component. An entry has `on`, a reference ending in `owns` or `does-not`, and `item`. An entry without `item` is not valid: a hand-set item level would bypass the rater's rule and the calibration log.

`item` is the line's exact text. The level is `high` or `low`, never `normal`. A line that no longer matches is reported, since it was probably reworded, and so is a line given two entries; one rated both `high` and `low` shows as `high`.

A `high` line needs `why`. The page marks it on the component's card and its reference entry, shows it without the card being opened, and lists it in the strip under its component. Flag a line when the ownership is surprising, or when a `does-not` decides who else must do something. Each flagged line counts as a high item below.

A `low` line is a routine one, and `why` is optional. It keeps its place in the list, dimmed, and is read out as routine; it is never hidden or folded, in any view. A `why` shows only as the line's tooltip. A low line isn't in the strip, doesn't count towards the share rated high, and doesn't change the component's level or folding. Don't try to rate every line.

| Level (rating) | When | The page |
| --- | --- | --- |
| `high` (Look) | Getting it wrong is costly at these stakes, it's hard to reverse (a boundary, a contract, who owns data), you guessed with little to go on, or it's at odds with something the person said | Marks it, lists it first in a strip at the top, and shows its statement or purpose with the reason; its details and cases are still a click away |
| normal (Maybe) | Everything else | Shows one line, with the rest a click away. A note is short already, so it's shown whole |
| `low` (Skip) | It's conventional, cheap to change later, or follows mechanically from something already reviewed, and nobody would overrule it | Folds it into a count, such as "12 routine items", that opens on demand |

A requirement rated `high` also asks the person to review its cases; no other cases are reviewed up front. If a requirement where a case wrong in the lenient direction, which passes silently, would be serious (isolation or access control, say) isn't rated `high`, say so in a note, unless the security specialist, deciding alone, has decided it: a test specialist checks those cases, and the person is asked only if the specialists can't settle them.

Skip is the default, and each Skip is review time handed back. Hidden never means absent: the page says how many items it has folded away and where, the reference at the end is always complete, and one control shows everything.

## Outside systems

A hosted system the plan relies on is easy to leave out, above all when a reused component sets it up and the plan only says it "sets up hosting, database and sign-in". Two fields make the plan answer for them. `scripts/outside-systems.mjs` checks both.

`relies-on` covers each `service`, `ui` and `workflow` with `action: build` or `modify`, by its key:

```yaml
relies-on:
  room-booking-service:
    hosting: solution-spec.components.container-host
    data: solution-spec.components.hosted-database
    sign-in: none
```

| Value | Means |
| --- | --- |
| a reference to an `external` component | It runs this, and a connection goes from this component to it |
| `ourselves` | It's on a machine we run, with nobody else's service |
| `none` | There is no such thing, such as a page that keeps no data |
| `undecided` | Nothing in the plan settles it, so the component's own spec will. A plan that uses a component which settles it isn't undecided |

For a mobile app, `hosting` is each app store it's installed from and whatever delivers its notifications, each an `external` component like any other. Data it keeps only on the person's phone is `none`.

Give a list when more than one runs it, such as a hosted database and a hosted file store. A component of ours is never an answer: if a reused setup script puts the data in a hosted database, the answer is the database.

`outside-names` covers names. Every proper name in the spec, the requirement statements and this file has to be an `external` component, matched by its key or `location`, or be accounted for here. No-gos, `left-out` notes and test cases aren't read.

```yaml
outside-names:
  MCP: standard
  Claude Code: client
  Postgres: solution-spec.components.hosted-database
```

| Value | The name is |
| --- | --- |
| a reference to an `external` component | Another name for that component |
| `standard` | A protocol, format or language |
| `library` | Code that runs inside our components, or a tool used to build them |
| `client` | An app people already have and reach the solution from |
| `ours` | Something this solution or its owner defines or runs, such as a role. An account or a project in someone else's system isn't |
| `not-a-system` | A person, a place, a title |

There is no value for a system someone else runs that keeps the solution's data, signs its users in or runs its code, whoever sets it up: that is a missing component. The page's check results show the `relies-on` answers and anything wrong with either field. The `outside-names` answers aren't shown, so only the independent agent in step 8 of the skill's flow reads those.

## What changed

After a revision, the page can show what's different from an earlier state of the plan, in the plan's terms: items added, removed or changed, a statement's old and new wording, cases gained, lost or changed, notes and story parts. It's off until asked for. The **Changes** control in the contents sidebar (the menu, on a phone) lists the sources the folder has, and the choice goes in the URL as `?changes=<source>`:

| Source | Compares | Offered when |
| --- | --- | --- |
| `draft` | The approved files with the drafts beside them (`solution-spec.draft.yaml`, `*.draft.feature`, `presentation.draft.yaml`) | A draft sits beside its approved file. Listed first, as the default |
| `uncommitted` | `HEAD` with the working tree | The folder is in git and has changes under `spec/` or in the presentation |
| `last-commit` | `HEAD~1` with `HEAD` | `HEAD~1` exists |
| `since-pull` | `ORIG_HEAD` with `HEAD` | `ORIG_HEAD` exists, as after a pull or merge |
| `git:<ref>` or `git:<a>..<b>` | That commit with the working tree, or `a` with `b` | The folder is in git; typed in the control's box |

The read-only export takes the same sources: `node scripts/render-review.mjs <solution folder> --diff <source>`. Cases are matched by title where they have one, else by content, and the page says which. A key that disappears while a very similar one appears is reported as possibly renamed, not paired.

A list at the top names every change, each with its kind and a one-line reason; what was removed is listed only there. Each added or changed item is tagged on its own entry (a changed section, block or summary on itself), and a changed tag opens what changed beside it; a requirement whose cases changed opens on them, with each changed case row by row and the unchanged ones folded away. Maps that showed a removed box or arrow are drawn again with it in. A removed note is **settled**, not a change to weigh, if `answers.yaml` has it accepted, or it was `inferred` or `provisional` with no verdict there and no look of a rename. Settled notes get no row and no tag.

## Checks

The renderer reports these and still writes the page:

- A reference that doesn't resolve.
- A connection between two components on a map whose arrow would point upwards, which usually means the rows are in the wrong order.
- An extra arrow between two components, a group with another box between its members, or a group whose merged arrows carry different labels.
- A decision chart with an answer that is missing or leads to nothing in it, a question whose answers both lead to the same place, a loop, or a question or outcome no answer leads to.
- An `attention` entry that covers no component, requirement, constraint or no-go.
- A note that is neither placed after its item nor collected by a `notes` block.
- A note with no `key`, or with the same `key` as another; a section `key` that isn't kebab-case or is used twice.
- A `high` attention entry with no `why`.
- A component, requirement, constraint or no-go that the story never shows.
- A service, UI or workflow the plan builds or changes that `relies-on` doesn't fully answer for.
- A proper name that is neither an `external` component nor in `outside-names`. An approved plan with no `relies-on` or no `outside-names` gets what's missing in one line each.
- An `external` component with no connection to it, or on no `map` when the story has one.
