import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import * as path from "node:path";

import { applyProfile, connectToApplyHandle, reportOf } from "../lib/apply.mjs";
import { check, endProof } from "../lib/checks.mjs";
import { seedCount } from "../lib/log.mjs";
import { planThroughDevHandle } from "../lib/renderer.mjs";
import { addFoldedToReport } from "../lib/report.mjs";
import {
  describeSnapshot,
  differencesBetween,
  snapshotLines,
  takeSnapshot,
} from "../lib/snapshot.mjs";
import { PROFILE_OTHER } from "../scenarios/skyrimse-edge-cases.mjs";

const FAULT_CALLS = ["createLink", "delete", "move"];

/**
 * Proves a rollback on the real disk: runs a profile's plan through Apply with one disk call made
 * to fail, then checks the game and staging folders are as they were, nothing is left behind and
 * the next plan is the same plan, made without reseeding.
 */
export async function rollback(context) {
  const { gamePath, journalFile, keptFolder } = context;
  const profileId = context.option("profile", PROFILE_OTHER);
  const fault = {
    call: context.option("call", "createLink"),
    path: path.join(gamePath, context.option("fail-at", path.join("Data", "other", "only.txt"))),
  };
  // a fault that matches no call lets the plan apply for real
  if (!FAULT_CALLS.includes(fault.call)) {
    throw new Error(`--call is one of ${FAULT_CALLS.join(", ")}`);
  }

  const session = await connectToApplyHandle(context);
  try {
    const before = await takeSnapshot(context);
    await addFoldedToReport("the disk before the run", snapshotLines(before));
    let operations;
    await check(`Apply rolls back a run of "${profileId}" whose ${fault.call} fails`, async () => {
      const outcome = await applyProfile(session, context, { profileId, fault });
      const { status, failedAt } = outcome;
      ({ operations } = outcome);
      if (status !== "rolled-back") {
        throw new Error(
          `planned ${operations.length} operations for "${profileId}" and expected a rollback, ` +
            `but Apply ended ${status}; the fault (${fault.call} on ${fault.path}) may match no ` +
            `step: ${reportOf(outcome)}`,
        );
      }
      console.log(
        `planned ${operations.length} operations for "${profileId}"; Apply rolled back at step ` +
          `${failedAt?.index} (${failedAt?.operation?.kind} ` +
          `${failedAt?.operation?.destinationPath}): ${failedAt?.error}`,
      );
      return (failedAt?.index ?? 0) === 0
        ? ["the run failed at its first step, so the rollback had nothing to undo"]
        : [];
    });

    const after = await takeSnapshot(context);
    await check(`the ${describeSnapshot(context, after)} are as they were`, () =>
      differencesBetween(before, after),
    );
    await check("no journal or set-aside file is left", async () => [
      ...(existsSync(journalFile) ? [`the journal is still there: ${journalFile}`] : []),
      ...(existsSync(keptFolder) && (await readdir(keptFolder)).length > 0
        ? [`files were set aside in ${keptFolder}`]
        : []),
    ]);
    await check("the next plan is the same plan, made without reseeding", async () => {
      const seedsBeforeReplan = await seedCount(context);
      const replanned = await session.evaluate(planThroughDevHandle, profileId);
      return [
        ...(seedsBeforeReplan === 0
          ? ["Vortex's log has no seed line, so a reseed couldn't be told from none"]
          : []),
        ...(JSON.stringify(replanned) !== JSON.stringify(operations)
          ? ["the plan made after the rollback differs from the one rolled back"]
          : []),
        ...((await seedCount(context)) !== seedsBeforeReplan
          ? ["the plan made after the rollback seeded its previous lockfile again"]
          : []),
      ];
    });
  } finally {
    session.close();
  }
  await endProof(
    "rollback proven: the disk is as it was, nothing is left behind, the plan is the same",
  );
}
