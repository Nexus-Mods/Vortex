import { describe, expect, expectTypeOf, it } from "vitest";

import { VortexError } from "../errors/base";
import { GameStoreId, toGameStoreId, VortexModId, VortexProfileId } from "./ids";

describe("id brands", () => {
  it("keep the id they are given", () => {
    expect(VortexModId("mod-1")).toBe("mod-1");
    expect(VortexProfileId("profile-1")).toBe("profile-1");
  });

  it("reject an empty string", () => {
    expect(() => VortexModId("")).toThrow(VortexError);
    expect(() => VortexProfileId("")).toThrow(VortexError);
  });

  it("reject a value that is not a string", () => {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    expect(() => VortexModId(undefined as unknown as string)).toThrow(VortexError);
  });

  it("are not made from a plain string or from another kind of id", () => {
    expectTypeOf<string>().not.toExtend<VortexModId>();
    expectTypeOf<VortexProfileId>().not.toExtend<VortexModId>();
    expectTypeOf<VortexModId>().not.toExtend<VortexProfileId>();
    expectTypeOf<VortexModId>().toExtend<string>();
  });
});

describe("GameStoreId", () => {
  it("keeps the store's id as its value", () => {
    expect(GameStoreId.Steam).toBe("steam");
    expect(GameStoreId.Registry).toBe("registry");
  });

  it("brands every store Vortex ships, and the registry", () => {
    for (const raw of ["steam", "gog", "epic", "xbox", "uplay", "origin", "registry"]) {
      expect(toGameStoreId(raw)).toBe(raw);
    }
  });

  it("is undefined for a store Vortex doesn't know, or no store at all", () => {
    expect(toGameStoreId("tesco")).toBeUndefined();
    expect(toGameStoreId("Steam")).toBeUndefined();
    expect(toGameStoreId("")).toBeUndefined();
    expect(toGameStoreId(undefined)).toBeUndefined();
    expect(toGameStoreId(null)).toBeUndefined();
  });

  it("is not made from a plain string, but compares with one", () => {
    expectTypeOf<string>().not.toExtend<GameStoreId>();
    expectTypeOf<"steam">().not.toExtend<GameStoreId>();
    expectTypeOf<GameStoreId>().toExtend<string>();
    expectTypeOf<typeof GameStoreId.Steam>().toExtend<GameStoreId>();
  });
});
