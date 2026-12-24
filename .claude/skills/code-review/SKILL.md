---
name: code-review
description: "Review the changes since a fixed point (commit, branch, tag, or merge-base) along two axes: Standards (does the code follow Vortex's documented coding standards?) and Spec (does the code match what the Linear ticket, or the slice under review, asked for?). Runs both reviews in parallel sub-agents, fact-checks every finding against the code, and reports the two axes side by side."
when_to_use: When the user wants to review a branch, a PR, work-in-progress changes, or asks to "review since X".
---

Two-axis review of the diff between `HEAD` and a fixed point the user supplies:

- **Standards**: does the code conform to this repo's documented coding standards?
- **Spec**: does the code faithfully implement the originating Linear ticket / spec?

Both axes run as **parallel sub-agents** so they don't pollute each other's context. A third sub-agent then fact-checks their findings, and this skill reports the ones the code supports.

The first line of every sub-agent prompt is `Read .claude/skills/_shared/agent-rules.md before anything else.` It defines the proof levels each finding carries.

## Process

### 1. Pin the fixed point

Whatever the user said is the fixed point (a commit SHA, branch name, tag, `main`, `HEAD~5`, etc.). If they didn't specify one, ask for it.

Capture the diff command once: `git diff <fixed-point>...HEAD` (three-dot, so the comparison is against the merge-base). Also note the list of commits via `git log <fixed-point>..HEAD --oneline`.

Before going further, confirm the fixed point resolves (`git rev-parse <fixed-point>`) and the diff is non-empty. A bad ref or empty diff should fail here, not inside two parallel sub-agents.

### 2. Identify the spec source

Look for the originating spec, in this order:

1. A Linear ticket ID (`LAZ-1234`) the user passed, or one in the branch name or the commit messages. Fetch it with the Linear MCP, including its comments: the latest agreed scope often lives there.
2. A path the user passed as an argument.
3. If nothing is found, ask the user where the spec is. If they say there isn't one, the **Spec** sub-agent will skip and report "no spec available".

Then settle the **scope**, because it decides what counts as a finding. A ticket can split its work into slices: a Slices section in the description, or a slice plan in its comments.

- **One slice**, when the user names one, or the commits and diff match a single slice: the brief is that slice plus the ticket decisions it relies on. Work that belongs to a later slice is scope creep. Work that belongs to an earlier slice is already merged, not missing.
- **The whole ticket**, when it has no slices or the diff spans all of them.

When you inferred the scope, say which one you took at the top of the report.

### 3. Identify the standards sources

Vortex documents its standards in `CODESTYLE.md`, `CONTRIBUTING.md`, and the `docs/` page for each area the diff touches (`docs/README.md` indexes them; `docs/testing.md` whenever tests change). All of these that apply go on the list. Formatting, import order and Tailwind class order belong to oxfmt and oxlint (`docs/linting.md`): tooling owns them, so leave them out.

On top of whatever the repo documents, the Standards axis always carries the **smell baseline** below: a fixed set of Fowler code smells (_Refactoring_, ch.3) that applies even when a repo documents nothing. Two rules bind it:

- **The repo overrides.** A documented repo standard always wins; where it endorses something the baseline would flag, suppress the smell.
- **Always a judgement call.** Each smell is a labelled heuristic ("possible Feature Envy"), never a hard violation. Like any standard here, skip anything tooling already enforces.

Each smell reads _what it is_ → _how to fix_; match it against the diff:

