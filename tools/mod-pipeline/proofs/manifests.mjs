import { applyProfileExpectingApplied, connectToApplyHandle } from "../lib/apply.mjs";
import { check, endProof } from "../lib/checks.mjs";
import {
  deployedEntriesIn,
  differencesBetween,
  folderDifferences,
  manifestSnapshot,
  snapshotAll,
} from "../lib/snapshot.mjs";
import { PROFILE_EDGE_CASES, PROFILE_OTHER } from "../scenarios/skyrimse-edge-cases.mjs";

/**
 * Proves an Apply deployment leaves the files and saves the manifests today's deployment does:
 * keeps both from the deployed "Edge cases" profile, runs Apply to "Other" and back, and compares.
 */
export async function manifests(context) {
  const session = await connectToApplyHandle(context);
  try {
    const fromTodaysDeploy = await manifestSnapshot(context);
    const entriesFromTodaysDeploy = (await snapshotAll(context)).map(deployedEntriesIn);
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
    const entriesFromApply = (await snapshotAll(context)).map(deployedEntriesIn);
    await check("its manifests are the ones today's deployment saved", () =>
      differencesBetween(fromTodaysDeploy, fromApply),
    );
    await check("its files and folders are the ones today's deployment left", () =>
      folderDifferences(context, entriesFromTodaysDeploy, entriesFromApply),
    );
    const [gameEntries] = entriesFromApply;
    endProof(
      `manifests proven: Apply left the ${gameEntries.size} game folder entries and saved the ` +
        `${fromApply.size} manifest entries today's deployment did`,
    );
  } finally {
    session.close();
  }
}
