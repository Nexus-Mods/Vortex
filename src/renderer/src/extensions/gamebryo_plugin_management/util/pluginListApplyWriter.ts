import type { VortexGameId } from "@vortex/shared";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import {
  isGameSetToDeployThroughApply,
  registeredDeployOrchestrator,
} from "../../mod_management/util/DeployOrchestrator";
import type { GeneratedFilesWriteOutcome } from "../../mod_management/util/generatedFilesWrite";

/** Writes a game's plugin lists through Apply in place of the persistor. */
export interface PluginListApplyWriter {
  /** whether Apply writes the game's plugin lists, checked on each write */
  writesThroughApply(gameMode: VortexGameId): boolean;
  /** asks Apply to write the plugin lists the persistor rendered last; resolves how that ended */
  requestWrite(gameMode: VortexGameId): Promise<GeneratedFilesWriteOutcome>;
}

/** Writes a game's plugin lists through Apply while its deployments go through Apply. */
export const makePluginListApplyWriter = (api: IExtensionApi): PluginListApplyWriter => ({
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
