import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";

import type { IState } from "@/types/IState";

import { showModsTableCollection } from "../../actions/session";
import {
  type IModsTableFilters,
  NO_MODS_TABLE_FILTERS,
} from "../../util/mods_table_filters/modsTableFilters";
import type { ISetFiltersOptions } from "../use_mods_table_view/useModsTableView.hook";

const shownCollectionId = (state: IState) => state.session.mods?.shownCollectionId;

interface IUseModsTableCollectionRequestOptions {
  /** Changes the open view's filters. */
  setFilters: (change: Partial<IModsTableFilters>, options?: ISetFiltersOptions) => void;
  /** Replaces the table's search. */
  setSearch: (search: string) => void;
  /** The open view's collapsed group ids. */
  collapsed: string[];
  /** Replaces the open view's collapsed group ids. */
  setCollapsed: (collapsed: string[]) => void;
}

/**
 * The new table is asked to show a collection's mods, as the collection's page does: the open view
 * drops its other filters and the search, ticks that collection alone and opens its group, then
 * the request is dropped so it can be asked again. Only the Collection change counts as the
 * user's.
 */
export const useModsTableCollectionRequest = ({
  setFilters,
  setSearch,
  collapsed,
  setCollapsed,
}: IUseModsTableCollectionRequestOptions) => {
  const dispatch = useDispatch();
  const collectionId = useSelector(shownCollectionId);

  useEffect(() => {
    if (!collectionId) {
      return;
    }

    setSearch("");
    setFilters({ ...NO_MODS_TABLE_FILTERS, collection: [collectionId] }, { track: ["collection"] });
    if (collapsed.includes(collectionId)) {
      setCollapsed(collapsed.filter((id) => id !== collectionId));
    }
    dispatch(showModsTableCollection(undefined));
  }, [collapsed, collectionId, dispatch, setCollapsed, setFilters, setSearch]);
};
