import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import type { IState } from "@/types/IState";

import { shouldFetchCategories } from "./shouldFetchCategories";

const GAME = VortexGameId("stardewvalley");

interface IStateOptions {
  /** Whether the user is logged in to Nexus Mods. */
  loggedIn?: boolean;
  /** The game's categories; unset while never fetched. */
  categories?: object;
  /** Whether a fetch for the game is under way. */
  fetching?: boolean;
}

const stateWith = ({ loggedIn = true, categories, fetching = false }: IStateOptions) =>
  ({
    confidential: { account: { nexus: loggedIn ? { APIKey: "key" } : {} } },
    persistent: { categories: categories ? { [GAME]: categories } : {} },
    session: { categories: { fetching: fetching ? { [GAME]: 1 } : {} } },
  }) as unknown as IState;

describe("shouldFetchCategories", () => {
  it("fetches a game's categories while none are saved and the user is logged in", () => {
    expect(shouldFetchCategories(stateWith({}), GAME)).toBe(true);
  });

  it("doesn't while the user is logged out", () => {
    expect(shouldFetchCategories(stateWith({ loggedIn: false }), GAME)).toBe(false);
  });

  it("doesn't once they're saved", () => {
    expect(shouldFetchCategories(stateWith({ categories: {} }), GAME)).toBe(false);
  });

  it("doesn't while a fetch is under way", () => {
    expect(shouldFetchCategories(stateWith({ fetching: true }), GAME)).toBe(false);
  });
});
