import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";

import type { IState } from "@/types/IState";

import { showModsTableCollection } from "../../actions/session";
import {
  type IModsTableFilters,
  NO_MODS_TABLE_FILTERS,
} from "../../util/mods_table_filters/modsTableFilters";

const shownCollectionId = (state: IState) => state.session.mods?.shownCollectionId;

interface IUseModsTableCollectionRequestOptions {
  /** Changes the open view's filters. */
  setFilters: (change: Partial<IModsTableFilters>) => void;
  /** Replaces the table's search. */
  setSearch: (search: string) => void;
}

/**
 * The new table is asked to show a collection's mods, as the collection's page does: the open view
 * drops its other filters and the search, and ticks that collection alone, then the request is
 * dropped so it can be asked again.
 */
export const useModsTableCollectionRequest = ({
  setFilters,
  setSearch,
}: IUseModsTableCollectionRequestOptions) => {
  const dispatch = useDispatch();
  const collectionId = useSelector(shownCollectionId);

  useEffect(() => {
    if (!collectionId) {
      return;
    }

    setSearch("");
    setFilters({ ...NO_MODS_TABLE_FILTERS, collection: [collectionId] });
    dispatch(showModsTableCollection(undefined));
  }, [collectionId, dispatch, setFilters, setSearch]);
};
