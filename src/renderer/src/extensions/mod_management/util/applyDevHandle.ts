import type { Operation } from "@nexusmods/mod-pipeline";
import {
  getErrorMessageOrDefault,
  VortexDeploymentMethodId,
  VortexProfileId,
} from "@vortex/shared";
import { ChaosFS, QualifiedPath, type FileSystem } from "@vortex/shared/filesystem";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import { gameIdOfProfile } from "../../profile_management/selectors";
import { ApplyStatus, type ApplyResult, type FailedStep } from "./apply/apply";
import type { JournalStorage } from "./apply/journal";
import { getCurrentActivator } from "./deploymentMethods";
import { operationsInApplyOrder, type DeploymentPlan } from "./deploymentPlan";
import { keptPathOfFolder, THROUGH_APPLY, type DeployOrchestrator } from "./DeployOrchestrator";
import { journalStorageAt, journalStorageKeeping } from "./journalStorage";

/** An operation of a plan, as a tool sees it. */
interface DevOperation {
  kind: Operation["kind"];
  destinationPath: string;
}

/** A disk call an Apply run is made to fail every time, as a file in use. */
interface DevFault {
  call: "createLink" | "delete" | "move";
  /** absolute and native; the call fails when one of its paths is this one */
  path: string;
}

interface DevApplyRequest {
  profileId: string;
  /** absolute and native */
  journalFile: string;
  /** absolute and native, on the game's drive */
  keptFolder: string;
  /** absolute and native; where a copy of the run's journal stays once the run ends */
  journalCopyFile?: string;
  fault?: DevFault;
  /**
   * The run stops for good once it has appended this many journal lines, so a tool can kill
   * Vortex part-way through it; the call then never returns.
   */
  holdAfterJournalLines?: number;
  /** Leaves the planned operations out of the outcome, which at scale take long to send. */
  omitOperations?: boolean;
}

/** A step that failed, as a tool sees it. */
interface DevFailedStep {
  index?: number;
  operation?: DevOperation;
  error: string;
}

interface DevApplyOutcome {
  operations: DevOperation[];
  status: ApplyResult["status"];
  refusal?: string;
  refusedPath?: string;
  failedAt?: DevFailedStep;
  rollbackFailedAt?: DevFailedStep;
  keptPaths: string[];
}

/** What a dev build exposes on `window` for tools on the debug port. */
interface ApplyDevHandle {
  /** Plans a profile's deployment; undefined when it can't be planned. */
  plan: (profileId: string) => Promise<DevOperation[] | undefined>;
  /** Plans a profile's deployment and runs the plan through Apply on the real disk. */
  apply: (request: DevApplyRequest) => Promise<DevApplyOutcome | undefined>;
}

declare global {
  interface Window {
    __vortexApplyDevHandle?: ApplyDevHandle;
  }
}

const devOperationOf = (operation: Operation): DevOperation => ({
  kind: operation.kind,
  destinationPath: "file" in operation ? operation.file.destinationPath : operation.destinationPath,
});

const devOperationsOf = (plan: DeploymentPlan) =>
  operationsInApplyOrder(plan.destinations).map(devOperationOf);

const devFailedStepOf = ({ index, operation, cause }: FailedStep): DevFailedStep => ({
  index,
  operation: operation === undefined ? undefined : devOperationOf(operation),
  error: getErrorMessageOrDefault(cause),
});

/** The disk, failing every call the fault names: Apply tries a failed link a second time. */
function diskWith(fault: DevFault | undefined): FileSystem {
  if (fault === undefined) {
    return window.api.fs;
  }
  const faultPath = QualifiedPath.fromNative(fault.path);
  return new ChaosFS(window.api.fs, [
    {
      fault: { kind: "os:generic", originalCode: "EBUSY" },
      op: fault.call,
      path: (calledPath) => QualifiedPath.equals(calledPath, faultPath),
      times: Infinity,
    },
  ]);
}

/** `storage`, whose appends after the first `lines` never finish, which stops the run there. */
function journalStorageHeldAfter(storage: JournalStorage, lines: number): JournalStorage {
  let appended = 0;
  return {
    ...storage,
    append: (contents) => {
      appended += 1;
      return appended > lines ? new Promise<void>(() => undefined) : storage.append(contents);
    },
  };
}

function devOutcomeOf(operations: DevOperation[], result: ApplyResult): DevApplyOutcome {
  const outcome: DevApplyOutcome = { operations, status: result.status, keptPaths: [] };
  switch (result.status) {
    case ApplyStatus.Applied:
      return { ...outcome, keptPaths: result.kept.map(({ keptPath }) => keptPath) };
    case ApplyStatus.Refused:
      return { ...outcome, refusal: result.reason, refusedPath: result.path };
    case ApplyStatus.RolledBack:
      return {
        ...outcome,
        failedAt: result.failedAt === undefined ? undefined : devFailedStepOf(result.failedAt),
      };
    case ApplyStatus.RollbackFailed:
      return {
        ...outcome,
        rollbackFailedAt: devFailedStepOf(result.rollbackFailedAt),
        failedAt: result.failedAt === undefined ? undefined : devFailedStepOf(result.failedAt),
      };
    case ApplyStatus.Unfinished:
      return { ...outcome, failedAt: { error: getErrorMessageOrDefault(result.cause) } };
    default: {
      const exhausted: never = result;
      return exhausted;
    }
  }
}

/**
 * Lets a tool on the debug port run a profile's plan through Apply, outside a deployment: no
 * activation lock and no deployment events. Dev builds only.
 */
export function exposeApplyDevHandle(api: IExtensionApi, orchestrator: DeployOrchestrator): void {
  window.__vortexApplyDevHandle = {
    plan: async (profileId) => {
      const planned = await orchestrator.plan(VortexProfileId(profileId), THROUGH_APPLY);
      return planned === undefined ? undefined : devOperationsOf(planned.plan);
    },
    apply: async ({
      profileId: rawProfileId,
      journalFile,
      keptFolder,
      journalCopyFile,
      fault,
      holdAfterJournalLines,
      omitOperations,
    }) => {
      const profileId = VortexProfileId(rawProfileId);
      const state = api.getState();
      const gameId = gameIdOfProfile(state, profileId);
      const activatorId =
        gameId === undefined ? undefined : getCurrentActivator(state, gameId, false)?.id;
      if (activatorId === undefined || activatorId === "") {
        throw new Error(`profile ${profileId}'s game has no deployment method`);
      }
      const planned = await orchestrator.plan(profileId, THROUGH_APPLY);
      if (planned === undefined) {
        return undefined;
      }
      const journal =
        journalCopyFile === undefined
          ? journalStorageAt(journalFile)
          : journalStorageKeeping(journalFile, journalCopyFile);
      const { result } = await orchestrator.apply(
        planned,
        {
          fs: diskWith(fault),
          journal:
            holdAfterJournalLines === undefined
              ? journal
              : journalStorageHeldAfter(journal, holdAfterJournalLines),
          keptPathOf: keptPathOfFolder(keptFolder),
        },
        VortexDeploymentMethodId(activatorId),
      );
      return devOutcomeOf(omitOperations === true ? [] : devOperationsOf(planned.plan), result);
    },
  };
}
