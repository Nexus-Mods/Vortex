---
name: build-ticket
description: Build a Vortex Linear ticket through four agents, each loading only the rules it needs - test-plan, builder, style-pass, reviewer - with the user confirming the test plan and choosing which review findings to fix. Leaves the change uncommitted.
when_to_use: When the user runs /build-ticket, or asks to build a ticket with the agent pipeline (test-plan, builder, style-pass, reviewer).
user-invocable: true
---

# Build a ticket

Four agents in `.claude/agents/` each do one pass with only the rules that pass needs. This skill runs them in order and owns the two decisions that belong to the user: the test plan, and which review findings to fix.

Each agent starts fresh and sees none of this conversation, so every dispatch carries what that agent needs, spelled out: the ticket ID, the slice, the fixed point, and the plan or findings in full. Every agent also reads `.claude/skills/_shared/agent-rules.md`, so its reports carry proof levels. Dispatch each one with the Agent tool and its `subagent_type`.

Nothing in this pipeline commits, pushes or opens a PR. The user does that.

## 1. Pin the ticket and the fixed point

- **Ticket**: the ID the user gave, otherwise the `LAZ-1234`-style ID in the branch name. With neither, ask.
- **Slice**: when the ticket splits its work into slices, the one the user named. With none named, ask which slice to build, or whether to build the whole ticket.
- **Branch**: on `master`, stop and give the user a branch name to create (`<ticket-id>-<short-slug>`); build only once they're off it.
- **Fixed point**: `git merge-base origin/master HEAD`, captured now and passed unchanged to every later agent.
- **Route**: when the ticket is a small display or copy change with no event, focus or state logic, the full pipeline rarely pays off. Say so and offer the light route: build it in this session as usual, then go straight to step 5. Run the full pipeline if the user prefers it.

Tell the user what you pinned in one line.

## 2. Test plan → the user confirms

Dispatch `test-plan` with the ticket ID and the slice. Show the user its plan as it came back, and ask them its Questions together with one more: approve the plan, or say what to change.

Done when the user has approved a plan, with every question answered. Their edits and answers become part of the plan.

## 3. Build

Dispatch `builder` with the ticket ID, the slice and the confirmed plan in full, answers included.

- **Blocked** items go to the user; dispatch `builder` again with their answer.
- **Failing checks** go back to `builder` once, with the failure output. If they still fail, stop and report.

Done when the builder reports every behaviour built and its checks passing.

## 4. Style

Dispatch `style-pass` with the fixed point. Pass on its **Left** list to the user in the final report.

## 5. Review → the user picks

Dispatch `reviewer` with the ticket ID, the slice and the fixed point. Show the user its report, then ask which findings to act on: one choice per finding, fix or skip, with room for a note.

Route the picked findings, each with the user's note:

- Spec, Bugs, Tests and Docs findings → `builder`, as findings to fix.
- Standards findings → `style-pass`, as findings to fix alongside its usual pass.

When anything was fixed, dispatch `reviewer` once more for a re-review, with the fixed point, the findings that were fixed and the files the fix round changed (from the `builder` and `style-pass` reports). Show that report. Further rounds happen only if the user asks.

## 6. Hand back

Report, in this order:

- What each agent did, in a line or two, with the checks it ran and their results.
- What wasn't run: `pnpm run verify`, the E2E suite, a live test (offer `/live-test` when the change is something a user can see or trigger).
- A draft commit message matching recent `git log` style, with the ticket ID.
