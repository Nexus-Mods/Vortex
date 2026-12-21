# Mod pipeline tools

Tools for developing and live-testing the mod pipeline (resolve, plan, Apply).

## fake-skyrimse.mjs

Builds a throwaway Skyrim SE: a fake game folder, a staging folder of small mods
built around deployment edge cases (conflicts, file overrides, backups, tampered
files, deep folders, case and non-ASCII names, a second mod type, plugins) and a
dev Vortex with its own user data that manages them through four profiles. The
"Edge cases" profile deploys cleanly; "Taken backup" holds the one mod that
fails to deploy, and "Shared by types" two mods of different types that deploy
one path.

Needs a build (`pnpm run build`).

```
node tools/mod-pipeline/fake-skyrimse.mjs
node tools/mod-pipeline/fake-skyrimse.mjs tamper
node tools/mod-pipeline/fake-skyrimse.mjs rollback
node tools/mod-pipeline/fake-skyrimse.mjs manifests
node tools/mod-pipeline/fake-skyrimse.mjs resume
node tools/mod-pipeline/fake-skyrimse.mjs perf
node tools/mod-pipeline/fake-skyrimse.mjs audit
node tools/mod-pipeline/fake-skyrimse.mjs journal
```

The first deletes what an earlier run made, sets everything up and starts
Vortex; deploy from the UI. `--pipeline on` turns the `vortex-mod-pipeline`
flag on in that Vortex, so a deploy from the UI runs through Apply; it is off by
default, whatever Unleash says, and holds when Vortex starts again. `--reset`
only deletes. `tamper`
changes deployed files behind Vortex's back. `rollback` runs a profile's plan
through Apply with one disk call made to fail, then checks that the game and
staging folders are as they were. `manifests` runs Apply to another profile and
back, then checks that the files and folders it left and the manifests it saved
are the ones today's deployment did. `resume` holds an Apply run about halfway,
kills Vortex, starts it again and checks that it finished the run at startup.
`perf` applies the two profiles in turn (`--runs` round trips, default 5, after
one to warm up) and writes each planner stage's median, fastest and slowest
time, the renderer's heap and the CPU and memory of Vortex's processes beside
its report as JSON; `--baseline` with an earlier run's JSON fails a stage that
got slower beyond `--margin` percent (default 20) and its spread. Set up with
`--mods 10000` for a run at scale.
`audit` checks the disk against Vortex's records without a running Vortex:
deployed files against the manifests and staging, files nobody deployed or
changed, journals and temporary copies an Apply run left, and generated files
against their record; `rollback`, `manifests` and `resume` end with it.
`journal` prints the journal of the latest
Apply run that `rollback` or `manifests` started: how the run ended, and each
operation with how far it got. Apply removes its journal when a run ends, so a
copy of each is kept under `<root>/work/journals`; a run that didn't end leaves
its journal in place, and that one comes last. The file's header lists the mods,
the options and the warnings to expect.

Each proof writes a markdown report to `<root>/work/reports`: every check with
its problems, and the snapshots it compares against, one sorted line per file
and folder with its content hash, its file id as a letter and its link count. A
failed check prints the lines that differ, and a failed proof prints the command
that repeats it.

### Layout

`fake-skyrimse.mjs` runs the commands listed in `commands.mjs`: `setup/` builds and
changes the setup, `proofs/` holds the proofs, `inspect/` reads what runs left.
The mods, profiles and game files are data in `scenarios/skyrimse-edge-cases.mjs`;
`lib/` has the shared parts (the CDP session, starting and killing Vortex, the
functions run in its renderer, snapshots, journals, checks).

### Terminal screen

`tui.mjs` shows whether the setup and its Vortex are there, runs the commands
above on a key press and shows their checks and what they print; `b` sets up
with 5,000 bulk files, for runs at scale. `j` shows the
journals, and `o` there opens one in VS Code. Its dependencies come with the
workspace's `pnpm install`:

```
node tools/mod-pipeline/tui.mjs
```

It takes `--root` and `--port` and passes them to every command. In a terminal
that can't read single keys it draws the screen once and ends; the commands work
without it.
