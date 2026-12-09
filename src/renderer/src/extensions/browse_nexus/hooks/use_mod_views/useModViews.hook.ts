import { useState } from "react";
import { useDispatch, useSelector } from "react-redux";
import { createSelector } from "reselect";

import { canSeeAdultContent, isLoggedIn } from "@/extensions/nexus_integration/selectors";
import type { IState } from "@/types/IState";

import {
  addBrowseModsView,
  clearBrowseModsViewChanges,
  removeBrowseModsView,
  renameBrowseModsView,
  resetBrowseModsView,
  selectBrowseModsView,
  setBrowseModsViewSearch,
  updateBrowseModsView,
} from "../../actions/modsViews";
import type { IBrowseModsView } from "../../reducers/mods_views/modsViews";
import {
  DEFAULT_PRESET,
  type IModFilters,
  type IModSort,
  isPreset,
  newViewFilters,
  resolveModView,
  toStoredFilters,
} from "../../util/mod_views/modViews";
import { activeGameDomain } from "../use_game_domain_name/useGameDomainName.hook";

const NO_VIEWS: IBrowseModsView[] = [];

/** How long the results stay fresh, which a time range's start is rounded down to. */
const RANGE_STEP_MS = 5 * 60 * 1000;

/**
 * Now, rounded down to five minutes, so picking a view again soon after makes the same search and
 * shows its cached results rather than loading them again.
 */
const rangeStart = () => Math.floor(Date.now() / RANGE_STEP_MS) * RANGE_STEP_MS;

const customViews = (state: IState) => state.settings.browseModsViews?.custom ?? NO_VIEWS;

/** The open view, resolved; the same object until the view, its saving or its changes do. */
const openView = createSelector(
  [
    (state: IState) => state.settings.browseModsViews?.selected,
    customViews,
    (state: IState) => state.session.browse?.presetChanges,
    canSeeAdultContent,
    activeGameDomain,
  ],
  (selected, custom, presetChanges, canSeeAdult, gameDomain) =>
    resolveModView({
      selected,
      custom,
      presetChanges: presetChanges ?? {},
      canSeeAdult,
      gameDomain,
    }),
);

/** The open view's changes as kept: a view of the user's own's unsaved ones, or a preset's. */
const openChanges = (state: IState) => {
  const selected = state.settings.browseModsViews?.selected;
  const custom = customViews(state).find((view) => view.id === selected);

  if (custom) {
    return custom.unsaved;
  }

  return state.session.browse?.presetChanges?.[isPreset(selected) ? selected : DEFAULT_PRESET];
};

/**
 * Browse's mods views: the open one, resolved, the user's own, and changing, saving and picking
 * them, and whether the user is logged in and can see adult content. `rangeFrom` is when the time
 * range was last picked, to the five minutes before, which the search counts back from; it holds
 * while the view stays open, so its results don't move as time passes.
 */
export const useModViews = () => {
  const dispatch = useDispatch();
  const view = useSelector(openView);
  const views = useSelector(customViews);
  const canSeeAdult = useSelector(canSeeAdultContent);
  const loggedIn = useSelector(isLoggedIn);
  const gameDomain = useSelector(activeGameDomain);
  const changes = useSelector(openChanges);
  const [rangeFrom, setRangeFrom] = useState(rangeStart);

  /** Changes how the open view filters, starting its time range again; categories for this game. */
  const setFilters = (change: Partial<IModFilters>) => {
    const filters = toStoredFilters({ change, stored: changes?.filters, gameDomain });
    dispatch(setBrowseModsViewSearch(view.viewId, { filters }));
    setRangeFrom(rangeStart());
  };

  /**
   * Opens a view; a preset with its filters as they come but for other games' categories, its time
   * range starting again.
   */
  const selectView = (viewId: string) => {
    dispatch(selectBrowseModsView({ viewId, gameDomain }));
    setRangeFrom(rangeStart());
  };

  /** Changes how the open view sorts. */
  const setSort = (change: Partial<IModSort>) =>
    dispatch(setBrowseModsViewSearch(view.viewId, { sort: change }));

  return {
    ...view,
    views,
    canSeeAdult,
    isLoggedIn: loggedIn,
    rangeFrom,
    setSort,
    setFilters,
    selectView,
    /** Puts the open view's sort back as a preset comes, or as the user's own was saved. */
    resetSort: () => setSort(view.baseSort),
    /** Puts the open view's filters back as a preset's come, or as the user's own's were saved. */
    resetFilters: () => setFilters(view.baseFilters),
    /** Saves the user's own view's unsaved changes to it, the active game's categories alone. */
    updateView: () => dispatch(updateBrowseModsView({ viewId: view.viewId, gameDomain })),
    /** Drops the user's own view's unsaved changes, the active game's categories alone. */
    clearChanges: () => {
      dispatch(clearBrowseModsViewChanges({ viewId: view.viewId, gameDomain }));
      setRangeFrom(rangeStart());
    },
    /** Puts the open preset's sort and filters back as they come, the active game's categories alone. */
    resetView: () => {
      dispatch(resetBrowseModsView({ viewId: view.viewId, gameDomain }));
      setRangeFrom(rangeStart());
    },
    /**
     * Saves what's showing as a view of the user's own, by name, and opens it; a view it was made
     * from goes back as it comes or was saved, its changes now the new view's, but for other games'
     * unsaved categories, which stay with it. Saves the filters as stored, so adult content left out
     * only because the user can't see it isn't saved as their choice.
     */
    addView: (name: string) => {
      dispatch(
        addBrowseModsView({
          id: `custom-${crypto.randomUUID()}`,
          name,
          sort: view.sort,
          filters: newViewFilters({
            stored: view.storedFilters,
            saved: views.find(({ id }) => id === view.viewId)?.filters,
            gameDomain,
          }),
        }),
      );

      if (isPreset(view.viewId)) {
        dispatch(resetBrowseModsView({ viewId: view.viewId, gameDomain }));
      } else {
        dispatch(clearBrowseModsViewChanges({ viewId: view.viewId, gameDomain }));
      }
    },
    /** Renames a view of the user's own. */
    renameView: (viewId: string, name: string) => dispatch(renameBrowseModsView(viewId, name)),
    /** Deletes a view of the user's own, opening the first preset as picking it would if it was open. */
    removeView: (viewId: string) => {
      dispatch(removeBrowseModsView(viewId));

      if (viewId === view.viewId) {
        selectView(DEFAULT_PRESET);
      }
    },
  };
};

export type IModViews = ReturnType<typeof useModViews>;
