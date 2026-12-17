import {
  applyProfileExpectingApplied,
  connectToApplyHandle,
  isPipelineFlagOn,
  PIPELINE_FLAG,
} from "../lib/apply.mjs";
import { checkAudit } from "../lib/audit.mjs";
import { check, endProof } from "../lib/checks.mjs";
import { addFoldedToReport } from "../lib/report.mjs";
import {
  deployedEntriesIn,
  describeSnapshot,
  differencesBetween,
  manifestSnapshot,
  snapshotLines,
  takeSnapshot,
} from "../lib/snapshot.mjs";
import { PROFILE_EDGE_CASES, PROFILE_OTHER } from "../scenarios/skyrimse-edge-cases.mjs";

/**
 * Proves an Apply deployment leaves the files and saves the manifests today's deployment does:
 * keeps both from the deployed "Edge cases" profile, runs Apply to "Other" and back, and compares.
 */
export async function manifests(context) {
  const session = await connectToApplyHandle(context);
  try {
    if (await isPipelineFlagOn(session)) {
      throw new Error(
        `the ${PIPELINE_FLAG} flag is on, so a deploy from the UI ran through Apply rather than ` +
          "today's deployment; set up with --pipeline off and deploy again",
      );
    }
    const fromTodaysDeploy = await manifestSnapshot(context);
    const entriesFromTodaysDeploy = deployedEntriesIn(await takeSnapshot(context));
    await addFoldedToReport(
      "the disk today's deployment left",
      snapshotLines(entriesFromTodaysDeploy),
    );
    await addFoldedToReport(
      "the manifests today's deployment saved",
      snapshotLines(fromTodaysDeploy),
    );
    const applyTo = (profileId) => applyProfileExpectingApplied(session, context, profileId);
    await check(`Apply deploys "${PROFILE_OTHER}"`, () => applyTo(PROFILE_OTHER));
    // a run that saves nothing leaves today's manifests in place, so the later checks prove nothing
    await check("that run saved its manifests", async () => {
      if (differencesBetween(fromTodaysDeploy, await manifestSnapshot(context)).length === 0) {
        throw new Error("the manifests are as today's deployment left them");
      }
    });
    await check(`Apply deploys "${PROFILE_EDGE_CASES}" again`, () => applyTo(PROFILE_EDGE_CASES));
    const fromApply = await manifestSnapshot(context);
    const entriesFromApply = deployedEntriesIn(await takeSnapshot(context));
    await check("its manifests are the ones today's deployment saved", () =>
      differencesBetween(fromTodaysDeploy, fromApply),
    );
    await check("its files and folders are the ones today's deployment left", () =>
      differencesBetween(entriesFromTodaysDeploy, entriesFromApply),
    );
    await checkAudit(context, { isVortexRunning: true });
    await endProof(
      `manifests proven: Apply left the ${describeSnapshot(context, entriesFromApply)} and saved ` +
        `the ${fromApply.size} manifest entries today's deployment did`,
    );
  } finally {
    session.close();
  }
}
