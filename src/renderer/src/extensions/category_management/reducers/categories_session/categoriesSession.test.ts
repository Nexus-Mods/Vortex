import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { setCategoriesFetching } from "../../actions/categoriesSession";
import { categoriesSessionReducer, type ICategoriesSessionState } from "./categoriesSession";

const STARDEW = VortexGameId("stardewvalley");
const SKYRIM = VortexGameId("skyrimse");

const reduce = (state: ICategoriesSessionState, action: ReturnType<typeof setCategoriesFetching>) =>
  categoriesSessionReducer.reducers.SET_CATEGORIES_FETCHING(state, action.payload);

describe("categoriesSessionReducer", () => {
  it("marks a game fetching, and clears it", () => {
    const fetching = reduce(
      categoriesSessionReducer.defaults,
      setCategoriesFetching(STARDEW, true),
    );
    expect(fetching.fetching).toEqual({ [STARDEW]: true });

    expect(reduce(fetching, setCategoriesFetching(STARDEW, false)).fetching).toEqual({});
  });

  it("keeps other games' flags", () => {
    const both = reduce({ fetching: { [SKYRIM]: true } }, setCategoriesFetching(STARDEW, true));

    expect(reduce(both, setCategoriesFetching(STARDEW, false)).fetching).toEqual({
      [SKYRIM]: true,
    });
  });
});
