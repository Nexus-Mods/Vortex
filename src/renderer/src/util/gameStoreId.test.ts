import { GameStoreId } from "@vortex/shared";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { gameStoreIdFrom } from "./gameStoreId";

const log = vi.hoisted(() => vi.fn());
vi.mock("@/logging", () => ({ log }));

// the warned-about values live for the module's lifetime, so each test uses its own
describe("gameStoreIdFrom", () => {
  beforeEach(() => {
    log.mockClear();
  });

  it("brands a known store without logging", () => {
    expect(gameStoreIdFrom("steam", "test")).toBe(GameStoreId.Steam);
    expect(log).not.toHaveBeenCalled();
  });

  it("drops an unknown store, warning once per value", () => {
    expect(gameStoreIdFrom("tesco", "test")).toBeUndefined();
    expect(gameStoreIdFrom("tesco", "test")).toBeUndefined();
    expect(gameStoreIdFrom("aldi", "test")).toBeUndefined();

    expect(log).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith("warn", "ignoring unknown game store id", {
      storeId: "tesco",
      source: "test",
    });
  });

  it("treats no store as no store, without a warning", () => {
    expect(gameStoreIdFrom(undefined, "test")).toBeUndefined();
    expect(gameStoreIdFrom("", "test")).toBeUndefined();
    expect(log).not.toHaveBeenCalled();
  });
});
