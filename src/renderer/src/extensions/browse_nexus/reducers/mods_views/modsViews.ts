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
  type IModFilters,
  type IModSort,
  type IModViewChange,
  NO_FILTERS,
} from "../../util/mod_views/modViews";

/** How a view sorts and filters the mods. */
export interface IBrowseModsViewSearch {
  /** How it sorts the mods. */
  sort: IModSort;
  /** Every filter the view was saved with; one added since is missing until it's changed. */
  filters: Partial<IModFilters>;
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

/**
 * A view of the user's own's unsaved changes with the change made, keeping only what differs from
 * how it was saved; none, once nothing does, so a reset leaves nothing behind.
 */
const withUnsaved = (view: IBrowseModsView, change: IModViewChange): IBrowseModsView => {
  const { unsaved: _unsaved, ...saved } = view;
  const sort = { ...view.sort, ...view.unsaved?.sort, ...change.sort };
  const savedFilters = { ...NO_FILTERS, ...view.filters };
  const filters = Object.fromEntries(
    Object.entries({ ...view.unsaved?.filters, ...change.filters }).filter(
      ([key, value]) => value !== savedFilters[key as keyof IModFilters],
    ),
  );
  const unsaved: IModViewChange = {
    ...(sort.field !== view.sort.field || sort.direction !== view.sort.direction ? { sort } : {}),
    ...(Object.keys(filters).length ? { filters } : {}),
  };

  return Object.keys(unsaved).length ? { ...saved, unsaved } : saved;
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
  selectBrowseModsView: (state, viewId) =>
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
  updateBrowseModsView: (state, viewId) =>
    changeCustom(state, viewId, ({ unsaved, ...view }) => ({
      ...view,
      sort: { ...view.sort, ...unsaved?.sort },
      filters: { ...view.filters, ...unsaved?.filters },
    })),
  clearBrowseModsViewChanges: (state, viewId) =>
    changeCustom(state, viewId, ({ unsaved: _unsaved, ...view }) => view),
  // Back to the first preset if it was open.
  removeBrowseModsView: (state, viewId) => ({
    selected: state.selected === viewId ? undefined : state.selected,
    custom: state.custom.filter((view) => view.id !== viewId),
  }),
});
