/** Running profiles' plans through Apply on a running Vortex, over its dev handle. */

import * as path from "node:path";

import { connect } from "./cdp.mjs";
import { fileNameStampOf } from "./context.mjs";
import {
  applyThroughDevHandle,
  hasApplyDevHandle,
  isFlagOnThroughDevHandle,
  overrideFlagThroughDevHandle,
} from "./renderer.mjs";

/** The feature flag that sends Skyrim SE's deployments from the UI through Apply. */
export const PIPELINE_FLAG = "vortex-mod-pipeline";

/** Turns the pipeline flag on or off in the Vortex behind `session`, kept in its user data. */
export const setPipelineFlag = (session, on) =>
  session.evaluate(overrideFlagThroughDevHandle, { name: PIPELINE_FLAG, on });

/** Whether the pipeline flag is on in the Vortex behind `session`. */
export const isPipelineFlagOn = (session) =>
  session.evaluate(isFlagOnThroughDevHandle, PIPELINE_FLAG);

/** A session on a running Vortex that has the Apply dev handle. */
export async function connectToApplyHandle({ port }) {
  const session = await connect(port, 5000);
  if (!(await session.evaluate(hasApplyDevHandle))) {
    session.close();
    throw new Error("this Vortex has no Apply dev handle; build the renderer and run setup");
  }
  return session;
}

/**
 * Runs a profile's plan through Apply on the Vortex behind `session`, and gives the outcome. The
 * run keeps its journal and set-aside files under <root>/work and a copy of its journal once it
 * ends, unless `storage` names a journal file and kept folder of its own, which get no copy. With
 * `holdAfterJournalLines` the run stops for good after that many journal lines and never returns;
 * with `omitOperations` the outcome leaves out the planned operations.
 */
export async function applyProfile(
  session,
  context,
  { profileId, fault, storage, holdAfterJournalLines, omitOperations },
) {
  const { journalFile, keptFolder, journalsFolder } = context;
  const outcome = await session.evaluate(applyThroughDevHandle, {
    profileId,
    ...(storage ?? {
      journalFile,
      keptFolder,
      journalCopyFile: path.join(
        journalsFolder,
        `${fileNameStampOf(new Date())}_${profileId}.ndjson`,
      ),
    }),
    fault,
    holdAfterJournalLines,
    omitOperations,
  });
  if (outcome === undefined) {
    throw new Error(`Vortex couldn't plan profile "${profileId}"; see its log`);
  }
  return outcome;
}

/** An Apply outcome for an error message, without its operations. */
export const reportOf = (outcome) => JSON.stringify({ ...outcome, operations: undefined });

/** Throws unless the Apply run of `profileId` applied. */
export function expectApplied(outcome, profileId) {
  if (outcome.status !== "applied") {
    throw new Error(`Apply ended ${outcome.status} for "${profileId}": ${reportOf(outcome)}`);
  }
}

/** Runs a profile's plan through Apply, failing unless it applied. */
export async function applyProfileExpectingApplied(session, context, profileId) {
  expectApplied(await applyProfile(session, context, { profileId }), profileId);
}
