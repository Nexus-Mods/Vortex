import shortid from "shortid";

import type { IExtensionApi } from "../../../types/IExtensionContext";

/** Shows each cycle's mods, each linking to the cycle editor. */
export function showCycles(api: IExtensionApi, cycles: string[][], gameId: string) {
  const id = shortid();
  return api.showDialog(
    "error",
    "Cycles",
    {
      text:
        "Dependency rules between your mods contain cycles, " +
        'like "A after B" and "B after A". You need to remove one of the ' +
        "rules causing the cycle, otherwise your mods can't be " +
        "applied in the right order.",
      links: cycles.map((cycle) => ({
        label: cycle.join(", "),
        action: () => {
          api.closeDialog(id);
          api.events.emit("edit-mod-cycle", gameId, cycle);
        },
      })),
    },
    [{ label: "Close" }],
    id,
  );
}

export const DEPLOYMENT_BLOCKED_NOTIFICATION_ID = "deployment-blocked-by-cycles";

/** Tells the user cycles in their mod rules stopped a deployment. */
export function notifyDeploymentBlockedByCycles(
  api: IExtensionApi,
  gameId: string,
  cycles: string[][],
): void {
  api.sendNotification({
    id: DEPLOYMENT_BLOCKED_NOTIFICATION_ID,
    type: "warning",
    title: "Deployment interrupted",
    message: "Deployment is not possible when you have cyclical mod rules",
    actions: [{ title: "Show", action: () => void showCycles(api, cycles, gameId) }],
  });
}
