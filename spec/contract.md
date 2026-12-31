<!-- format: https://github.com/clarabstract/spec-component/blob/v0.3/references/skill.md -->
# solution-planner

Turns a problem or a feature request into an approved plan of
components, kept in a folder of its own, and makes every later change
to that plan. It works with a person, called the reviewer here, who
approves what it writes. The ratings named here are attention-rater's:
Look, Maybe or Skip, by how much an item needs the reviewer. The skill
needs web search, a way to run other agents, the attention-rater
skill, and a Node.js that review-viewer supports (22.22.2 or later in
version 22, 24.15 or later in 24, or 26 on), with `npm install` run
once in `scripts/`.

Commands under `scripts/` that no item here names, and options of a
named one that its item leaves out, are the skill's own, and can
change without notice. `<skill>` is this skill's folder, and
`<folder>` a plan's folder.

## Arguments

They are given in words, except the variables, which are read from the
environment.

| Name | Required | Meaning | Serves |
| --- | --- | --- | --- |
| `request` | no | What to plan: a problem or a feature, however rough. With nothing to plan, change or settle, the skill asks for the problem before it reads anything | @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution") |
| `folder` | no | The plan's folder. For a new plan it has to be new or empty; if it isn't, the skill asks for another, and if none is given it asks which to use. For a change it is the folder of the approved plan | @spec(partly: "spec-pipeline:requirements.plan.usable-alone") @spec(partly: "spec-pipeline:requirements.integrations.wrong-plan-gets-fixed") |
| `change` | no | What to change in an approved plan: a file in the folder's `findings/`, or the person's own words. A finding is Markdown, and says which component it came from, if any, what was found with a `path:line` citation, which parts of the plan it affects by reference, and optionally a suggested change | @spec(partly: "spec-pipeline:requirements.integrations.wrong-plan-gets-fixed") |
| `failed-case` | no | A test case that a built component failed, with what happened. Whoever ran it hands it over, never whoever built the component | @spec(partly: "spec-pipeline:requirements.test-cases.person-settles-failures") @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders") |
| `reviewer` | no | Whose review it is: a name, and the folder that holds the reviewers' profiles. If not given, they come from `REVIEWER` and `REVIEWERS_ROOT`, then from the settings the review page saves. If none has them, the person is asked once | @spec(partly: "spec-pipeline:requirements.setup.any-computer") |
| `REVIEWER` | no | The reviewer's name, such as `dana` | @spec(partly: "spec-pipeline:requirements.setup.any-computer") |
| `REVIEWERS_ROOT` | no | The folder that holds one folder per reviewer, with their profile | @spec(partly: "spec-pipeline:requirements.setup.any-computer") |
| `ATTENTION_RATER_DIR` | no | The attention-rater skill's folder. Left out, it is the `attention-rater` folder beside this skill's own | @spec(partly: "spec-pipeline:requirements.setup.any-computer") |

## Outputs

Paths are inside the plan's folder, unless one says otherwise.

