import { MOD_TYPE as COLLECTION_TYPE } from "../../../collections/constants";
import type { IModWithState } from "../../types/IModProps";
import { modHasUpdate } from "../mod_has_update/modHasUpdate";

/** A status the Mods table can be filtered to. */
export type ModsTableStatus = "enabled" | "disabled" | "uninstalled";

/** The statuses, in the Status submenu's order. */
export const MODS_TABLE_STATUSES: readonly ModsTableStatus[] = [
  "enabled",
  "disabled",
  "uninstalled",
];

/**
 * Which mods the Update status filter shows: every one, installed ones with an update out, or
 * installed ones without.
 */
export type ModsTableUpdateStatus = "all" | "available" | "current";

/** The update statuses, in the Update status submenu's order. */
export const MODS_TABLE_UPDATE_STATUSES: readonly ModsTableUpdateStatus[] = [
  "all",
  "available",
  "current",
];

/** What a view filters the mods by. */
export interface IModsTableFilters {
  /** The statuses to show; none ticked shows every mod. */
  status: ModsTableStatus[];
  /** The update status to show; `"all"` shows every mod. */
  update: ModsTableUpdateStatus;
}

/** No filter narrowing the mods: every view's default. */
export const NO_MODS_TABLE_FILTERS: IModsTableFilters = { status: [], update: "all" };

/** Which filters differ between two sets, a filter's values compared in any order. */
export const changedFilterKeys = (
  filters: IModsTableFilters,
  from: IModsTableFilters,
): Array<keyof IModsTableFilters> => {
  const sameStatus =
    filters.status.length === from.status.length &&
    filters.status.every((status) => from.status.includes(status));

  return [
    ...(sameStatus ? [] : (["status"] as const)),
    ...(filters.update === from.update ? [] : (["update"] as const)),
  ];
};

/** Whether any filter narrows the mods. */
export const isFilteringMods = (filters: IModsTableFilters): boolean =>
  changedFilterKeys(filters, NO_MODS_TABLE_FILTERS).length > 0;

/** A mod's status for the filter; one installing has none, as no filter hides it. */
const statusOf = (
  mod: IModWithState,
  isEnabled: (mod: IModWithState) => boolean,
): ModsTableStatus => {
  if (mod.state === "downloaded") {
    return "uninstalled";
  }

  return isEnabled(mod) ? "enabled" : "disabled";
};

/**
 * Whether a mod shows under an update status. Only installed mods have one, as the table offers
 * updates for no others: a mod that's only downloaded shows under `"all"` alone.
 */
const showsUnderUpdate = (mod: IModWithState, update: ModsTableUpdateStatus): boolean => {
  if (update === "all") {
    return true;
  }

  return mod.state === "installed" && modHasUpdate(mod) === (update === "available");
};

/**
 * The mods every filter keeps, the same mods while none narrows them. Installing mods and
 * collections, whose groups head their members, always stay.
 */
export const filterMods = (
  mods: { [id: string]: IModWithState },
  filters: IModsTableFilters,
  isEnabled: (mod: IModWithState) => boolean,
): { [id: string]: IModWithState } => {
  if (!isFilteringMods(filters)) {
    return mods;
  }

  return Object.fromEntries(
    Object.entries(mods).filter(([, mod]) => {
      if (mod.type === COLLECTION_TYPE || mod.state === "installing") {
        return true;
      }

      const keptByStatus =
        filters.status.length === 0 || filters.status.includes(statusOf(mod, isEnabled));

      return keptByStatus && showsUnderUpdate(mod, filters.update);
    }),
  );
};
