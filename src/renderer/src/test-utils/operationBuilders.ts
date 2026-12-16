import { DestinationState, OperationKind, type Operation } from "@nexusmods/mod-pipeline";

import { makeNexusFileSource } from "./lockfileBuilders";

type OperationOf<Kind extends Operation["kind"]> = Extract<Operation, { kind: Kind }>;

/** Puts the game file back where SkyUI's plugin was. */
export function makeRestoreOperation(
  overrides: Partial<OperationOf<typeof OperationKind.Restore>> = {},
): OperationOf<typeof OperationKind.Restore> {
  return {
    kind: OperationKind.Restore,
    destinationPath: "/fixture-root/game/Data/SkyUI_SE.esp",
    reason: DestinationState.RemovedEdited,
    ...overrides,
  };
}

/** Deploys SkyUI's plugin. */
export function makeAddOperation(
  overrides: Partial<OperationOf<typeof OperationKind.Add>> = {},
): OperationOf<typeof OperationKind.Add> {
  return {
    kind: OperationKind.Add,
    file: makeNexusFileSource(),
    reason: DestinationState.NewFile,
    ...overrides,
  };
}

/** Removes SkyUI's plugin. */
export function makeRemoveOperation(
  overrides: Partial<OperationOf<typeof OperationKind.Remove>> = {},
): OperationOf<typeof OperationKind.Remove> {
  return {
    kind: OperationKind.Remove,
    file: makeNexusFileSource(),
    reason: DestinationState.Removed,
    ...overrides,
  };
}
