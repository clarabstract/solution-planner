---
version: "0.1.2"
level: auto
processes:
  design: copilot
  implementation: auto
  testing: auto
  documentation: auto
components:
  scripts: auto
  references/presentation-format.md: auto
  references/presentation.schema.json: auto
  references/review-answers-format.md: auto
---

This format is based on [AI-DECLARATION.md](https://ai-declaration.md/en/0.1.2).

## Notes

- This declaration covers the plan review page, added after v0.3: everything under `scripts/`, the presentation and review-answers formats under `references/`, and the parts of `SKILL.md`, `README.md` and `assets/solution-folder/` that describe them. Everything released up to v0.3 was reviewed by its author.
- The review page was written by Claude, an AI coding agent, over several sessions. The author directed its design and used the page throughout, but has not read the code or the new reference documents.
- Also written by Claude and not reviewed by the author, after v0.4: what counts as a workflow and `runs-on`, the limits on plan reviews, the questions rules, what a finding holds back, and the checking of specialists' test cases, in `SKILL.md`, `references/` and `assets/solution-folder/`.
- Every commit of that work is authored by Claude.
- What checks exist: about 390 automated tests in `scripts/test`, and the author's own use of the page on one real plan in Chromium browsers.
- What doesn't: no human code review and no security audit. The review server is meant for local use; it has not been tested on Firefox, Safari or a real phone, and its static export and session-fork paths are untested.
