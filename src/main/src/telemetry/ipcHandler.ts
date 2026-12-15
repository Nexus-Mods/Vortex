import { deserializeSpan } from "@vortex/shared/telemetry";

import { betterIpcMain } from "../ipc";
import { setRendererErrorContext, updateTelemetryConsent } from "./crashContext";
import { getProcessor } from "./state";

/**
 * Register IPC handlers for telemetry:
 * 1. Receives serialized spans from the renderer and feeds them into main's
 *    existing RingBufferSpanProcessor.
 * 2. Watches persist:diff for analytics opt-in changes to gate export.
 *
 * Call once after {@link createMainTelemetryProvider}.
 */
export const initTelemetryIpcHandler = (): void => {
  betterIpcMain.on("telemetry:forward-span", (_event, serializedSpan) => {
    getProcessor()?.onEnd(deserializeSpan(serializedSpan));
  });

  // Mirror of the renderer's error context, for crash reports raised in main
  // (the renderer can't report its own hard crash) and the next session's
  // reports of native crashes.
  betterIpcMain.on("telemetry:set-error-context", (_event, context) => {
    setRendererErrorContext(context);
  });

  // Watch for analytics opt-in state changes via persistence diffs.
  // The settings hive includes ["analytics", "enabled"].
  betterIpcMain.on("persist:diff", (_event, hive, operations) => {
    if (hive !== "settings") return;
    for (const op of operations) {
      if (op.path.length === 2 && op.path[0] === "analytics" && op.path[1] === "enabled") {
        updateTelemetryConsent(op.type === "set" && op.value === true);
        break;
      }
    }
  });
};
