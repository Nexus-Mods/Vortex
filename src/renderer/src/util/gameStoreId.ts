import { type GameStoreId, toGameStoreId } from "@vortex/shared";

import { log } from "@/logging";

const warned = new Set<string>();

/**
 * {@link toGameStoreId} for a store id arriving from outside the renderer's own code: persisted
 * state, an action payload, or an extension. An unknown store becomes `undefined`, which every
 * caller treats like a game with no store, and is logged once per distinct value so a bad value
 * is visible without flooding the log.
 */
export function gameStoreIdFrom(
  value: string | null | undefined,
  source: string,
): GameStoreId | undefined {
  const storeId = toGameStoreId(value);
  if (storeId === undefined && typeof value === "string" && value !== "" && !warned.has(value)) {
    warned.add(value);
    log("warn", "ignoring unknown game store id", { storeId: value, source });
  }
  return storeId;
}
