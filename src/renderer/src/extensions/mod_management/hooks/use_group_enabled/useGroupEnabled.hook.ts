import { useCallback, useState } from "react";

import type { IMod } from "../../types/IMod";
import {
  type IModGroup,
  type IModRow,
  type IModsInOtherGroups,
  type ISharedMods,
  modsInOtherGroups,
  sharedMods,
} from "../../util/mods_table_views/modsTableViews";

/** A group being disabled, while the user decides about the mods it shares. */
interface IPendingDisable {
  /** The group being turned off. */
  group: IModGroup;
  /** Its mods other collections have too, and those collections' names. */
  shared: ISharedMods;
  /** Its mods other groups of the grouping have too, and those groups' names. */
  inOtherGroups: IModsInOtherGroups;
}

/** What a group's switch acts on and asks about. */
export interface IGroupEnabledOptions {
  /** The installed collections each mod belongs to, by mod id. */
  memberships: { [modId: string]: IMod[] };
  /** The table's groups now; none while grouped by collection, which `memberships` covers. */
  groups: () => readonly IModGroup[] | undefined;
  /** Enables or disables these mods. */
  setEnabled: (modIds: string[], enabled: boolean) => void;
}

const NO_OTHER_GROUPS: IModsInOtherGroups = { rows: [], groups: [] };

const modIds = (rows: IModRow[]) => rows.map(({ mod }) => mod.id);

/** A group's mods, and its collection's own, which no row switches. */
const groupModIds = ({ collection, rows }: IModGroup) =>
  collection ? [collection.id, ...modIds(rows)] : modIds(rows);

/**
 * Enables or disables a group's mods from its switch. Turning one off waits, as `pending`,
 * while other collections or other groups share some of its mods, for the user to disable them
 * all or keep the shared ones.
 */
export const useGroupEnabled = ({ memberships, groups, setEnabled }: IGroupEnabledOptions) => {
  const [pending, setPending] = useState<IPendingDisable>();

  const setGroupEnabled = useCallback(
    (group: IModGroup, enabled: boolean) => {
      if (enabled) {
        setEnabled(groupModIds(group), enabled);
        return;
      }

      const shared = sharedMods(group, memberships);
      const others = groups();
      const inOtherGroups = others ? modsInOtherGroups(group, others) : NO_OTHER_GROUPS;
      if (!shared.rows.length && !inOtherGroups.rows.length) {
        setEnabled(groupModIds(group), enabled);
        return;
      }

      setPending({ group, shared, inOtherGroups });
    },
    [groups, memberships, setEnabled],
  );

  const disablePending = (keepShared: boolean) => {
    if (!pending) {
      return;
    }

    const keep = new Set(
      keepShared ? [...modIds(pending.shared.rows), ...modIds(pending.inOtherGroups.rows)] : [],
    );
    setEnabled(
      groupModIds(pending.group).filter((id) => !keep.has(id)),
      false,
    );
    setPending(undefined);
  };

  const cancelPending = () => setPending(undefined);

  return { setGroupEnabled, pending, disablePending, cancelPending };
};
