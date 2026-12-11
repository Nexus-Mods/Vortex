import type { TFunction } from "i18next";
import { useMemo, useRef, useState } from "react";

import { collectionsByMod } from "../../../collections/util/collectionsByMod";
import { makeCollectionModsResolver } from "../../../collections/util/resolveCollectionMods/resolveCollectionMods";
import type { IMod } from "../../types/IMod";
import type { IModWithState } from "../../types/IModProps";
import { keepSameLists } from "../../util/keep_same_lists/keepSameLists";
import {
  groupMods,
  type IModsTableGroupingColumn,
  type ModRowFor,
  type ModsTableGrouping,
} from "../../util/mods_table_views/modsTableViews";

/**
 * The installed collections each mod belongs to, by mod id. The resolver is kept, so a
 * change to the mods only retests those that changed against each collection; and the result,
 * while each mod's collections are the same, so what reads it doesn't change with every mod.
 */
export const useCollectionMemberships = (mods: { [id: string]: IModWithState }) => {
  const [resolveMembers] = useState(makeCollectionModsResolver);
  const previous = useRef<{ [modId: string]: IMod[] }>({});
  return useMemo(() => {
    previous.current = keepSameLists(previous.current, collectionsByMod(mods, resolveMembers));
    return previous.current;
  }, [mods, resolveMembers]);
};

/**
 * The table's groups for a grouping, or undefined for a flat list. Regroups when the
 * grouped-by column changes, not whenever any column does, and when `rowFor` does, as it does
 * on each switch, which can move a row to another Status group.
 */
export const useModsTableGroups = (
  mods: { [id: string]: IModWithState },
  grouping: ModsTableGrouping,
  groupable: IModsTableGroupingColumn[],
  memberships: ReturnType<typeof useCollectionMemberships>,
  t: TFunction,
  rowFor: ModRowFor,
) => {
  const groupColumn = groupable.find((column) => column.id === grouping);

  return useMemo(
    () => groupMods(mods, grouping, t, memberships, groupColumn, rowFor),
    [mods, grouping, t, memberships, groupColumn, rowFor],
  );
};
