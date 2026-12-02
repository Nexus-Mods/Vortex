import { describe, expect, it } from "vitest";

import type { IState } from "../../../../types/IState";
import {
  categoryChoices,
  categoryChoicesBelowSoleTopLevel,
  hidesSoleTopLevel,
} from "./categoryChoices";

/** The state with these categories for the game. */
const withCategories = (categories: object) =>
  ({
    ...state,
    persistent: { ...state.persistent, categories: { game: categories } },
  }) as unknown as IState;

/** One top level, the game's own, as Nexus Mods sends a game's categories. */
const UNDER_GAME = {
  "1": { name: "Skyrim", parentCategory: undefined, order: 1 },
  "2": { name: "Armour", parentCategory: "1", order: 2 },
  "3": { name: "Heavy", parentCategory: "2", order: 3 },
};

const state = {
  settings: {
    interface: { hideTopLevelCategory: false },
    profiles: { activeProfileId: "profile" },
  },
  persistent: {
    profiles: { profile: { gameId: "game" } },
    categories: {
      game: {
        "1": { name: "Armour", parentCategory: undefined, order: 2 },
        "2": { name: "Heavy", parentCategory: "1", order: 3 },
        "3": { name: "Audio", parentCategory: undefined, order: 1 },
      },
    },
  },
} as unknown as IState;

describe("categoryChoices", () => {
  it("lists the active game's categories by their paths, in the user's order", () => {
    expect(categoryChoices(state)).toEqual([
      { value: "3", label: "Audio" },
      { value: "1", label: "Armour" },
      { value: "2", label: "Armour --> Heavy" },
    ]);
  });
});

describe("categoryChoices, memoized", () => {
  it("gives the same choices while the categories don't change", () => {
    expect(categoryChoices(state)).toBe(categoryChoices({ ...state } as IState));
  });

  it("returns the same choices on every call while the game has no categories", () => {
    const empty = {
      ...state,
      persistent: { ...state.persistent, categories: {} },
    } as unknown as IState;

    expect(categoryChoices(empty)).toBe(categoryChoices({ ...empty } as IState));
  });

  it("leaves the top level out of a child's path where the user hides it", () => {
    const hidden = {
      ...state,
      settings: { ...state.settings, interface: { hideTopLevelCategory: true } },
    } as unknown as IState;

    expect(categoryChoices(hidden)).toContainEqual({ value: "2", label: "Heavy" });
  });
});

describe("categoryChoicesBelowSoleTopLevel", () => {
  it("names a category whose parent is gone by its own name", () => {
    const orphaned = {
      ...state,
      persistent: {
        ...state.persistent,
        categories: { game: { "2": { name: "Heavy", parentCategory: "1", order: 3 } } },
      },
    } as unknown as IState;

    expect(categoryChoicesBelowSoleTopLevel(orphaned)).toEqual([{ value: "2", label: "Heavy" }]);
  });

  it("leaves the top level out of paths while it's the only one, whatever the setting", () => {
    expect(categoryChoicesBelowSoleTopLevel(withCategories(UNDER_GAME))).toEqual([
      { value: "1", label: "Skyrim" },
      { value: "2", label: "Armour" },
      { value: "3", label: "Armour --> Heavy" },
    ]);
  });

  it("keeps whole paths once the user has top levels of their own", () => {
    expect(categoryChoicesBelowSoleTopLevel(state)).toContainEqual({
      value: "2",
      label: "Armour --> Heavy",
    });
  });
});

describe("hidesSoleTopLevel", () => {
  it("hides the top level while there's only one", () => {
    expect(hidesSoleTopLevel(withCategories(UNDER_GAME))).toBe(true);
  });

  it("shows it once there are more", () => {
    expect(hidesSoleTopLevel(state)).toBe(false);
  });
});
