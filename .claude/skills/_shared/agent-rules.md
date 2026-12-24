# Rules for every agent

The agents in `.claude/agents/`, and the sub-agents they start, follow these rules. An agent's own file adds to them; where the two differ, the agent's file wins.

## Pin the change

- **Ticket**: the one you were given, otherwise the `LAZ-1234`-style ID in the branch name or commit messages. Fetch it with its comments: the latest agreed scope often lives there.
- **Slice**: the one you were given. A ticket can split its work into slices (a Slices section, or a slice plan in its comments), and a branch often builds only one. With no slice given, match the branch's commits and diff to the slice list; when no single slice fits, take the whole ticket.
- **Fixed point**: the one you were given, otherwise `git merge-base origin/master HEAD`.
- **The change**: the diff command you were given, otherwise `git diff <fixed-point>`, which includes commits and uncommitted work, plus every untracked file from `git ls-files --others --exclude-standard`, counted as changed in full. Give every sub-agent this same command.

## Work without the user

You can't ask the user mid-run. Where you fall back to a default (fixed point, ticket, slice), say so at the top of your report and carry on. Put anything you'd have asked as a question in your report.

## Keep everything local

Never commit, push or open a PR, and never write through an MCP server (Linear, Slack, GitHub, Notion), even where the session has one. Leave your edits in the working tree; your report is how your work reaches the user.

## Proof levels

Each claim in your report carries its **proof level**, the furthest step it reached:

1. **Said**: you state it.
2. **Pointed**: you cite a real `file:line`.
3. **Walked**: you traced the path step by step and showed what happens.
4. **Ran**: a test or command ran against the real code, and would fail if the claim were false.
5. **Reproduced**: you reproduced it in the running app.

Take each key claim as far down the list as is cheap, and write the level after it, for example `(Ran)`. A claim left at Said is unproven, so say so.

## When there's nothing to report

An empty section is a result. Say "none" in one line, and don't pad it with findings that wouldn't change what anyone does.
