import { actionsToReducerSpec } from "@/reducers/builder";

import {
  addBrowseModsView,
  clearBrowseModsViewChanges,
  removeBrowseModsView,
  renameBrowseModsView,
  selectBrowseModsView,
  setBrowseModsViewSearch,
  updateBrowseModsView,
} from "../../actions/modsViews";
import {
  changedStoredFilters,
  type IModSort,
  type IModViewChange,
  type ModStoredFilters,
  otherGamesFilters,
} from "../../util/mod_views/modViews";

/** How a view sorts and filters the mods. */
export interface IBrowseModsViewSearch {
  /** How it sorts the mods. */
  sort: IModSort;
  /** Its saved filters, categories per game; a filter added since is missing until changed. */
  filters: Partial<ModStoredFilters>;
}

/** A view the user made of Browse's mods. */
export interface IBrowseModsView extends IBrowseModsViewSearch {
  /** `custom-` and a UUID, never a preset's. */
  id: string;
  /** What the user called it. */
  name: string;
  /** The changes to its sort and filters showing but not yet saved to it, kept across restarts. */
  unsaved?: IModViewChange;
}

/** settings.browseModsViews: the open view, and the user's own views. */
export interface IBrowseModsViewsState {
  /** The open view, a preset's or the user's own; unset, the first preset. */
  selected?: string;
  /** In the order they were made. */
  custom: IBrowseModsView[];
}

declare module "@/types/IState" {
  interface ISettings {
    /** Browse's mods views: the open one, and the user's own. */
    browseModsViews: IBrowseModsViewsState;
  }
}

const defaultState: IBrowseModsViewsState = { custom: [] };

/** Changes a view of the user's own by id; the same state, so nothing's saved, if none has it. */
const changeCustom = (
  state: IBrowseModsViewsState,
  viewId: string,
  update: (view: IBrowseModsView) => IBrowseModsView,
): IBrowseModsViewsState => {
  if (!state.custom.some((view) => view.id === viewId)) {
    return state;
  }

  return {
    ...state,
    custom: state.custom.map((view) => (view.id === viewId ? update(view) : view)),
  };
};

/** A view of the user's own, and the unsaved changes to give it. */
interface IWithChangesOptions {
  /** The view. */
  view: IBrowseModsView;
  /** Its unsaved changes; empty for none. */
  unsaved: IModViewChange;
}

/** A view of the user's own with these unsaved changes; none, if they're empty. */
const withChanges = ({ view, unsaved }: IWithChangesOptions): IBrowseModsView => {
  const { unsaved: _unsaved, ...saved } = view;

  if (!Object.keys(unsaved).length) {
    return saved;
  }

  return { ...saved, unsaved };
};

/** Filters for a change, if there are any. */
const filtersChange = (filters: Partial<ModStoredFilters> | undefined): IModViewChange => {
  if (!filters || !Object.keys(filters).length) {
    return {};
  }

  return { filters };
};

/**
 * A view of the user's own's unsaved changes with the change made, keeping only what differs from
 * how it was saved; none, once nothing does, so a reset leaves nothing behind.
 */
const withUnsaved = (view: IBrowseModsView, change: IModViewChange): IBrowseModsView => {
  const sort = { ...view.sort, ...view.unsaved?.sort, ...change.sort };
  const filters = changedStoredFilters({
    change: { ...view.unsaved?.filters, ...change.filters },
    from: view.filters,
  });
  const isSortChanged = sort.field !== view.sort.field || sort.direction !== view.sort.direction;

  return withChanges({
    view,
    unsaved: { ...(isSortChanged && { sort }), ...filtersChange(filters) },
  });
};

const actions = {
  selectBrowseModsView,
  addBrowseModsView,
  renameBrowseModsView,
  setBrowseModsViewSearch,
  updateBrowseModsView,
  clearBrowseModsViewChanges,
  removeBrowseModsView,
};

export const browseModsViewsReducer = actionsToReducerSpec(defaultState, actions, {
  selectBrowseModsView: (state, { viewId }) =>
    state.selected === viewId ? state : { ...state, selected: viewId },
  addBrowseModsView: (state, view) => ({
    ...state,
    selected: view.id,
    custom: [...state.custom, view],
  }),
  renameBrowseModsView: (state, { viewId, name }) =>
    changeCustom(state, viewId, (view) => ({ ...view, name })),
  setBrowseModsViewSearch: (state, { viewId, change }) =>
    changeCustom(state, viewId, (view) => withUnsaved(view, change)),
  updateBrowseModsView: (state, { viewId, gameDomain }) =>
    changeCustom(state, viewId, (view) => {
      const others = otherGamesFilters({ filters: view.unsaved?.filters, gameDomain });
      const { categories, ...rest } = view.unsaved?.filters ?? {};
      const ofGame = gameDomain && categories?.[gameDomain];
      const saved: IBrowseModsView = {
        ...view,
        sort: { ...view.sort, ...view.unsaved?.sort },
        filters: {
          ...view.filters,
          ...rest,
          ...(ofGame && { categories: { ...view.filters.categories, [gameDomain]: ofGame } }),
        },
      };

      return withChanges({ view: saved, unsaved: filtersChange(others) });
    }),
  clearBrowseModsViewChanges: (state, { viewId, gameDomain }) =>
    changeCustom(state, viewId, (view) =>
      withChanges({
        view,
        unsaved: filtersChange(otherGamesFilters({ filters: view.unsaved?.filters, gameDomain })),
      }),
    ),
  // Back to the first preset if it was open.
  removeBrowseModsView: (state, viewId) => ({
    selected: state.selected === viewId ? undefined : state.selected,
    custom: state.custom.filter((view) => view.id !== viewId),
  }),
});
