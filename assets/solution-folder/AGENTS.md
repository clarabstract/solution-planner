# Solution folder

This folder holds a solution spec and its requirements, written by the solution-planner skill. Everything approved is under `spec/`. Files under `spec/requirements/` include test cases that check later work independently, and that check only means something if the work wasn't shaped by the cases.

## Changing the plan

Everything here except `findings/` belongs to the solution-planner skill. Don't edit `spec/solution-spec.yaml` or the requirement files directly, even for a small fix. The one exception is adding test cases when the user asks (see `spec/requirements/AGENTS.md`).

- If something in the plan is wrong or missing, write a short Markdown file in `findings/` and stop: the component it came from, what you found with a `path:line` citation, what part of the plan it affects, and a suggested change if you have one. Name parts of the plan by their path from `spec/`, such as `solution-spec.components.<key>.owns` or `requirements.<activity>.<name>`. Then tell the user the plan needs revising.
- If your code fails a requirement case, stop and say which requirement it doesn't meet. Don't open, quote or show the case, or change anything here: the skill has it settled whether the case, the statement or the code is wrong.
- If a file in `findings/` touches your component, or one it relies on directly or through another, don't start new work on it: tell the user it's held back until the plan is corrected. A finding that names no component holds everyone back until the skill has said which ones it touches. One that names only others doesn't hold you back.
- The skill makes the change, in a new session. If it isn't installed, it's at https://github.com/clarabstract/solution-planner.

## Handing a component its part of the plan

A component's package gets a slice of the plan rather than this folder: its own entry, its connections, its requirement statements and, for a service, any model provider specs, in `spec/plan/<solution>/`. The whole plan's problem, budget, stakes, constraints and no-gos go beside them in `plan-context.yaml`, which the slice's own `.gitignore` keeps out of the package's repository. The slice script writes it, replacing any older slice, and points the solution's line in the package's `spec-locations.yaml` at it. Run it from this folder with the component's key and the package folder:

- Windows: `powershell -ExecutionPolicy Bypass -File scripts\slice-component.ps1 <component key> <package folder>`
- macOS or Linux: `sh scripts/slice-component.sh <component key> <package folder>`

It reads only approved files and never a case. In a git repository with uncommitted changes to them, the slice holds the plan as last committed. Run it again whenever the plan changes.

## Reading requirements

Unless you're the solution-planner skill, an agent it started to check a change to the plan, or editing cases at the user's request:

- Don't open or search files under `spec/requirements/`, `review/` or `acceptance/`, or in a folder named `.committed.<number>`. The review page shows the same cases, `acceptance/` holds the tests that run them, and the last is a copy the slice script makes while it runs.
- Specialist reviewers, such as a security reviewer, are barred from this whole folder, with no exception for any file. They work from a bundle of copies handed to them elsewhere. (A reviewer whose job is the test cases themselves isn't covered by this.) If you're a barred one and you're reading this, stop and say so.
- To get the requirement statements, run the script for your system from this folder. It prints all of them at once, without the cases, and the plan as last committed when its files have changed since.
  - Windows: `powershell -ExecutionPolicy Bypass -File scripts\list-requirement-statements.ps1`
  - macOS or Linux: `sh scripts/list-requirement-statements.sh`
  - For one component's requirements only, add `-Component <key>` (Windows) or `--component <key>` (macOS, Linux). For YAML keyed by group and then name, add `-Yaml` or `--yaml`.
- If you've seen a case anyway, stop and tell the user, so the work can move to a new session.
