import type { AppliedResult, ApplyResult } from "../util/apply/apply";
import type { ApplyRunKind } from "../util/DeployOrchestrator";

/** Error kinds mod management raises, merged into the shared catalog. */
declare module "@vortex/shared/errors" {
  interface VortexErrorKindMap {
    /**
     * The run a killed deployment left in the journal at `journalFile` can't be settled, so the
     * game's deployments and purges wait for it.
     */
    "deployment:interrupted-run-unsettled": { journalFile: string };
    /** A run through Apply failed; `applyStatus` is how Apply ended. */
    "deployment:apply-failed": {
      runKind: ApplyRunKind;
      applyStatus?: Exclude<ApplyResult, AppliedResult>["status"];
    };
    /** A lockfile can't be resolved for a game that isn't discovered. */
    "planner:game-not-discovered": { gameMode: string };
    /** A lockfile can't be resolved for a game without a Nexus Mods game id. */
    "planner:no-nexus-game-id": { gameMode: string };
    /** A lockfile can't be resolved for a profile that doesn't exist. */
    "planner:no-profile": { profileId: string };
  }
}