- **Mysterious Name**: a function, variable, or type whose name doesn't reveal what it does or holds. → rename it; if no honest name comes, the design's murky.
- **Duplicated Code**: the same logic shape appears in more than one hunk or file in the change. → extract the shared shape, call it from both.
- **Feature Envy**: a method that reaches into another object's data more than its own. → move the method onto the data it envies.
- **Data Clumps**: the same few fields or params keep travelling together (a type wanting to be born). → bundle them into one type, pass that.
- **Primitive Obsession**: a primitive or string standing in for a domain concept that deserves its own type. → give the concept its own small type.
- **Repeated Switches**: the same `switch`/`if`-cascade on the same type recurs across the change. → replace with polymorphism, or one map both sites share.
- **Shotgun Surgery**: one logical change forces scattered edits across many files in the diff. → gather what changes together into one module.
- **Divergent Change**: one file or module is edited for several unrelated reasons. → split so each module changes for one reason.
- **Speculative Generality**: abstraction, parameters, or hooks added for needs the spec doesn't have. → delete it; inline back until a real need shows.
- **Message Chains**: long `a.b().c().d()` navigation the caller shouldn't depend on. → hide the walk behind one method on the first object.
- **Middle Man**: a class or function that mostly just delegates onward. → cut it, call the real target direct.
- **Refused Bequest**: a subclass or implementer that ignores or overrides most of what it inherits. → drop the inheritance, use composition.

### 4. Spawn both sub-agents in parallel

Issue both sub-agent calls together, in the foreground, and aggregate the reports they return.

**Standards sub-agent prompt** should include:

- The full diff command and commit list.
- The list of standards-source files you found in step 3, **plus the smell baseline from step 3** pasted in full (the sub-agent has no other access to it).
- The brief: "Report, per file/hunk where relevant, (a) every place the diff violates a documented standard: cite the standard (file + the rule); and (b) any baseline smell you spot: name it and quote the hunk. Distinguish hard violations from judgement calls: documented-standard breaches can be hard, but baseline smells are always judgement calls, and a documented repo standard overrides the baseline. Skip anything tooling enforces. Give each finding its `file:line` and proof level. Under 400 words."

**Spec sub-agent prompt** should include:

- The diff command and commit list.
- The path or fetched contents of the spec, and the scope from step 2: for one slice, that slice's entry and the rule that later slices' work is scope creep and earlier slices' work is not missing.
- The brief: "Report: (a) requirements in scope that are missing or partial; (b) behaviour in the diff that wasn't asked for, including work that belongs to another slice (scope creep); (c) requirements that look implemented but where the implementation looks wrong. Quote the spec line for each finding, and give its `file:line` where it has one and its proof level. Under 400 words."

If the spec is missing, skip the Spec sub-agent and note this in the final report.

### 5. Fact-check

Reviewers report findings the code doesn't support. Before the user sees a finding, a **fact-checker** sub-agent with fresh context checks it against the code. Start it in the foreground on the `sonnet` model, which is enough for checking cited lines, with:

- The diff command, and every finding from both reports with its axis, `file:line` and proof level.
- The brief: "Check each finding against the code. Read the cited lines and trace what the finding claims. Return each one as confirmed, with its new proof level and the evidence, or dropped, with one line on what the code shows instead. Confirm only what the code shows."

Done when every finding is confirmed or dropped.

### 6. Aggregate

Present the confirmed findings, with their proof levels, under `## Standards` and `## Spec` headings, verbatim or lightly cleaned. Do **not** merge or rerank findings, because the two axes are deliberately separate (see _Why two axes_). An axis with no confirmed findings says so in one line.

End with a one-line summary: confirmed findings per axis, findings the fact-check dropped per axis, and the worst issue _within each axis_ (if any). Don't pick a single winner across axes: that's the reranking the separation exists to prevent.

## Why two axes

A change can pass one axis and fail the other:

- Code that follows every standard but implements the wrong thing → **Standards pass, Spec fail.**
- Code that does exactly what the issue asked but breaks the project's conventions → **Spec pass, Standards fail.**

Reporting them separately stops one axis from masking the other.

Adapted for Vortex from [mattpocock/skills](https://github.com/mattpocock/skills) under the MIT licence; see [LICENSE](LICENSE). The slice scope, fact-check and proof levels follow `mp-code-review` in [Nexus-Mods/nexus-fe-skills](https://github.com/Nexus-Mods/nexus-fe-skills).
