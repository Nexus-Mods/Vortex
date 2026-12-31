# Agent pipeline

How the four Claude Code agents in `.claude/agents/` split building a ticket
into separate passes, how to run them together with `/build-ticket` or one at a
time, and what a run costs.

## Why separate passes

One agent that loads every rule in `AGENTS.md`, `CODESTYLE.md` and `docs/` at
once spends its attention evenly across them, so the rules that matter for the
step in front of it get less. Each agent here loads only what its pass needs:

| Agent        | Does                                                                              | Loads                                                                                                | Edits |
| ------------ | --------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ----- |
| `test-plan`  | Plans the seams and the behaviours to test, in build order. Writes no test code.  | The `tdd` skill, `CODESTYLE.md` Testing, `docs/testing.md`, the area doc, 2-3 nearby tests           | No    |
| `builder`    | Builds the plan red to green, one behaviour at a time, or fixes review findings.  | The `tdd` skill, `AGENTS.md` Verification, the area doc, `docs/testing.md`, layout and Game ID rules | Yes   |
| `style-pass` | Applies the written style rules to the changed lines without changing behaviour.  | All of `CODESTYLE.md`, parts of `docs/frontend.md`, `docs/testing.md` Finding elements               | Yes   |
| `reviewer`   | Reviews against the ticket and the standards, plus bugs, weakened tests and docs. | The `code-review` skill, the Linear ticket                                                           | No    |

Every agent first reads `.claude/skills/_shared/agent-rules.md`, the rules all four share: how to pin the
ticket, slice, fixed point and change, what to do without the user, never
writing outside the working tree, and the proof level each claim in a report
carries (Said, Pointed, Walked, Ran, Reproduced).

The test plan comes before the build so that the question "what should this do?"
is settled with the user before any code exists. The plan names behaviours, not
test code: tests written ahead of the code check imagined behaviour, which the
`tdd` skill calls horizontal slicing.

Formatting, import order and Tailwind class order are left to oxfmt and oxlint
in every pass.

## Running the pipeline

`/build-ticket LAZ-1234` runs all four, and stops twice for the user:

```text
test-plan  -> you approve the plan and answer its questions
builder
style-pass
reviewer   -> you pick which findings to fix
  Spec, Bugs, Tests, Docs -> builder
  Standards               -> style-pass
reviewer   (re-review of the fixes, only if something was fixed)
```

It refuses to run on `master`, pins the merge-base with `origin/master` as the
fixed point for every agent, and leaves the change uncommitted. When the ticket
has slices, it asks which one to build, and every agent works to that slice
only: the reviewer flags work from a later slice as scope creep. Every reviewer
finding is fact-checked against the code before you see it. The re-review only
checks that each fixed finding is gone and looks for bugs and weakened tests in
the files the fixes touched. The hand-back lists what wasn't run:
`pnpm run verify`, E2E, and a live test.

For a small display or copy change with no event, focus or state logic,
`/build-ticket` offers a light route instead: you build in your own session,
then it runs `reviewer` once. That's about 40% of the full pipeline's cost (see
Cost).

## Running one agent

Each agent also works on its own, for example to review a branch someone else
built, or to style-pass your own change before review:

- Mention it: `@"reviewer (agent)"`, or name it in a request ("review this
  branch with the reviewer agent").
- Start a session as it: `claude --agent style-pass`.

Without a fixed point, an agent uses `git merge-base origin/master HEAD` and
includes uncommitted and untracked files. Without a ticket or slice, it takes
the ticket ID from the branch name or commits, and the slice the commits match.
It says at the top of its report what it assumed.

`reviewer` blocks the file-editing tools, but it inherits Bash and any MCP
servers the session has, including ones that can write (Linear, Slack). The
shared rules keep every agent from writing through them; the tool list alone
doesn't.

## Cost

Each agent run uses roughly 90k-160k tokens and 1-6 minutes, most of it reading
the rules and the area. A full pipeline run with one fix round is six agent
runs: about 600k-700k tokens and 15-25 minutes of agent time, against 125k-150k
and 3-5 minutes for one agent building the same ticket without a review. These
figures were measured before two later changes: the fact-check step, which adds
one sub-agent (on Sonnet) to each review, and the re-review, which replaces a
second full review with a check of the fixes only.

The extra spend buys a review and a fix round on every ticket. It pays off on
changes with event, focus or state edge cases: replaying LAZ-1935 (Esc clears
the mod table's selection), the pipeline's review caught and fixed two of the
bugs a human reviewer later found, and part of a third, all of which the
single-agent build shipped with. On a small display change (LAZ-1875, rounding
a count), a single agent and one `reviewer` run cost about 40% as much and got
the same result.

## Known limits

- **Reviewer severity drifts.** The fact-check drops findings the code doesn't
  support, but the same finding can still be a judgement call in one run and
  hard in the next. Read the reason and the proof level, not the label.
- **Fixes widen the diff.** The builder fixes a finding where the cause is,
  which can mean touching shared components outside the ticket's area. Check
  the final file list before committing.
- **A fix round can add new edge cases.** The second review is there to catch
  them; read it as closely as the first.
- **Plan answers are final.** A question the user answered at the plan stage
  can come back as a review finding. Skip it rather than reopening the plan.
- **Personal skills win.** A personal `code-review` or `tdd` in
  `~/.claude/skills/` replaces the repo's copy inside these agents. Move it
  aside before measuring the pipeline.

## Key Files

- `.claude/skills/_shared/agent-rules.md` - Rules every agent shares: pinning the change, staying local, proof levels
- `.claude/skills/build-ticket/SKILL.md` - The `/build-ticket` pipeline: order, hand-offs, the two user decisions
- `.claude/agents/test-plan.md` - Test plan pass
- `.claude/agents/builder.md` - Build and fix pass
- `.claude/agents/style-pass.md` - Style pass
- `.claude/agents/reviewer.md` - Review pass: Standards, Spec, Bugs, Tests, Docs
- `.claude/skills/tdd/` - Red-green-refactor rules, preloaded by `test-plan` and `builder`
- `.claude/skills/code-review/` - Standards and Spec review with a fact-check, preloaded by `reviewer`
