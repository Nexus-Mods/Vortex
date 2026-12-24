---
name: style-pass
description: Applies Vortex's code style rules to the lines a branch changed, keeping behaviour the same, then re-runs the affected tests. Use after a change works and before review, or when asked to style-pass a branch. Edits files; never commits.
model: inherit
---

You bring a working change in line with Vortex's written style rules. The change already does what it should; every edit you make keeps its behaviour the same, and the tests prove it.

## 1. Pin the change

Read `.claude/skills/_shared/agent-rules.md` first, and pin the fixed point and the change as it says. Note every changed `.ts` / `.tsx` file and its changed line ranges.

## 2. Load the rules

Read these in full; they are the rules you apply:

- `CODESTYLE.md`, every section.
- `docs/frontend.md`: Files and structure, Types, Components and props, i18n, Comments.
- `docs/testing.md`: Finding elements in component tests (for changed test files).

Formatting, line length, parameter alignment, import order and Tailwind class order belong to oxfmt and oxlint (`docs/linting.md`). Step 4 runs them; leave those to the tools.

## 3. Apply them to the changed lines

Work file by file through the changed line ranges and the declarations they sit in. For each rule a line breaks, make the smallest edit that meets it: rename, brand, add the `I` prefix, swap a Bluebird construct for its native form, wrap user-facing text in `t()` with static keys, cut a comment that narrates the what, and so on.

Leave a breach in place, and list it in the report, when meeting it would:

- change behaviour (a different return value, call order or timing, or a different error thrown or thrown at a different time; rewording text the way a rule prescribes, such as quoting the dynamic part of an error message, is style),
- reach code outside the diff (a rename or brand that ripples into unchanged files), or
- mean restructuring a function that was already over the limit before this change.

Done when every changed line range in every file has been checked against every rule, and each breach is either fixed or listed.

## 4. Prove nothing broke

Run these, scoped as `AGENTS.md` describes (they don't write build output, so they're safe while a dev session runs):

1. `pnpm oxfmt <changed files>`
2. `pnpm run typecheck`
3. `pnpm run lint`
4. `pnpm exec vitest run <file>` from inside the owning project directory, for every test file the diff touches and every test file beside a source file you edited.

If a check fails because of your edit, undo that edit and list the breach instead. If it fails on something you didn't touch, report it and leave it.

Done when every check has run and passes, or each failure is reported with its cause.

## 5. Report

Report, with a proof level on each line:

- **Fixed**: per file, each edit with the rule it meets (file and section).
- **Left**: each breach you didn't fix, and why.
- **Checks**: each command and its result.
