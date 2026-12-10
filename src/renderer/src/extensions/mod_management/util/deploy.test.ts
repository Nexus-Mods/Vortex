import { writeFile } from "node:fs/promises";
import * as path from "node:path";

import { parseError } from "@vortex/shared";
import { expect, vi } from "vitest";

// util/Steam reads paths at import time and there is no ApplicationData here
vi.mock("../../../util/getVortexPath", () => ({ default: vi.fn(() => "/tmp") }));

import { makeDeploymentMethod } from "../../../test-utils/builders";
import { makeHalfPurgedGame } from "../../../test-utils/deployedGame";
import { test } from "../../../test-utils/harnessTest";
import { ProcessCanceled } from "../../../util/CustomErrors";
import { deploymentReducer } from "../reducers/deployment";
import { withActivationLock } from "./activationStore";
import { purgeMods, purgeModsInPath } from "./deploy";
import { registerDeploymentMethod } from "./deploymentMethods";

// a method whose purge removes nothing
const leavingMethod = makeDeploymentMethod({
  id: "leaving-method",
  externalChanges: () => Promise.resolve([]),
});
registerDeploymentMethod(leavingMethod);

// a method whose purge is cancelled before it removes anything
const cancelingMethod = makeDeploymentMethod({
  id: "canceling-method",
  externalChanges: () => Promise.resolve([]),
  prePurge: () => Promise.reject(new ProcessCanceled("canceled")),
});
registerDeploymentMethod(cancelingMethod);

const withDeploymentState = {
  extraReducers: [{ path: ["persistent", "deployment"], reducer: deploymentReducer }],
};

test("purging keeps the files the purge left in the manifest", async () => {
  const game = await makeHalfPurgedGame(leavingMethod.id);

  await purgeMods(game.api, game.gameId);

  expect(await game.recordedFiles()).toEqual(["left-behind.esp"]);
});

test("purging one mod type's folder keeps the files the purge left in its manifest", async () => {
  const game = await makeHalfPurgedGame(leavingMethod.id);

  await purgeModsInPath(game.api, game.gameId, "", game.dataPath);

  expect(await game.recordedFiles()).toEqual(["left-behind.esp"]);
});

test("purging one mod type's folder goes ahead over a damaged manifest", async () => {
  const game = await makeHalfPurgedGame(leavingMethod.id);
  await writeFile(path.join(game.dataPath, "vortex.deployment.json"), '{"damaged');

  await purgeModsInPath(game.api, game.gameId, "", game.dataPath);

  expect(game.dialogCalls).toEqual([]);
});

test("purging marks the game as purged", async () => {
  const game = await makeHalfPurgedGame(leavingMethod.id, withDeploymentState);

  await purgeMods(game.api, game.gameId);

  expect(game.api.getState().persistent.deployment.purged[game.gameId]).toBe(true);
});

test("a cancelled purge doesn't mark the game as purged", async () => {
  const game = await makeHalfPurgedGame(cancelingMethod.id, withDeploymentState);

  await purgeMods(game.api, game.gameId);

  expect(game.api.getState().persistent.deployment.purged[game.gameId]).toBeFalsy();
});

// runs `purge` while a deployment holds the activation lock, and says how it ended
async function purgeDuringDeployment(purge: () => Promise<void>): Promise<string> {
  let finishDeployment = () => {};
  const deploying = withActivationLock(
    () => new Promise<void>((resolve) => (finishDeployment = resolve)),
  );
  const outcome = await purge().then(
    () => "purged",
    (err: unknown) => parseError(err).data.kind,
  );
  finishDeployment();
  await deploying;
  return outcome;
}

test("a purge while another deployment runs is refused as busy", async () => {
  const game = await makeHalfPurgedGame(leavingMethod.id, withDeploymentState);

  const outcome = await purgeDuringDeployment(() => purgeMods(game.api, game.gameId));

  expect(outcome).toBe("deployment:busy");
  expect(game.api.getState().persistent.deployment.purged[game.gameId]).toBeFalsy();
  expect(game.notifications.map(({ message }) => message)).toEqual([
    "Already deploying or purging",
  ]);
});

test("purging one mod type's folder while another deployment runs is refused as busy", async () => {
  const game = await makeHalfPurgedGame(leavingMethod.id);

  const outcome = await purgeDuringDeployment(() =>
    purgeModsInPath(game.api, game.gameId, "", game.dataPath),
  );

  expect(outcome).toBe("deployment:busy");
  expect(game.notifications.map(({ message }) => message)).toEqual([
    "Already deploying or purging",
  ]);
});
