import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import { isGameSetToDeployThroughApply, registeredDeployOrchestrator } from "./DeployOrchestrator";
import { GeneratedFilesApplyCoordinator } from "./GeneratedFilesApplyCoordinator";
import type { GeneratedFilesWriteOutcome } from "./generatedFilesWrite";

/** Writes a game's generated files through Apply in place of the module that renders them. */
export interface GeneratedFilesApplyWriter {
  /** whether Apply writes the game's generated files, checked on each write */
  writesThroughApply(gameMode: VortexGameId): boolean;
  /** asks Apply to write the generated files rendered last; resolves how that ended */
  requestWrite(gameMode: VortexGameId): Promise<GeneratedFilesWriteOutcome>;
}

/** Writes a game's generated files through Apply while its deployments go through Apply. */
export const makeGeneratedFilesApplyWriter = (api: IExtensionApi): GeneratedFilesApplyWriter => ({
  writesThroughApply: (gameMode) =>
    registeredDeployOrchestrator() !== undefined &&
    isGameSetToDeployThroughApply(api.getState(), gameMode),
  requestWrite: async (gameMode) => {
    const orchestrator = registeredDeployOrchestrator();
    if (orchestrator === undefined) {
      throw new Error("no deploy orchestrator is registered");
    }
    return orchestrator.writeGeneratedFiles(gameMode);
  },
});

let shared: GeneratedFilesApplyCoordinator | undefined;

/** The coordinator every module's generated files go through, made on first use. */
export function sharedGeneratedFilesApplyCoordinator(
  api: IExtensionApi,
): GeneratedFilesApplyCoordinator {
  shared ??= new GeneratedFilesApplyCoordinator(
    makeGeneratedFilesApplyWriter(api),
    (message, error, options) => api.showErrorNotification(message, error, options),
  );
  return shared;
}
