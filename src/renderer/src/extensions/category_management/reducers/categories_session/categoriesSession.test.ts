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
    expect(fetching.fetching).toEqual({ [STARDEW]: 1 });

    expect(reduce(fetching, setCategoriesFetching(STARDEW, false)).fetching).toEqual({});
  });

  it("keeps other games' flags", () => {
    const both = reduce({ fetching: { [SKYRIM]: 1 } }, setCategoriesFetching(STARDEW, true));

    expect(reduce(both, setCategoriesFetching(STARDEW, false)).fetching).toEqual({
      [SKYRIM]: 1,
    });
  });

  it("keeps a game fetching until every fetch for it has ended", () => {
    const twice = reduce(
      reduce(categoriesSessionReducer.defaults, setCategoriesFetching(STARDEW, true)),
      setCategoriesFetching(STARDEW, true),
    );

    const once = reduce(twice, setCategoriesFetching(STARDEW, false));
    expect(once.fetching).toEqual({ [STARDEW]: 1 });
    expect(reduce(once, setCategoriesFetching(STARDEW, false)).fetching).toEqual({});
  });
});
