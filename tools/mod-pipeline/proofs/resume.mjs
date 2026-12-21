import { existsSync } from "node:fs";

import {
  applyProfile,
  applyProfileExpectingApplied,
  connectToApplyHandle,
  expectApplied,
} from "../lib/apply.mjs";
import { checkAudit } from "../lib/audit.mjs";
import { connect, waitFor } from "../lib/cdp.mjs";
import { check, endProof } from "../lib/checks.mjs";
import { journalProgress } from "../lib/journal.mjs";
import { findStore, notificationMessages, planThroughDevHandle } from "../lib/renderer.mjs";
import { addFoldedToReport } from "../lib/report.mjs";
import {
  deployedEntriesIn,
  differencesBetween,
  manifestSnapshot,
  snapshotLines,
  takeSnapshot,
} from "../lib/snapshot.mjs";
import { killVortex, launchVortex } from "../lib/vortex.mjs";
import { PROFILE_EDGE_CASES, PROFILE_OTHER } from "../scenarios/skyrimse-edge-cases.mjs";

/**
 * Proves a run killed part-way is finished at the next start: keeps the files and manifests a
 * finished Apply run to "Other" leaves, stops a second run to "Other" about halfway and kills
 * Vortex, starts it again and compares.
 */
export async function resume(context) {
  const { port, gameJournalFile, gameKeptFolder } = context;
  const session = await connectToApplyHandle(context);
  let finishedRunEntries;
  let finishedRunManifests;
  let progressAtKill;
  try {
    const applyTo = (profileId) => applyProfileExpectingApplied(session, context, profileId);
    await check(`Apply deploys "${PROFILE_OTHER}"`, async () => {
      await applyTo(PROFILE_OTHER);
      finishedRunEntries = deployedEntriesIn(await takeSnapshot(context));
      finishedRunManifests = await manifestSnapshot(context);
    });
    await addFoldedToReport("the disk a finished run leaves", snapshotLines(finishedRunEntries));
    await addFoldedToReport(
      "the manifests a finished run saves",
      snapshotLines(finishedRunManifests),
    );
    await check(`Apply deploys "${PROFILE_EDGE_CASES}" again`, () => applyTo(PROFILE_EDGE_CASES));
    await check(`a run to "${PROFILE_OTHER}" is killed part-way`, async () => {
      const operations = await session.evaluate(planThroughDevHandle, PROFILE_OTHER);
      // the run's outcome should it end, undefined once Vortex is killed
      const run = applyProfile(session, context, {
        profileId: PROFILE_OTHER,
        storage: { journalFile: gameJournalFile, keptFolder: gameKeptFolder },
        // each operation appends a line as it starts and one once done: about half the run
        holdAfterJournalLines: operations.length,
      }).catch(() => undefined);
      let runEnded = false;
      void run.finally(() => {
        runEnded = true;
      });
      const runState = await waitFor(
        "the run to mark a step done",
        async () => {
          if (runEnded) {
            return "ended";
          }
          return (await journalProgress(context, gameJournalFile)).done > 0 ? "running" : undefined;
        },
        60_000,
      );
      const runOutcome = runEnded ? await run : undefined;
      if (runOutcome !== undefined) {
        expectApplied(runOutcome, PROFILE_OTHER);
      }
      if (runState === "running") {
        await killVortex(port);
      }
      if (runState === "ended" || !existsSync(gameJournalFile)) {
        throw new Error("the run ended before it was killed");
      }
      progressAtKill = await journalProgress(context, gameJournalFile);
      console.log(`killed after ${progressAtKill.done} of ${progressAtKill.count} steps`);
    });
  } finally {
    session.close();
  }

  launchVortex(context);
  const restartedSession = await connect(port);
  try {
    await waitFor("Vortex's store", () => restartedSession.evaluate(findStore));
    await check("the next start finishes the run", async () => {
      await waitFor(
        "the journal to be settled",
        async () => (existsSync(gameJournalFile) ? undefined : true),
        120_000,
      );
      const messages = await restartedSession.evaluate(notificationMessages);
      return messages.includes("Interrupted deployment finished")
        ? []
        : [`Vortex didn't say it finished the run; it showed ${JSON.stringify(messages)}`];
    });
    await check("its files and folders are the ones a finished run leaves", async () =>
      differencesBetween(finishedRunEntries, deployedEntriesIn(await takeSnapshot(context))),
    );
    await check("its manifests are the ones a finished run saves", async () =>
      differencesBetween(finishedRunManifests, await manifestSnapshot(context)),
    );
  } finally {
    restartedSession.close();
  }
  await checkAudit(context, { isVortexRunning: true });
  await endProof(
    `resume proven: a run killed after ${progressAtKill.done} of its ${progressAtKill.count} ` +
      "steps was finished at the next start",
  );
}
