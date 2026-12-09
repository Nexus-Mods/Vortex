import { VortexGameId } from "@vortex/shared";

import { setCurrentProfile } from "@/extensions/profile_management/actions/settings";
import { actionsToReducerSpec } from "@/reducers/builder";

import {
  resetBrowseModsView,
  selectBrowseModsView,
  setBrowseModsViewSearch,
} from "../../actions/modsViews";
import { setBrowseModSearchText, setBrowseSection } from "../../actions/session";
import type { BrowseSection } from "../../util/browseSection";
import {
  type IModViewChange,
  isPreset,
  type ModPreset,
  otherGamesFilters,
} from "../../util/mod_views/modViews";

/**
 * session.browse: Browse's open section, the changes to its presets, and the text its mods are
 * searched for, kept until a restart or, for the text, until another game is active.
 */
export interface IBrowseSessionState {
  /** The open section; none for Browse's default. */
  section?: BrowseSection;
  /** What's changed about each preset's sort and filters, over how it comes. */
  presetChanges?: Partial<Record<ModPreset, IModViewChange>>;
  /** The text its mods' names are searched for, as entered, whatever the view; none for none. */
  modSearchText?: string;
  /** The active game, so activating another clears the search text. */
  activeGameId?: VortexGameId;
}

declare module "@/types/IState" {
  interface ISessionState {
    browse: IBrowseSessionState;
  }
}

const actions = {
  setBrowseSection,
  setBrowseModSearchText,
  setBrowseModsViewSearch,
  resetBrowseModsView,
  selectBrowseModsView,
  setCurrentProfile,
};

/** Changes a preset's changes, leaving a view of the user's own to its own reducer. */
const changePreset = (
  state: IBrowseSessionState,
  viewId: string,
  update: (change: IModViewChange) => IModViewChange,
): IBrowseSessionState => {
  if (!isPreset(viewId)) {
    return state;
  }

  const change = update(state.presetChanges?.[viewId] ?? {});
  return { ...state, presetChanges: { ...state.presetChanges, [viewId]: change } };
};

export const sessionReducer = actionsToReducerSpec<IBrowseSessionState, typeof actions>(
  {},
  actions,
  {
    setBrowseSection: (state, payload) => ({ ...state, section: payload }),
    setBrowseModSearchText: (state, payload) => ({ ...state, modSearchText: payload }),
    setCurrentProfile: (state, { gameId }) => {
      const activeGameId = gameId ? VortexGameId(gameId) : undefined;

      if (activeGameId === state.activeGameId) {
        return state;
      }

      return { ...state, activeGameId, modSearchText: undefined };
    },
    setBrowseModsViewSearch: (state, { viewId, change }) =>
      changePreset(state, viewId, (previous) => ({
        sort: { ...previous.sort, ...change.sort },
        filters: { ...previous.filters, ...change.filters },
      })),
    resetBrowseModsView: (state, { viewId, gameDomain }) =>
      changePreset(state, viewId, ({ filters }) => {
        const others = otherGamesFilters({ filters, gameDomain });

        if (!others) {
          return {};
        }

        return { filters: others };
      }),
    // Picking a preset puts its filters back as they come, keeping its sort.
    selectBrowseModsView: (state, { viewId, gameDomain }) =>
      changePreset(state, viewId, ({ sort, filters }) => {
        const others = otherGamesFilters({ filters, gameDomain });
        return { sort, ...(others && { filters: others }) };
      }),
  },
);
