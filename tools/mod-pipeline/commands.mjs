/** Every command of the fake Skyrim SE tool, with the actions a front end offers for it. */

import { audit } from "./inspect/audit.mjs";
import { journal } from "./inspect/journal.mjs";
import { manifests } from "./proofs/manifests.mjs";
import { perf } from "./proofs/perf.mjs";
import { resume } from "./proofs/resume.mjs";
import { rollback } from "./proofs/rollback.mjs";
import { setup } from "./setup/setup.mjs";
import { tamper } from "./setup/tamper.mjs";

export const CommandGroup = { Setup: "setup", Proofs: "proofs", Inspect: "inspect" };

/**
 * `name` runs the command from the command line; each action is a key, a label and the options a
 * front end runs the command with.
 */
export const COMMANDS = [
  {
    name: "setup",
    group: CommandGroup.Setup,
    run: setup,
    actions: [
      { key: "s", label: "set up fresh and start Vortex", options: [] },
      { key: "b", label: "set up fresh with 5,000 bulk files", options: ["--files", "5000"] },
      { key: "x", label: "delete the setup", options: ["--reset"] },
    ],
  },
  {
    name: "tamper",
    group: CommandGroup.Setup,
    run: tamper,
    actions: [{ key: "t", label: "tamper with the deployed files", options: [] }],
  },
  {
    name: "rollback",
    group: CommandGroup.Proofs,
    run: rollback,
    actions: [{ key: "r", label: "prove a rollback", options: [] }],
  },
  {
    name: "manifests",
    group: CommandGroup.Proofs,
    run: manifests,
    actions: [{ key: "m", label: "prove the manifests", options: [] }],
  },
  {
    name: "resume",
    group: CommandGroup.Proofs,
    run: resume,
    actions: [{ key: "k", label: "prove a killed run recovers", options: [] }],
  },
  {
    name: "perf",
    group: CommandGroup.Proofs,
    run: perf,
    actions: [{ key: "e", label: "measure performance over 5 round trips", options: [] }],
  },
  {
    name: "audit",
    group: CommandGroup.Inspect,
    run: audit,
    actions: [{ key: "a", label: "audit the disk against Vortex's records", options: [] }],
  },
  { name: "journal", group: CommandGroup.Inspect, run: journal, actions: [] },
];

/** Every action of every command, with the command line arguments that run it. */
export const ACTIONS = COMMANDS.flatMap(({ name, group, actions }) =>
  actions.map(({ key, label, options }) => ({ key, label, group, args: [name, ...options] })),
);
