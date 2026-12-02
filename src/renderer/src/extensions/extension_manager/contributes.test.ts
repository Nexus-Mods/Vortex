import type { NexusGameId, RecordedGameUid, VortexGameId } from "@vortex/shared";
import { describe, expect, expectTypeOf, it } from "vitest";

import { ContributesSchema } from "./contributes";

const parse = (data: unknown) => ContributesSchema.safeParse(data);
const name = "Test Game";

describe("ContributesSchema", () => {
  it("parses a valid manifest into branded values", () => {
    const result = ContributesSchema.parse({
      games: { "made-up-game": { nexusGameId: 42, name: "Made Up", gameUid: "uid-1" } },
      gameEnhancements: [{ gameUid: "uid-2" }, { nexusGameId: 7 }],
    });

    const game = result.games?.["made-up-game" as VortexGameId];
    expect(game).toEqual({ nexusGameId: 42, name: "Made Up", gameUid: "uid-1" });
    expect(result.gameEnhancements).toEqual([{ gameUid: "uid-2" }, { nexusGameId: 7 }]);

    expectTypeOf(game?.nexusGameId).toEqualTypeOf<NexusGameId | undefined>();
    expectTypeOf(game?.gameUid).toEqualTypeOf<RecordedGameUid | undefined>();
  });

  it("accepts a manifest with nothing declared", () => {
    expect(parse({}).success).toBe(true);
  });

  describe("game keys", () => {
    it("rejects an empty key", () => {
      expect(parse({ games: { "": { nexusGameId: 1, name } } }).success).toBe(false);
    });

    it("rejects the reserved vortex- prefix", () => {
      expect(parse({ games: { "vortex-made-up": { nexusGameId: 1, name } } }).success).toBe(false);
    });

    it("accepts a tier-0- key", () => {
      expect(parse({ games: { "tier-0-made-up": { nexusGameId: 1, name } } }).success).toBe(true);
    });

    it("accepts a key with vortex- not at the start", () => {
      expect(parse({ games: { "myvortex-game": { nexusGameId: 1, name } } }).success).toBe(true);
    });
  });

  describe("nexusGameId", () => {
    it.each([0, -1, 1.5, "1", null])("rejects %j", (nexusGameId) => {
      expect(parse({ games: { game: { nexusGameId, name } } }).success).toBe(false);
    });

    it("accepts a positive integer", () => {
      expect(parse({ games: { game: { nexusGameId: 1, name } } }).success).toBe(true);
    });
  });

  describe("gameUid", () => {
    it("rejects an empty string", () => {
      expect(parse({ games: { game: { nexusGameId: 1, name, gameUid: "" } } }).success).toBe(false);
    });

    it("accepts any non-empty string, as catalogue ids are opaque", () => {
      expect(parse({ games: { game: { gameUid: "not even a uuid!", name } } }).success).toBe(true);
    });
  });

  describe("gameUid case", () => {
    it("lowercases an uppercase uid in a declared game", () => {
      const result = ContributesSchema.parse({ games: { game: { gameUid: "UID-ABC", name } } });

      expect(result.games).toEqual({ game: { gameUid: "uid-abc", name } });
    });

    it("lowercases an uppercase uid in an enhancement", () => {
      const result = ContributesSchema.parse({ gameEnhancements: [{ gameUid: "UID-ABC" }] });

      expect(result.gameEnhancements).toEqual([{ gameUid: "uid-abc" }]);
    });
  });

  describe("game identity", () => {
    it("rejects a game with neither nexusGameId nor gameUid", () => {
      expect(parse({ games: { game: {} } }).success).toBe(false);
      expect(parse({ games: { game: { name: "Made Up" } } }).success).toBe(false);
    });

    it("accepts a game with only nexusGameId", () => {
      expect(parse({ games: { game: { nexusGameId: 1, name } } }).success).toBe(true);
    });

    it("accepts a game with only gameUid", () => {
      expect(parse({ games: { game: { gameUid: "uid-1", name } } }).success).toBe(true);
    });

    it("accepts a game with both", () => {
      expect(parse({ games: { game: { nexusGameId: 1, gameUid: "uid-1", name } } }).success).toBe(
        true,
      );
    });
  });

  describe("game name", () => {
    it("rejects a game with a nexusGameId but no name", () => {
      expect(parse({ games: { testgame: { nexusGameId: 1 } } }).success).toBe(false);
    });

    it("rejects a game with a gameUid but no name", () => {
      expect(parse({ games: { testgame: { gameUid: "uid-1" } } }).success).toBe(false);
    });

    it("rejects an empty name", () => {
      expect(parse({ games: { testgame: { nexusGameId: 1, name: "" } } }).success).toBe(false);
    });

    it("rejects a non-string name", () => {
      expect(parse({ games: { testgame: { nexusGameId: 1, name: 1 } } }).success).toBe(false);
    });

    it("rejects the whole block when one game has no name", () => {
      const result = parse({
        games: {
          testgame: { nexusGameId: 1, name },
          othergame: { nexusGameId: 2 },
        },
      });

      expect(result.success).toBe(false);
    });
  });

  describe("game enhancements", () => {
    it("accepts exactly one target", () => {
      expect(parse({ gameEnhancements: [{ gameUid: "uid-1" }] }).success).toBe(true);
      expect(parse({ gameEnhancements: [{ nexusGameId: 1 }] }).success).toBe(true);
    });

    it("rejects both targets", () => {
      expect(parse({ gameEnhancements: [{ gameUid: "uid-1", nexusGameId: 1 }] }).success).toBe(
        false,
      );
    });

    it("rejects neither target", () => {
      expect(parse({ gameEnhancements: [{}] }).success).toBe(false);
    });
  });

  it("drops unknown keys instead of rejecting them", () => {
    const result = ContributesSchema.parse({
      future: true,
      games: { game: { nexusGameId: 1, name, future: true } },
      gameEnhancements: [{ gameUid: "uid-1", future: true }],
    });

    expect(result).toEqual({
      games: { game: { nexusGameId: 1, name } },
      gameEnhancements: [{ gameUid: "uid-1" }],
    });
  });
});
