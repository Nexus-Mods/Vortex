import { describe, expect } from "vitest";

import { test } from "../../../test-utils/harnessTest";
import { notifyDeploymentBlockedByCycles } from "./cycleNotifications";

describe("notifyDeploymentBlockedByCycles", () => {
  test("offers to show the cycles that block a deployment", ({ makeApi }) => {
    const h = makeApi();

    notifyDeploymentBlockedByCycles(h.api, "skyrimse", [["a", "b"]]);
    h.notifications[0].actions?.find((action) => action.title === "Show")?.action(() => undefined);

    expect(h.notifications).toEqual([
      expect.objectContaining({
        id: "deployment-blocked-by-cycles",
        type: "warning",
        title: "Deployment interrupted",
        message: "Deployment is not possible when you have cyclical mod rules",
      }),
    ]);
    expect(h.dialogCalls).toEqual([{ type: "error", title: "Cycles" }]);
  });
});