- `plan`: `spec/solution-spec.yaml`, in the [solution spec
  format](https://github.com/clarabstract/solution-planner/blob/v0.8/references/solution-spec-format.md).
  It holds the components, what each owns and doesn't do, its
  requirements, who calls whom, the constraints and what is out. Until
  a new plan is approved it is `spec/solution-spec.draft.yaml`. There
  is [an
  example](https://github.com/clarabstract/solution-planner/blob/v0.8/references/example-solution-spec.yaml).
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")
  @spec(partly: "spec-pipeline:requirements.approve.before-next-stage")
- `requirement-files`: `spec/requirements/<activity>/<name>.feature`,
  one for each requirement, with its statement and its test cases, as
  the format says under [Requirement
  files](https://github.com/clarabstract/solution-planner/blob/v0.8/references/solution-spec-format.md#requirement-files).
  For a new plan they are `<name>.draft.feature` until approval, with
  the statement and no case. Only the planner, the person, whoever
  runs the cases, the test specialist, the agent that steps back when
  it isn't satisfied, and an agent that checks a change to the plan
  are to open them.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
  @spec(partly: "spec-pipeline:requirements.approve.before-next-stage")
- `statements`: the wording of the requirements and never a case, as
  `<activity>.<name>: <statement>` lines. `list-statements` below
  prints it, and it is described with the [folder's
  scripts](https://github.com/clarabstract/solution-planner/blob/v0.8/references/solution-spec-format.md#keeping-cases-out-of-later-work).
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
- `slice`: one component's part of the plan, written into that
  component's package as `spec/plan/<solution>/`, in the format under
  [Slices](https://github.com/clarabstract/solution-planner/blob/v0.8/references/solution-spec-format.md#slices).
  `write-slice` below writes it.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")
- `presentation`: `review/presentation.yaml`, in the [presentation
  format](https://github.com/clarabstract/solution-planner/blob/v0.8/references/presentation-format.md):
  how the plan is explained to the reviewer, and the notes on what
  they have to weigh. In a change made outside git it is
  `presentation.draft.yaml` until approval.
  @spec(partly: "spec-pipeline:requirements.review.choices-comparable")
  @spec(partly: "spec-pipeline:requirements.plan.outside-systems-listed")
- `answers`: `review/answers.yaml`, the reviewer's verdicts and
  comments with what was done about each, and `review/ticks.yaml`, the
  requirements whose cases they have read, both in the [review answers
  format](https://github.com/clarabstract/solution-planner/blob/v0.8/references/review-answers-format.md).
  The review page writes them; the skill adds what was done, and takes
  out an answer it has applied once the reviewer has seen that.
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
- `provenance`: `review/provenance.yaml`, in the [provenance
  format](https://github.com/clarabstract/attention-rater/blob/v0.4/references/provenance-format.md):
  where each item and note of the plan came from, and what was decided
  about it by whom.
  @spec(partly: "spec-pipeline:requirements.review.origin-shown")
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
- `folder-guards`: `AGENTS.md`, `.ignore`, `.gitignore`,
  `spec/requirements/AGENTS.md` and `scripts/`. `.gitignore` is added
  with the first draft, so that findings and open weaknesses stay out
  of git from the start, and the rest on approval. They tell agents to
  leave the plan to this skill and its cases unread, and hold the
  commands for reading it without them, as [listed in the
  format](https://github.com/clarabstract/solution-planner/blob/v0.8/references/solution-spec-format.md#keeping-cases-out-of-later-work).
  They stop no command from opening a case.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")

## Calls

None

## Promises

What it does with the person:

- `plans-and-stops`: it ends with a plan that later work can start
  from without the conversation. It writes no component's contract,
  tests or code, and starts no later stage. Nothing after planning has
  to be installed or run.
  @spec(spec-pipeline:requirements.plan.usable-alone)
- `stops-without-web-search`: without web search it stops and says so,
  because it could neither look for existing tools nor confirm that
  one it names exists.
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")
- `sorts-the-whole-request`: every part of the request ends up as a
  requirement, a constraint or something out of the plan, is asked
  about, or is left out. What is left out is shown to the reviewer.
  Every requirement belongs to at least one component.
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")
- `asks-together`: it asks everything it can at once, in one numbered
  list, each question with the answer it suggests. It holds back only
  a question that depends on another's answer. It asks only what could
  change the plan.
  @spec(partly: "spec-pipeline:requirements.review.questions-together")
- `guesses-only-when-safe`: when being wrong would cost little to put
  right and it is fairly sure, it goes ahead on its suggested answer,
  marks the item as a guess on the review page, and replaces it if the
  person answers later. A question about where one part ends and
  another begins, what is stored, or what a request that contradicts
  itself means is recorded as the skill's own choice and rated like
  any other item. Rated Look, it waits for the person, with what
  depends on it. Rated Maybe or Skip, it goes ahead, and the person is
  told which did. Who may see or do what is for the security
  specialist when the reviewer's profile names one that decides alone,
  and otherwise for the person. What the plan does for people, how
  they use it and how it is designed are always the person's to
  decide, which raises the rating of a question that touches them.
  Whatever waits, the rest carries on.
  @spec(partly: "spec-pipeline:requirements.review.waits-only-where-needed")
- `explains-on-a-page`: the reviewer decides on a web page made from
  the plan's files, and gets its address. They can accept, overrule,
  comment, ask questions there and say when they are done. If a page
  can't be kept running, they get a read-only file and answer in chat.
  The skill never writes a verdict for them.
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
  @spec(partly: "spec-pipeline:requirements.review.origin-shown")
- `splits-are-choices`: every split between parts that is hard to
  undo, or could reasonably have gone another way, is a note of kind
  `choice` in `review/presentation.yaml` before the plan is approved,
  whatever its rating.
  @spec(spec-pipeline:requirements.plan.boundaries-put-to-reviewer)
- `choices-comparable`: each choice says what the reviewer gets, what
  it costs them, with how often and how much, and the same for the
  closest alternative. The words need no knowledge of the plan. Where
  there is no real alternative, it says so instead of making one up.
  @spec(partly: "spec-pipeline:requirements.review.choices-comparable")
- `lists-outside-systems`: before the reviewer approves, every system
  someone else runs that the solution will rely on is a component of
  the plan with `action: external`, with a connection from each
  component that talks to it. That includes one that comes along with
  something reused. An agent that didn't write the plan has looked for
  missing ones.
  @spec(spec-pipeline:requirements.plan.outside-systems-listed)
- `shows-origin`: the `provenance` file has an entry for each item and
  note of the plan, written when the item is. It tells apart what the
  reviewer decided, with their words and the day, what the skill added
  to that, what it decided alone, and what a specialist decided. The
  page shows it on the item.
  @spec(partly: "spec-pipeline:requirements.review.origin-shown")
- `waits-for-approval`: a plan, or a change to one, takes effect only
  when the person approves it, on the page or in chat. Until then a
  new plan has only the draft names above, with no test case. A change
  to an approved plan waits only while something in it is rated Look.
  Otherwise it goes ahead once its review is finished, every finding
  is settled, all of it is rated, and nothing in it waits for a
  specialist or for the person's yes to a security change. The person
  is told, the commit says that they haven't approved it, and what is
  rated Maybe stays on the page for them to decide, as do the changed
  cases that they review, which then hold nothing up. What a waiting
  change touches, and what relies on it, is held back meanwhile.
  @spec(partly: "spec-pipeline:requirements.approve.before-next-stage")
  @spec(partly: "spec-pipeline:requirements.review.security-goes-to-specialist")
- `asks-for-case-review`: after approval it asks the reviewer to read
  the test cases of each requirement rated Look, except those that
  `security-cases-checked` covers, and to add any that are missing.
  Their tick counts only for the wording and cases as they were then.
  All other cases stay unreviewed drafts.
  @spec(partly: "spec-pipeline:requirements.approve.before-next-stage")
- `says-when-ready`: it reports the plan as ready for later work only
  when it is approved, each case review it asked for is ticked as the
  cases are now, but for those of a change that went ahead, and
  `unchecked-cases` below prints `NONE LEFT`. It tells the person to
  start later work in a new session.
  @spec(partly: "spec-pipeline:requirements.approve.before-next-stage")
  @spec(partly: "spec-pipeline:requirements.test-cases.security-cases-checked")
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
- `keeps-decisions`: the reviewer's answers and ticks, where each item
  came from, the ratings and the list of small problems left are
  committed in the plan's repository, before a review starts, each
  time answers are applied and on approval, without anything else that
  is changed or staged. The repository can be public, so what they say
  about something an open finding names is held: git keeps the last
  committed version of it until the finding is settled, as
  `reviewed-by-another-agent` says for those of the plan's review.
  That covers notes on the item, and whatever gives its reference.
  What the reviewer writes on the page is held as well, until the
  skill has recorded what was done about it. A weakness that an answer
  or a specialist's decision describes, and that the plan doesn't fix
  yet, is recorded as open before the commit. While any finding is
  open, or when nothing says that the plan was reviewed, all other new
  words are committed only once an agent that didn't write them has
  read them for a weakness that is still there. What it isn't sure
  about stays out, also once every finding is settled, until the plan
  has fixed it or such an agent finds no weakness in it. The reviewer
  is never asked to read them, and is told what is held. This is an
  agent's check, not a guarantee: what it misses stays in git for
  good. The plan's own files and the commit messages don't get this
  reading. If the records can't be committed, because the folder isn't
  in git or its rules keep them out, the person is told what has no
  history.
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
- `name-is-final`: the plan has a name in kebab-case, which other
  repositories use to refer to its items, as in
  `<name>:requirements.<activity>.<requirement>`. The person gives it,
  or approves the one the skill proposes, and it never changes after
  approval.
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")

How the plan is checked:

- `reviewed-by-another-agent`: an agent that didn't write the plan
  reviews it before it is rated and before the reviewer sees it, on a
  different model from the author's when one is available. No review
  here, a specialist's included, covers a component that another
  project owns, only how this plan uses it. The one exception to
  reviewing first is a question that much of the plan depends on,
  about where a part ends, what is stored or what a contradiction
  means: it can be rated and put to the reviewer before there is a
  whole plan to review, and the answer is reviewed with the plan. The
  agent writes what it found to `review/findings.yaml`, in
  [spec-reviewer's findings
  format](https://github.com/clarabstract/spec-reviewer/blob/v0.1/docs/findings-format.md),
  which git ignores, with an empty list when it found nothing. So no
  file, or one without the day of the review, means that no review was
  done, and one that lists something under `not-checked` that it isn't
  finished: that holds things back as an open finding does. The skill
  marks what it did about each finding there, but its own mark settles
  none: a finding is settled when the next review no longer lists it,
  or, once marked `fixed` or `moot`, when the reviewer or a specialist
  who decides alone has decided on it. An agent that wrote neither the
  plan nor the mark can confirm the mark too, against the plan as it
  is now. Rewording the finding, or a later review that lists it,
  undoes either. The agent that rates the plan's items, and a
  specialist who decides alone, are also agents that didn't write the
  plan, on a different model from its author's when one is available.
  Neither can choose its own model, so the skill names one when it
  starts them, and tells whoever else starts the specialist which
  model the plan was written on.
  @spec(partly: "spec-pipeline:requirements.review.independent-of-author")
- `review-ends`: a plan gets one review of the whole and, unless the
  fixes only made the wording clearer, one follow-up of what changed.
  There is another only when the last fixes were for a problem of
  medium severity or more, or changed what people get, what is stored
  or who can do what, three in all at most before it steps back: when
  a fourth would be needed, one independent agent, on the strongest
  model available and not the author's if there is a choice, gets each
  round's findings and what was done about them. It says whether the
  reviews go in a circle or need only a few more, three at most, and
  the cheapest way to finish the plan well. The skill does that
  without asking the person. Nothing follows those rounds. They are
  asked only when the cause is theirs to decide, or when a problem of
  medium severity or more is still open afterwards. Nothing about who
  can see or do what, or about lost data, is left open to get a plan
  through, and no decision of theirs or a specialist's is overturned.
  A review after that reads only what changed. The summary names each
  fix taken as only wording. A change to a plan is reviewed the same
  way, without the rest of the plan. Small changes made at the same
  time share one review, and a big or risky one is reviewed alone
  first.
  @spec(partly: "spec-pipeline:requirements.review.rounds-end")
- `small-problems-wait`: a problem of low severity that isn't quick to
  fix can be left. It holds nothing up, is kept in
  `review/logged-findings.yaml`, which is committed as
  `keeps-decisions` says, and is offered to the person once, in one
  list. One that touches who can see or do what, or could lose data,
  is never left. A weakness that is still open is kept in
  `review/open-weaknesses.yaml` instead, which git ignores.
  @spec(partly: "spec-pipeline:requirements.review.rounds-end")
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
- `specialist-decides`: an item that the ratings send to a specialist
  goes to that specialist before the reviewer. The skill gives whoever
  runs it the items by reference, and records the decision, why and
  what was checked once it is given them. With nobody else to run it,
  the skill does. The specialist works on copies without a test case,
  and never in the plan's folder. If the reviewer's profile says it
  decides alone, the reviewer isn't asked about the item. They are
  when it hands one back, whole or in part. Then a part that it
  decided is shown to them as settled, and only their own words settle
  the rest. Nothing it says replaces their own decision.
  @spec(partly: "spec-pipeline:requirements.review.security-goes-to-specialist")
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
- `security-cases-checked`: the cases of every requirement that the
  security specialist decided or agreed with are checked before later
  work starts, by an agent that didn't write the plan, the cases or
  the component, and isn't that specialist. In a requirement that the
  reviewer decided too, what follows from their words is theirs to
  settle, and their words win over the specialist's. All of it is
  theirs when the record doesn't say what the specialist decided. The
  skill corrects what it finds weak, and has it look at most three
  times. The second and third look read only the cases corrected since
  the last one, and their statements. When cases are still weak then,
  it steps back as in `review-ends`, with an agent that may see cases,
  and a few more looks can follow. Those still weak after that go back
  to that specialist, by name only, to reword it or hand it to the
  person. The person is asked about cases only when that happens, or
  when their profile doesn't leave those cases to a test specialist:
  then what the check finds goes to them, or that it found nothing,
  and the record quotes what they said.
  @spec(partly: "spec-pipeline:requirements.test-cases.security-cases-checked")
- `learns-from-mistakes`: a rating the reviewer corrected, and a
  mistake found in something rated below Look, whether by a finding or
  by a failed case, are written to that reviewer's calibration log
  with attention-rater's own command, and never with a case's text.
  @spec(partly: "spec-pipeline:requirements.review.ratings-learn")

What happens after approval:

- `holds-back-what-it-touches`: before settling a finding, it says
  which components the finding holds back: those it touches, and those
  that rely on them, directly or through another. All others carry on.
  A finding that names no component holds everyone back until the
  skill has said which it touches.
  @spec(partly: "spec-pipeline:requirements.integrations.wrong-plan-gets-fixed")
- `settles-findings`: the person decides on a finding, with a
  recommendation that can be against it. In the area of a specialist
  who decides alone, the specialist does. Once the change is approved,
  or turned down and undone, the finding's file is deleted.
  @spec(partly: "spec-pipeline:requirements.integrations.wrong-plan-gets-fixed")
  @spec(partly: "spec-pipeline:requirements.review.security-goes-to-specialist")
- `changes-in-place`: when the folder is in git, a change is made in
  the plan's own files, uncommitted until it is approved or goes ahead
  as `waits-for-approval` says, after asking about any uncommitted
  work in them. Otherwise it is written as drafts beside them. So
  files in a folder in git can hold a change nobody has approved,
  until it is committed. A committed one can have gone ahead without
  them, and its message says so. `write-slice` and `list-statements`
  leave a change that is still waiting out. A key taken out is never
  used again.
  @spec(partly: "spec-pipeline:requirements.integrations.wrong-plan-gets-fixed")
- `reports-what-a-change-touches`: after a change it says which
  components need their contracts looked at again, which were held
  back and can start now, and whose slices have to be written again
  first. It names none that can start until `unchecked-cases` prints
  `NONE LEFT`.
  @spec(partly: "spec-pipeline:requirements.integrations.wrong-plan-gets-fixed")
  @spec(partly: "spec-pipeline:requirements.test-cases.security-cases-checked")
- `answers-later-stages`: whoever runs the later stages can ask for a
  table of an approved plan's components, one line each: key, kind,
  action, location and what it calls, and for a service the tool that
  deploys it and the clients that will use it, where the plan names
  them. They can also ask it to bring the files in `folder-guards` up
  to its current version, `scripts/` included. Neither changes the
  plan or shows a case.
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
- `settles-failed-cases`: for a failed case the person decides whether
  the case, the statement or the code is wrong, or the test code that
  runs the case. They are shown the case, the statement and what
  happened, with a recommendation. If the security specialist decided
  the requirement or agreed with it, and the reviewer's profile leaves
  those cases to a test specialist, the specialists settle it, and the
  person is told which of them was wrong. A case that follows from a
  part the person decided is theirs to settle. That the code was found
  wrong is kept in `review/open-weaknesses.yaml` until the requirement
  passes, and if the same requirement fails again meanwhile, the
  person decides. A wrong case or statement becomes a change to the
  plan. When the code is wrong, the report says only which requirement
  isn't met and how the outcome differs from its statement.
  @spec(partly: "spec-pipeline:requirements.test-cases.person-settles-failures")
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
- `keeps-cases-hidden`: it never puts a case in a slice, in a report
  to whoever specifies or builds a component, or in a question to a
  specialist who decides requirements. In the plan's folder, cases are
  only under `spec/requirements/` and `review/`, in the tests that run
  them under `acceptance/`, and, while `write-slice` runs, in a
  `.committed.<number>` folder that it deletes. Only the person, the
  test specialist, the agent that steps back when it isn't satisfied,
  whoever ran a failed case, and an agent that checks a change to the
  plan or its records are shown one, and none of those agents
  specifies, builds or security-reviews a component. This is a rule,
  not a barrier: nothing stops a command from opening them.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")

Work with nobody there:

- `unattended-is-a-workflow`: a job that starts by itself, does its
  work and ends with nobody there to see it fail is a component of
  kind `workflow`, whatever starts it. A scheduled script the plan
  uses unchanged can stay a `script`.
  @spec(partly: "spec-pipeline:requirements.integrations.workflow-in-service")
  @spec(partly: "spec-pipeline:requirements.workflows.starts-when-promised")
- `says-where-it-runs`: each workflow the plan builds or changes has a
  `runs-on` that says where it runs, not which program starts it. The
  plan names no engine unless the request demands one.
  @spec(partly: "spec-pipeline:requirements.workflows.runs-anywhere")
  @spec(partly: "spec-pipeline:requirements.integrations.workflow-in-service")
- `plans-missed-and-half-done-runs`: the person is asked what a missed
  run and a half-done run of each workflow should lead to, with a
  suggestion for each, and the answers are requirements on that
  workflow.
  @spec(partly: "spec-pipeline:requirements.workflows.starts-when-promised")
  @spec(partly: "spec-pipeline:requirements.workflows.safe-to-repeat")

What its commands do:

- `list-statements`: `sh
  <folder>/scripts/list-requirement-statements.sh` prints the
  statements of the approved requirements, and skips drafts.
  `--component <key>` limits them to one component's. On Windows it is
  `list-requirement-statements.ps1`, with `-Component`. It needs
  nothing installed, except git when the folder is in a git
  repository. A requirement it can't read is named on stderr, without
  quoting it, and left out. When the plan is committed in git and its
  approved files have uncommitted changes, which may not be approved,
  it prints the plan as last committed, and a note on stderr says so.
  If git can't read the repository, it prints nothing. If the plan's
  folder isn't in the last commit, it prints what is on disk, and a
  note says that. It exits 0 when every statement asked for was
  printed, 2 when called wrongly, an option it doesn't know or an
  empty key included, and 1 otherwise.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
  @spec(partly: "spec-pipeline:requirements.setup.any-computer")
- `write-slice`: `sh <folder>/scripts/slice-component.sh <component
  key> <package folder>` writes the slice, in place of any older one
  of this plan, and points the plan's line in the package's
  `spec-locations.yaml` at it. On Windows it is `slice-component.ps1`.
  It needs nothing installed, except git when the folder is in a git
  repository, reads only the approved files by name, never a draft,
  and prints `Wrote <slice folder>`. It exits 0 when it wrote the
  slice, and not 0 otherwise. A component the plan doesn't have, a
  package folder that doesn't exist or is inside the plan's folder, or
  a statement it can't read is refused, and an older slice stays as it
  was. When the plan is committed in git and its approved files have
  uncommitted changes, which may not be approved, the slice holds the
  plan as last committed, and a note on stderr says so. If git can't
  read the repository, no slice is written. If the plan's folder isn't
  in the last commit, the slice holds what is on disk, and a note says
  that.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
  @spec(partly: "spec-pipeline:requirements.integrations.problem-to-working-solution")
  @spec(partly: "spec-pipeline:requirements.setup.any-computer")
- `print-statements`: `node <skill>/scripts/print-statements.mjs
  <folder>` prints the wording of every requirement the plan lists,
  drafts included, as YAML keyed by activity and then name, for a
  specialist's copies. If a requirement has no statement it can read,
  or its statement has a line that starts as a step or a case does, it
  prints none, names the requirement on stderr without quoting it, and
  exits 1. A case written as ordinary prose isn't noticed. It exits 0
  when it printed them, and 2 when called wrongly.
  @spec(partly: "spec-pipeline:requirements.test-cases.hidden-from-builders")
  @spec(partly: "spec-pipeline:requirements.review.security-goes-to-specialist")
- `unchecked-cases`: `node <skill>/scripts/unchecked-cases.mjs
  <folder>` lists on stdout, by name, each requirement the security
  specialist decided or agreed with whose cases haven't been checked
  as they are now, one that the reviewer decided too included, when
  the record keeps what the specialist decided, and anything that
  could hide one. A check counts only when it is recorded as made by
  the reviewer, by that word or their name and nothing else, with a
  quote of what they said, or by a specialist that the reviewer's
  profile names, other than the one that decided the requirement. The
  security specialist is known by the word "security" in its name.
  With none it prints a line starting `NONE LEFT`; printing nothing
  means that it didn't run. It exits 0 with none left, 1 with some,
  and 2 when it is called wrongly or can't read the plan, its
  presentation or the record of where items came from.
  @spec(partly: "spec-pipeline:requirements.test-cases.security-cases-checked")
- `unrated-items`: `node <skill>/scripts/unrated-items.mjs <folder>`
  prints a line, `<ref> [of <sum>]`, for each item and note of the
  plan that has no rating made of what it says now. The sum is of its
  wording, for a component with the statements of the requirements it
  lists, and of the plan's `stakes`, and never of a case, a level or
  where the item came from. The rating carries the sum it was made of.
  One with another sum, or with none, counts for nothing: the skill
  shows and goes ahead on no level until this lists nothing. With
  `--all` it prints every item and note, and exits 0. With nothing to
  rate it prints a line starting `NONE LEFT`. It exits 0 then, 1 when
  there is something to rate, and 2 when it is called wrongly or can't
  read the plan or its ratings.
  @spec(partly: "spec-pipeline:requirements.review.ratings-learn")
  @spec(partly: "spec-pipeline:requirements.review.independent-of-author")
- `commit-records`: `node <skill>/scripts/commit-records.mjs <folder>`
  commits the review records named in `keeps-decisions` and nothing
  else. With the plan reviewed and nothing open, everything goes in at
  once, except what the reviewer wrote that has no outcome yet.
  Otherwise some written words wait to be read, as `keeps-decisions`
  says. `--show-verdicts` prints those words, puts them in
  `review/shown-words.yaml`, which git ignores, and commits nothing.
  It adds a file of words that git should ignore to the folder's
  `.gitignore` when an older folder's doesn't have it, and leaves that
  change to be committed with the plan. An entry taken out of the file
  stays uncommitted: the next run adds it to
  `review/open-weaknesses.yaml`, which git ignores, and it is held
  until it is taken out there. `--with-text` then commits what is
  still in it, if it reads as it was shown and no finding has come in
  or changed since. It can't tell whether anyone has read them, or who
  recorded that a finding is settled: those are this skill's rules. It
  guards against slips, not against someone set on getting words into
  git. The two can't be given together. The records themselves are
  never changed. A `HELD` line names an entry that is held, or how
  many in a file wait to be read, and why. It never gives their words,
  a name that isn't an item's reference included. A `NOTE` line says
  what to know or do: that a file with something held mustn't be added
  to a commit by hand, that the `.gitignore` was changed, or that
  `review/findings.yaml` was deleted since the last run, in which case
  what it had open still holds until a review writes a new one, or
  that an entry was added to the weaknesses. An `IGNORED` line names a
  record that git's rules keep out. With `--show-verdicts`, an `OPEN`
  line gives each unsettled finding of the review, what it is marked
  as, and the sum that a decision on it or a confirmation is recorded
  with. The last line starts `COMMITTED`, `UNCHANGED`, `SHOWN`, or
  `NO-HISTORY` with the reason, and it exits 0. It exits 1 when it
  can't go on, such as when a record or the findings can't be read, or
  a record has an anchor, a tag or the same key twice, and 2 when
  called wrongly.
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
- `review-server`: `node <skill>/scripts/review-server.mjs <folder>`
  serves the plan's review page, and its first line on stdout is
  `SERVING` and the address. `wait <folder>` ends with a `COMPLETE`
  line and exits 0 once the reviewer says on the page that they are
  done, at once if they already have. `received <folder>` tells the
  page that somebody has the review, and is run before the answers are
  applied; it exits 1 when they haven't said so, or something is left
  to decide again.
  @spec(partly: "spec-pipeline:requirements.review.decisions-kept")
