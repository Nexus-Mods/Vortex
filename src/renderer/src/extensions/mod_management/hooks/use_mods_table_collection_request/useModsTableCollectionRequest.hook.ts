import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";

import type { IState } from "@/types/IState";

import { showModsTableCollection } from "../../actions/session";
import type { IShowUnselectedOptions } from "../use_mods_table_view/useModsTableView.hook";

const shownCollectionId = (state: IState) => state.session.mods?.shownCollectionId;

interface IUseModsTableCollectionRequestOptions {
  /** Shows what the table's asked to, leaving no view selected. */
  showUnselected: (options: IShowUnselectedOptions) => void;
  /** Replaces the table's search. */
  setSearch: (search: string) => void;
}

/**
 * The new table is asked to show a collection's mods, as the collection's page does: it leaves no
 * view selected, drops the search, shows that collection alone and opens its group, then the
 * request is dropped so it can be asked again. Only the Collection change counts as the user's.
 */
export const useModsTableCollectionRequest = ({
  showUnselected,
  setSearch,
}: IUseModsTableCollectionRequestOptions) => {
  const dispatch = useDispatch();
  const collectionId = useSelector(shownCollectionId);

  useEffect(() => {
    if (!collectionId) {
      return;
    }

    setSearch("");
    showUnselected({
      filters: { collection: [collectionId] },
      track: ["collection"],
      expand: collectionId,
    });
    dispatch(showModsTableCollection(undefined));
  }, [collectionId, dispatch, setSearch, showUnselected]);
};
