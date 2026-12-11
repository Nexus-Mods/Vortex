import { useCallback, useEffect, useState } from "react";
import { useDispatch, useSelector } from "react-redux";

import type { IState } from "@/types/IState";

import { focusModsTableMod } from "../../actions/session";
import type { IModRow } from "../../util/mods_table_views/modsTableViews";

const focusedModId = (state: IState) => state.session.mods?.focusedModId;

/**
 * The new table is asked to show a mod, which it scrolls to and selects, then drops the request.
 * A search could hide it, so a new request clears it once; a filter could hide it, so a request
 * for one it hides clears the filters. A request for a mod not in the table is dropped.
 *
 * `rows` are all the table's, not only those a search or filter leaves.
 */
export const useModsTableFocusRequest = ({
  rows,
  search,
  setSearch,
  isFilteredOut,
  clearFilters,
}: {
  rows: IModRow[];
  search: string;
  setSearch: (search: string) => void;
  isFilteredOut: (modId: string) => boolean;
  clearFilters: () => void;
}) => {
  const dispatch = useDispatch();
  const focusModId = useSelector(focusedModId);
  const onModFocused = useCallback(() => dispatch(focusModsTableMod(undefined)), [dispatch]);
  const request = focusModId;
  const [searchClearedFor, setSearchClearedFor] = useState<string>();

  if (request !== searchClearedFor) {
    setSearchClearedFor(request);
    if (request && search !== "") {
      setSearch("");
    }
  }

  useEffect(() => {
    if (!focusModId) {
      return;
    }

    if (!rows.some((row) => row.mod.id === focusModId)) {
      onModFocused();
      return;
    }

    if (isFilteredOut(focusModId)) {
      clearFilters();
    }
  }, [clearFilters, focusModId, isFilteredOut, onModFocused, rows]);

  return { focusModId, onModFocused };
};
