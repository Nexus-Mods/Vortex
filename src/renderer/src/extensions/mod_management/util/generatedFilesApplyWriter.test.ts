import { VortexGameId } from "@vortex/shared";
import { expect, vi } from "vitest";

// util/Steam reads paths at import time and there is no ApplicationData here
vi.mock("../../../util/getVortexPath", () => ({ default: vi.fn(() => "/tmp") }));

import { makeApplyDeployedGame, makeDeployedGame } from "../../../test-utils/deployedGame";
import { test } from "../../../test-utils/harnessTest";
import { registerDeployOrchestrator } from "./DeployOrchestrator";
import { makeGeneratedFilesApplyWriter } from "./generatedFilesApplyWriter";
import { GeneratedFilesWriteStatus } from "./generatedFilesWrite";
import { LockfileContributions } from "./lockfileContributions";

test("writes through Apply for a game deployed through Apply", async () => {
  const game = await makeApplyDeployedGame([]);
  registerDeployOrchestrator(game.api, new LockfileContributions());

  expect(
    makeGeneratedFilesApplyWriter(game.api).writesThroughApply(VortexGameId(game.gameId)),
  ).toBe(true);
});

test("doesn't write through Apply for a game deployed without it", async () => {
  const game = await makeDeployedGame({ methodId: "hardlink_activator" });

  expect(
    makeGeneratedFilesApplyWriter(game.api).writesThroughApply(VortexGameId(game.gameId)),
  ).toBe(false);
});

test("a requested write resolves how Apply's write ended", async () => {
  const game = await makeApplyDeployedGame([]);
  const orchestrator = registerDeployOrchestrator(game.api, new LockfileContributions());
  const written = { status: GeneratedFilesWriteStatus.Written };
  const writeGeneratedFiles = vi
    .spyOn(orchestrator, "writeGeneratedFiles")
    .mockResolvedValue(written);

  const outcome = await makeGeneratedFilesApplyWriter(game.api).requestWrite(
    VortexGameId(game.gameId),
  );

  expect(writeGeneratedFiles).toHaveBeenCalledWith(VortexGameId(game.gameId));
  expect(outcome).toEqual(written);
});
