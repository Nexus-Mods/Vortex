import { VortexGameId } from "@vortex/shared";
import { expect, vi } from "vitest";

// util/Steam reads paths at import time and there is no ApplicationData here
vi.mock("../../../util/getVortexPath", () => ({ default: vi.fn(() => "/tmp") }));

import { makeApplyDeployedGame, makeDeployedGame } from "../../../test-utils/deployedGame";
import { test } from "../../../test-utils/harnessTest";
import { registerDeployOrchestrator } from "../../mod_management/util/DeployOrchestrator";
import { GeneratedFilesWriteStatus } from "../../mod_management/util/generatedFilesWrite";
import { LockfileContributions } from "../../mod_management/util/lockfileContributions";
import { makePluginListApplyWriter } from "./pluginListApplyWriter";

test("a game deployed through Apply has its plugin lists written through Apply", async () => {
  const game = await makeApplyDeployedGame([]);
  registerDeployOrchestrator(game.api, new LockfileContributions());

  expect(makePluginListApplyWriter(game.api).writesThroughApply(VortexGameId(game.gameId))).toBe(
    true,
  );
});

test("a game deployed without Apply has its plugin lists written by the persistor", async () => {
  const game = await makeDeployedGame({ methodId: "hardlink_activator" });

  expect(makePluginListApplyWriter(game.api).writesThroughApply(VortexGameId(game.gameId))).toBe(
    false,
  );
});

test("a requested write of the plugin lists writes the game's generated files and tells whether it did", async () => {
  const game = await makeApplyDeployedGame([]);
  const orchestrator = registerDeployOrchestrator(game.api, new LockfileContributions());
  const written = { status: GeneratedFilesWriteStatus.Written };
  const writeGeneratedFiles = vi
    .spyOn(orchestrator, "writeGeneratedFiles")
    .mockResolvedValue(written);

  const outcome = await makePluginListApplyWriter(game.api).requestWrite(VortexGameId(game.gameId));

  expect(writeGeneratedFiles).toHaveBeenCalledWith(VortexGameId(game.gameId));
  expect(outcome).toEqual(written);
});
