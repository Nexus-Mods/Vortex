import { VortexGameId } from "@vortex/shared";
import type { Action } from "redux";
import { describe, expect, it, vi } from "vitest";

import type { IState } from "../../../../types/IState";
import { setModsTableUnselectedView } from "../../actions/session";
import { NO_MODS_TABLE_FILTERS } from "../mods_table_filters/modsTableFilters";
import { BY_NAME, type IModsTableUnselectedView } from "../mods_table_views/modsTableViews";
import { endUnselectedView } from "./endUnselectedView";

const SKYRIM = VortexGameId("skyrimse");
const STARDEW = VortexGameId("stardewvalley");

const UNSELECTED: IModsTableUnselectedView = {
  gameId: SKYRIM,
  filters: NO_MODS_TABLE_FILTERS,
  sort: BY_NAME,
  grouping: "none",
  columns: {},
  widths: {},
  collapsed: [],
};

/** The api, with the Mods table showing what it holds while no view is selected. */
const setup = (unselectedView?: IModsTableUnselectedView) => {
  const dispatch = vi.fn<(action: Action) => void>();
  const state = { session: { mods: { unselectedView } } } as unknown as IState;
  return { api: { getState: () => state, store: { dispatch } }, dispatch };
};

describe("endUnselectedView", () => {
  it("ends it once another game is active", () => {
    const { api, dispatch } = setup(UNSELECTED);

    endUnselectedView({ api, gameId: STARDEW });

    expect(dispatch).toHaveBeenCalledExactlyOnceWith(setModsTableUnselectedView(undefined));
  });

  it("keeps it while its own game is active", () => {
    const { api, dispatch } = setup(UNSELECTED);

    endUnselectedView({ api, gameId: SKYRIM });

    expect(dispatch).not.toHaveBeenCalled();
  });

  it("does nothing while a view is selected", () => {
    const { api, dispatch } = setup();

    endUnselectedView({ api, gameId: STARDEW });

    expect(dispatch).not.toHaveBeenCalled();
  });
});
