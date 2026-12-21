/**
 * A throwaway Skyrim SE setup for live-testing deployment: a fake game folder, a staging folder of
 * small mods built around deployment edge cases, and a dev Vortex with its own user data that
 * manages them. Nothing touches a real game install or the usual dev state. The mods, profiles
 * and game files are in scenarios/skyrimse-edge-cases.mjs.
 *
 * Usage:
 *   node tools/mod-pipeline/fake-skyrimse.mjs [setup] [--root dir] [--port 9222] [--files N] [--mods N] [--mod id] [--pipeline on|off] [--reset] [--no-launch]
 *   node tools/mod-pipeline/fake-skyrimse.mjs tamper [--root dir]
 *   node tools/mod-pipeline/fake-skyrimse.mjs rollback [--root dir] [--port 9222] [--profile id] [--fail-at path] [--call name]
 *   node tools/mod-pipeline/fake-skyrimse.mjs manifests [--root dir] [--port 9222]
 *   node tools/mod-pipeline/fake-skyrimse.mjs resume [--root dir] [--port 9222]
 *   node tools/mod-pipeline/fake-skyrimse.mjs perf [--root dir] [--port 9222] [--runs 5] [--baseline file] [--margin 20]
 *   node tools/mod-pipeline/fake-skyrimse.mjs audit [--root dir]
 *   node tools/mod-pipeline/fake-skyrimse.mjs journal [--root dir]
 *
 * setup deletes what an earlier run made, so every run starts fresh. It then builds <root>/game,
 * <root>/staging and <root>/userData, starts dev Vortex (build it first:
 * `pnpm run build`) and, over the Chrome debug port, registers the game, the mods and four
 * profiles, then activates the "Edge cases" profile. Auto-deploy is off; deploy from the UI.
 *   --root       where everything goes (default: <temp>/vortex-fake-skyrimse); game and staging
 *                share it, so hardlink deployment works
 *   --files N    also stage a "bulk" mod of N files, for timing
 *   --mods N     also stage N small mods for runs at scale, in pairs that share a file, the second
 *                of each pair loading after the first
 *   --mod id     stage only this mod, by its id in the scenario
 *   --pipeline   on or off (default: off): the vortex-mod-pipeline flag, whatever Unleash says, so a
 *                deploy from the UI runs through Apply or today's deployment; Vortex keeps it in
 *                the setup's user data, so it holds when Vortex starts again
 *   --reset      only delete what an earlier run made; nothing is built or started
 *   --no-launch  only build the folders
 *
 * tamper changes the deployed game folder behind Vortex's back, after a deploy: it replaces one
 * deployed file, deletes another and adds a file of its own under Data/tamper.
 *
 * rollback proves an Apply rollback on the real disk, on a Vortex that setup started and that still
 * has "Edge cases" deployed. It runs a profile's plan through Apply with one disk call made to
 * fail, then checks that the game and staging folders are as they were (content, file id and link
 * count of every file), that no journal or set-aside file is left, and that the next plan is the
 * same and made without reseeding. The run's journal and set-aside files go under <root>/work.
 *   --profile    the profile to plan (default: fake-other, which removes "Edge cases" and adds one file)
 *   --fail-at    the path the failing call names, relative to <root>/game (default: Data/other/only.txt)
 *   --call       the disk call that fails: createLink, delete or move (default: createLink)
 *
 * manifests proves an Apply deployment leaves the files and saves the manifests today's deployment
 * does, on a Vortex that setup started with --pipeline off and whose "Edge cases" profile today's
 * deployment deployed last; it refuses to run with the flag on. It keeps both, runs Apply to
 * "Other" and back, and compares every file and folder in the game and staging folders (content,
 * link count, and file id where files are hardlinked) and every manifest entry.
 *
 * resume proves a run killed part-way is finished at the next start, on a Vortex that setup started
 * and with "Edge cases" deployed. It keeps the files and manifests a finished Apply run to "Other"
 * leaves and deploys "Edge cases" again. A second run to "Other" then uses the journal Vortex
 * settles at startup (<root>/userData/skyrimse/apply) and is held about halfway, through the dev
 * handle; once its journal marks a step done the tool kills Vortex and starts it again. The run
 * must be gone from its journal, reported as finished, and have left the same files, folders and
 * manifests.
 *
 * perf measures deployments through Apply, on a Vortex that setup started (with --mods for runs at
 * scale) and with "Edge cases" deployed. After one round trip to warm up, it applies "Other" and
 * "Edge cases" again --runs times, and takes each planner stage's time from the renderer's
 * performance timeline (measures named planner:<stage>), the renderer's heap and script time, and
 * the CPU time and peak working set of each kind of Vortex process, from Chromium's process info and
 * a sample every second. The figures go beside the report as JSON.
 *   --runs       how many round trips to measure (default: 5)
 *   --baseline   the JSON of an earlier perf run; a stage fails when its fastest run is more than
 *                --margin percent (default: 20) above the baseline's median and its median above
 *                the baseline's slowest run
 *
 * Each proof writes a markdown report to <root>/work/reports: every check with its problems, and
 * the snapshots it compares against. A snapshot is a line per entry under <root>, sorted by path:
 * a folder as `game/Data/`, a file as `game/Data/x.esp  sha1:1a2b3c4d  id B  links 2  ro`, its
 * file id as a letter given in path order, so files hardlinked to each other share one. A failed
 * check gives the lines that differ, `-` as they were and `+` as they are. A failed proof prints
 * the command that repeats it.
 *
 * audit checks the setup's disk against Vortex's records, with no Vortex running: each file a
 * manifest lists is deployed and, deployed by hardlink, is its staged file; every other file in the
 * game folder is the game's own as it shipped, a folder tag, a manifest or the backup of a file a
 * manifest deploys over; no Apply run left a journal, or a copy waiting to move into place in the
 * game or settings folders (files a run sets aside on purpose are Vortex's to keep); and each
 * generated file the staging folder's record lists has the content it records. It prints each
 * finding and fails when there is one. rollback, manifests and resume end with it, once the Vortex
 * they run against has ended its own Apply runs.
 *
 * journal prints the latest Apply run's journal: how the run ended and how far each operation got.
 * Finished runs' journals are kept under <root>/work/journals; a run that didn't end leaves its
 * journal at <root>/work/apply-journal.ndjson, listed last.
 *
 * Skyrim's ini files and plugin lists live outside <root>: the game is registered as an Epic
 * install, so Vortex uses "Skyrim Special Edition EPIC" under Documents/My Games (ini files) and
 * local app data (plugins.txt, loadorder.txt). setup makes both folders with a marker file,
 * refuses to run where one exists without it, and deletes them with <root>. Expect "Some files could
 * not be deployed" on every deploy of the "Taken backup" profile: that is over-leftover, whose
 * backup name is taken.
 */

import { CommandGroup, COMMANDS } from "./commands.mjs";
import { contextFrom } from "./lib/context.mjs";
import { endReport, startReport } from "./lib/report.mjs";

const args = process.argv.slice(2);
// the command name comes first, unless it is left out for setup
const commandName = args[0] !== undefined && !args[0].startsWith("--") ? args[0] : "setup";
const command = COMMANDS.find(({ name }) => name === commandName);
if (command === undefined) {
  console.error(
    `unknown command "${commandName}"; use ${COMMANDS.map(({ name }) => name).join(", ")}`,
  );
  process.exit(1);
}
const context = contextFrom(args);
if (command.group === CommandGroup.Proofs) {
  await startReport(context, command.name, args);
}
let failure;
try {
  await command.run(context);
} catch (err) {
  failure = err instanceof Error ? err.message : String(err);
  console.error(failure);
  // lets what was printed and sent reach a front end before the process ends
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 2000).unref();
}
await endReport(failure);
