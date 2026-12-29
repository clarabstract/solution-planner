# Solution planner skill

> **Status:** the plan review page (`scripts/`, and the presentation and review-answers formats) was written by an AI coding agent and has not been reviewed by a person. See [AI-DECLARATION.md](AI-DECLARATION.md).

An agent skill that describes a software solution in a rigid format, setting out ownership, responsibilities and requirements. A solution can span services, skills, libraries, scripts, UIs and workflows. See the [format reference](references/solution-spec-format.md) and the [example spec](references/example-solution-spec.yaml).

It also captures the high-level requirements as high-level Gherkin acceptance tests, designed to be used as holdout tests.

It plans and stops. It doesn't write the components' own specs or any code.

This is an experiment. The format may change between versions, and existing specs stay pinned to the version they link to.

## What you get

A new folder, wherever you choose, with:

- `spec/solution-spec.yaml`: the solution's name, the components, what each one owns, how they connect, constraints and no-gos
- `spec/requirements/`: one Gherkin file per requirement, with draft test cases. You review those of the requirements rated `high`
- `AGENTS.md`, `.ignore` and the statement scripts: these keep the test cases out of later work. They make overfitting less likely, but they won't stop an agent that tries to get around them. `AGENTS.md` also tells agents the folder belongs to this skill and how to report a problem with the plan
- The slice scripts: they copy one component's part of the plan into its own package, statements and all but never the cases
- `.gitignore`: there from the first draft, keeps `findings/`, where later work reports those problems, out of version control

## Install

Ask your agent to install the skill from `https://github.com/clarabstract/solution-planner`.

Or clone it into your agent's skills folder, keeping the folder name `solution-planner`:

```
git clone https://github.com/clarabstract/solution-planner
```

Or download `solution-planner.zip` or `solution-planner.skill` from [Releases](https://github.com/clarabstract/solution-planner/releases), whichever your agent takes. They're the same zip, with the `solution-planner` folder inside.

The skill follows the [Agent Skills format](https://agentskills.io/specification). The format doesn't say where skills live, so check your agent's docs for the folder.

## After changing or updating it

A running review server goes on with the code it was started with. After any change under `scripts/`, an `npm ci` included, run this, whoever started the server:

```
node scripts/review-server.mjs restart
```

It checks the new code first and keeps the old server if that fails, so read what it prints: `RESTARTED`, or `NOT RESTARTED` and why. Open pages reconnect by themselves. Don't stop and start the server by hand.

**Plans rated before 28 December 2026** need one full new rating the next time they change. A rating now says which text it was made of, and the old ones don't. Their folders also need the current `.gitignore`, `.ignore`, `AGENTS.md` files and scripts, which the skill copies in when you ask it to.

## Needs

- An agent with web search. Looking for existing tools is part of the job, so the skill stops and says so if it doesn't have it
- PowerShell on Windows, or `sh` and `awk` on macOS and Linux, to run the scripts, and git if the plan is in a git repository

I've only really run this with one agent so far, so it may need some tweaking on others. Issues are welcome.

## Use

Ask your agent to plan or break down something new. A rough description is fine.

- It asks its questions together, each with a suggested answer. Where little is at stake it goes ahead on its own answer and marks it as a guess you can change. Its own answers about where a part ends, what is stored or what a contradiction means are rated like the rest of the plan, so you decide those that need you and get a list of the others
- Another agent reviews the plan before you see it
- It writes a draft spec, `spec/solution-spec.draft.yaml`, for you to refer to, then summarises the breakdown in plain language and waits for your approval
- The summary lists what it inferred, with where each inference ended up in the draft, so you can object before anything is final
- Once you approve, it renames the draft to `spec/solution-spec.yaml` and adds draft test cases to the requirement files, whose wording you've already read on the review page
- You review the draft test cases of the `high` requirements, then start later work in a new session. If the security specialist decided a requirement for you, a test specialist checks its cases instead. The other cases stay drafts until code fails one, and you decide then what's wrong
- After approval, the plan changes only through the skill. Later work that finds a problem writes it to `findings/` and stops, which holds back only the components it touches and those that rely on them; you then ask the skill to revise the plan in a new session. Bringing a spec written against an older format up to date works the same way. A revision changes the spec and the requirement files it touches together. If the solution folder is tracked by git, it edits them in place so you review the change with `git diff`, asking you first if any of them has uncommitted changes; otherwise it writes drafts beside them, `solution-spec.draft.yaml` and `<name>.draft.feature`

## Versions

Each spec links to the tagged version of the format it was written against, so tags don't move. Changes to the format get a new tag.

## License

[MIT](LICENSE)
