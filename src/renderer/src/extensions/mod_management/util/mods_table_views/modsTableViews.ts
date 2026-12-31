import type { VortexGameId } from "@vortex/shared";
import type { TFunction } from "i18next";

import type { ITableGroup, ITableSort } from "@/ui/components/table/Table.types";

import { MOD_TYPE as COLLECTION_TYPE } from "../../../collections/constants";
import type { IMod } from "../../types/IMod";
import type { IModWithState } from "../../types/IModProps";
import { sameItems } from "../keep_same_lists/keepSameLists";
import { modHasUpdate } from "../mod_has_update/modHasUpdate";
import modName from "../modName";
import {
  type IModsTableFilters,
  isFilteringMods,
  NO_COLLECTION,
  NO_MODS_TABLE_FILTERS,
} from "../mods_table_filters/modsTableFilters";
import { uploaderAvatar } from "../uploaderAvatar";

/** What the table shows for a mod beyond the mod itself, which changes without it. */
export interface IModRowState {
  /** Whether it's on, as its switch shows it: at once, before the mod catches up. */
  enabled: boolean;
  /** Whether its switch is busy, turning it on or off. */
  changing: boolean;
  /** Its versions, the mod first and alone when it has only the one; unset without grouping. */
  alternatives: IModWithState[] | undefined;
}

export interface IModRow extends IModRowState {
  /** The mod the row shows. */
  mod: IModWithState;
  /** Its display name, which the rows sort by. */
  name: string;
}

/** Builds a mod's row from what the table shows for it. */
export type ModRowFor = (mod: IModWithState) => IModRow;

/** A row with nothing but the mod: on as the mod says, idle, with no other versions. */
const plainRow: ModRowFor = (mod) => ({
  mod,
  name: displayName(mod),
  enabled: !!mod.enabled,
  changing: false,
  alternatives: undefined,
});

/**
 * Each mod's row, kept as the same object while the mod and what's shown for it are, so a row
 * draws again only when it changes. Its versions are compared item by item, as they come in a
 * new list each time the mods are rebuilt. `forget` drops the rows of mods no longer listed.
 */
export const makeModRowCache = () => {
  const rows = new Map<string, IModRow>();

  const rowFor = (mod: IModWithState, state: IModRowState): IModRow => {
    const kept = rows.get(mod.id);
    if (
      kept?.mod === mod &&
      kept.enabled === state.enabled &&
      kept.changing === state.changing &&
      sameItems(kept.alternatives, state.alternatives)
    ) {
      return kept;
    }
    const row = { ...state, mod, name: kept?.mod === mod ? kept.name : displayName(mod) };
    rows.set(mod.id, row);
    return row;
  };

  const forget = (listed: { [modId: string]: unknown }) => {
    for (const id of rows.keys()) {
      if (!listed[id]) {
        rows.delete(id);
      }
    }
  };

  return Object.assign(rowFor, { forget });
};

export interface IModGroup extends ITableGroup<IModRow> {
  /** The collection the group is for, if it's one; its picture goes on the group's row. */
  collection?: IMod;
  /** For an author's group, their avatar; `src` unset when it isn't known whose face. */
  avatar?: { src?: string };
}

/** What the table groups the mods by: "none" lists them flat, otherwise a column's id. */
export type ModsTableGrouping = string;

/** A column the table can group by, from the value it gives each row. */
export interface IModsTableGroupingColumn {
  id: string;
  header: string;
  /** The values a row is grouped under, each keying a group; "" or [] for none. */
  groupBy: (row: IModRow) => string | readonly string[];
  /** Values whose groups come first, in this order; the rest follow by name. */
  groupOrder?: readonly string[];
  /** The name a value's group shows, for values that are ids; the value itself, without one. */
  groupValueLabel?: (value: string) => string;
  /** The name of the group for rows without a value, whole, as languages don't build it alike. */
  noValueLabel?: string;
}

/** How a view starts out, before the user changes it. */
export interface IModsTableViewDefaults {
  /** How its mods are sorted. */
  sort: ITableSort;
  /** Which mods it shows. */
  filters: IModsTableFilters;
  /** What its mods are grouped by. */
  grouping: ModsTableGrouping;
  /** The toggleable columns it shows, by id; the rest are hidden. */
  columns: string[];
}

export interface IModsTableView {
  /** Stable, unique, and language-independent, so a choice of view can be stored. */
  id: string;
  /** The view's name: its translation key for a built-in one, as the user typed it for their own. */
  label: string;
  defaults: IModsTableViewDefaults;
  /** Whether it's one of the user's own, which has no defaults to reset to. */
  isCustom?: boolean;
}

/**
 * What the table shows while no view is selected: what it was asked to show, as the view it came
 * from looked, and changes since, none of them saved to any view.
 */
export interface IModsTableUnselectedView {
  /** The game it's for; another game's opens its selected view. */
  gameId: VortexGameId;
  /** Which mods it shows, the active game's categories and collections among them. */
  filters: IModsTableFilters;
  /** How its mods are sorted. */
  sort: ITableSort;
  /** What it groups by. */
  grouping: ModsTableGrouping;
  /** Whether each of the table's columns is shown. */
  columns: { [columnId: string]: boolean };
  /** The columns' widths. */
  widths: { [columnId: string]: number };
  /** The collapsed groups' ids. */
  collapsed: string[];
}

/** A built-in view, which is only offered while it has something to show. */
interface IBuiltInModsTableView extends IModsTableView {
  /** Whether to offer it for these mods; always, without one. */
  isAvailable?: (mods: { [id: string]: IModWithState }) => boolean;
}

const BASE_COLUMNS = ["version", "installTime"];

/** By name, A to Z: how every view sorts until the user sorts it otherwise. */
export const BY_NAME: ITableSort = { columnId: "name", direction: "ascending" };

/** How a view the user makes starts out. */
export const NEW_VIEW_DEFAULTS: IModsTableViewDefaults = {
  sort: BY_NAME,
  filters: NO_MODS_TABLE_FILTERS,
  grouping: "none",
  columns: BASE_COLUMNS,
};

/** Whether the game has a collection, installed or being made in the workshop. */
export const hasCollections = (mods: { [id: string]: IModWithState }): boolean =>
  Object.values(mods).some((mod) => mod.type === COLLECTION_TYPE);

/** The views every user has, in order, each offered while it has anything to show. */
export const MODS_TABLE_VIEWS: IBuiltInModsTableView[] = [
  {
    id: "all",
    label: "modsTable::views::all",
    defaults: {
      sort: BY_NAME,
      filters: NO_MODS_TABLE_FILTERS,
      grouping: "none",
      columns: BASE_COLUMNS,
    },
  },
  {
    id: "status",
    label: "modsTable::views::status",
    defaults: {
      sort: BY_NAME,
      filters: NO_MODS_TABLE_FILTERS,
      grouping: "status",
      columns: BASE_COLUMNS,
    },
  },
  {
    id: "updates",
    label: "modsTable::views::updates",
    defaults: {
      sort: BY_NAME,
      filters: NO_MODS_TABLE_FILTERS,
      grouping: "version",
      columns: BASE_COLUMNS,
    },
    isAvailable: (mods) =>
      Object.values(mods).some((mod) => mod.state === "installed" && modHasUpdate(mod)),
  },
  {
    id: "categories",
    label: "modsTable::views::categories",
    defaults: {
      sort: BY_NAME,
      filters: NO_MODS_TABLE_FILTERS,
      grouping: "category",
      columns: BASE_COLUMNS,
    },
  },
  {
    id: "collections",
    label: "modsTable::views::collections",
    defaults: {
      sort: BY_NAME,
      filters: NO_MODS_TABLE_FILTERS,
      grouping: "collection",
      columns: ["version", "collection", "installTime"],
    },
    isAvailable: hasCollections,
  },
];

/** The built-in views to offer for these mods, in order. */
export const availableViews = (mods: { [id: string]: IModWithState }): IModsTableView[] =>
  MODS_TABLE_VIEWS.filter((view) => view.isAvailable?.(mods) ?? true);

/**
 * The name the table shows for a mod. One with no name, like a finished download that
 * isn't installed or a collection without attributes, goes by its id.
 */
export const displayName = (mod: IMod): string => modName(mod) ?? mod.id;

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

const toRows = (mods: IModWithState[], rowFor: ModRowFor): IModRow[] =>
  mods.map(rowFor).sort(byName);

// Every view's rows; a collection heads its group instead, so it's never one.
const installedMods = (mods: { [id: string]: IModWithState }, rowFor: ModRowFor) =>
  toRows(
    Object.values(mods).filter((mod) => mod.type !== COLLECTION_TYPE),
    rowFor,
  );

// Pushes rather than copies, so a large group costs one pass, not a copy per row.
const addRow = (groups: Map<string, IModRow[]>, key: string, row: IModRow) => {
  const rows = groups.get(key);

  if (!rows) {
    groups.set(key, [row]);
    return;
  }

  rows.push(row);
};

// A group for the mods that fit no other, first, when there are any.
const ungroupedFirst = (id: string, label: string, rows: IModRow[]): IModGroup[] =>
  rows.length > 0 ? [{ id, label, rows }] : [];

/** The id of the Collection grouping's group of mods in no collection. */
export const NO_COLLECTION_GROUP = "no-collection";

/**
 * The mods from no collection, then the mods grouped by the collections they came from.
 * Without a collection there's nothing to group by, so that's undefined.
 */
const groupByCollection = (
  mods: { [id: string]: IModWithState },
  t: TFunction,
  memberships: { [modId: string]: IMod[] },
  rowFor: ModRowFor,
): IModGroup[] | undefined => {
  const byCollection = new Map<string, IModRow[]>();
  const ungrouped: IModRow[] = [];

  installedMods(mods, rowFor).forEach((row) => {
    const members = memberships[row.mod.id] ?? [];

    if (members.length === 0) {
      ungrouped.push(row);
      return;
    }

    // A collection can list the same mod more than once, but it's one row in its group.
    new Set(members.map((member) => member.id)).forEach((id) => addRow(byCollection, id, row));
  });

  const collectionGroups = Object.values(mods)
    .filter((mod) => mod.type === COLLECTION_TYPE)
    .map((collection) => ({ collection, name: displayName(collection) }))
    .sort(byName)
    .map(({ collection, name }) => ({
      id: collection.id,
      label: name,
      collection,
      image: collection.attributes?.pictureUrl,
      rows: byCollection.get(collection.id) ?? [],
    }));

  if (collectionGroups.length === 0) {
    return undefined;
  }

  return [
    ...ungroupedFirst(NO_COLLECTION_GROUP, t("modsTable::groups::noCollection"), ungrouped),
    ...collectionGroups,
  ];
};

/**
 * The author's avatar, from a mod they uploaded themselves. Only the uploader's is known,
 * and the author can be someone else, so a mod uploaded by another name says nothing
 * about the author's face.
 */
const authorAvatar = (author: string, rows: IModRow[]): string | undefined => {
  const attributes = rows.find(
    ({ mod }) =>
      mod.attributes?.uploader === author &&
      (!!mod.attributes?.uploaderAvatar || !!mod.attributes?.uploaderId),
  )?.mod.attributes;

  if (attributes === undefined) {
    return undefined;
  }

  return uploaderAvatar(attributes);
};

/** The mods with no author, then the mods grouped by author, by name. */
const groupByAuthor = (
  mods: { [id: string]: IModWithState },
  t: TFunction,
  rowFor: ModRowFor,
): IModGroup[] => {
  const byAuthor = new Map<string, IModRow[]>();
  const unknown: IModRow[] = [];

  installedMods(mods, rowFor).forEach((row) => {
    const author = row.mod.attributes?.author?.trim();

    if (!author) {
      unknown.push(row);
      return;
    }

    addRow(byAuthor, author, row);
  });

  const authorGroups = Array.from(byAuthor, ([author, rows]) => {
    const src = authorAvatar(author, rows);
    return { id: `author:${author}`, label: author, rows, avatar: { src }, image: src };
  }).sort((a, b) => a.label.localeCompare(b.label));

  // No one to show, but the same place for it, so the names line up.
  const noAuthor = ungroupedFirst("no-author", t("modsTable::groups::noAuthor"), unknown).map(
    (group) => ({
      ...group,
      avatar: {},
    }),
  );

  return [...noAuthor, ...authorGroups];
};

/**
 * The mods with no value for the column first, then the mods by its values: those in its
 * `groupOrder` in that order, then the rest by name. A mod with several values is in each.
 */
const groupByColumn = (
  mods: { [id: string]: IModWithState },
  column: IModsTableGroupingColumn,
  t: TFunction,
  rowFor: ModRowFor,
): IModGroup[] => {
  const byValue = new Map<string, IModRow[]>();
  const none: IModRow[] = [];

  installedMods(mods, rowFor).forEach((row) => {
    const values = ([] as string[])
      .concat(column.groupBy(row))
      .map((value) => value.trim())
      .filter(Boolean);

    if (!values.length) {
      none.push(row);
      return;
    }

    new Set(values).forEach((value) => addRow(byValue, value, row));
  });

  const order = column.groupOrder ?? [];
  // Unlisted values rank after every listed one, then fall back to their names.
  const rank = (value: string) => (order.includes(value) ? order.indexOf(value) : order.length);

  const valueGroups = Array.from(byValue, ([value, rows]) => ({
    value,
    group: { id: `${column.id}:${value}`, label: column.groupValueLabel?.(value) ?? value, rows },
  }))
    .sort((a, b) => rank(a.value) - rank(b.value) || a.group.label.localeCompare(b.group.label))
    .map(({ group }) => group);

  const noValue = ungroupedFirst(
    `no-${column.id}`,
    column.noValueLabel ?? t("modsTable::groups::noValue"),
    none,
  );

  return [...noValue, ...valueGroups];
};

/**
 * The groups for a grouping, or undefined for a flat list of every mod. Collections and
 * authors have groups of their own, with pictures; any other column groups by its values.
 * Collections group by `memberships`, from collectionsByMod, worked out once by the caller;
 * `rowFor` builds each row, from the cache the table keeps.
 */
export const groupMods = (
  mods: { [id: string]: IModWithState },
  grouping: ModsTableGrouping,
  t: TFunction,
  memberships: { [modId: string]: IMod[] },
  column?: IModsTableGroupingColumn,
  rowFor: ModRowFor = plainRow,
): IModGroup[] | undefined => {
  if (grouping === "collection") {
    return groupByCollection(mods, t, memberships, rowFor);
  }

  if (grouping === "author") {
    return groupByAuthor(mods, t, rowFor);
  }

  if (column !== undefined && column.id === grouping) {
    return groupByColumn(mods, column, t, rowFor);
  }

  return undefined;
};

/** Every mod but the collections, which head groups rather than list as rows, by name. */
export const allModRows = (
  mods: { [id: string]: IModWithState },
  rowFor: ModRowFor = plainRow,
): IModRow[] => installedMods(mods, rowFor);

export interface ISharedMods {
  /** The group's mods other collections have too. */
  rows: IModRow[];
  /** The names of those other collections, by name. */
  collections: string[];
}

/**
 * The group's mods that also belong to a collection other than the group's own, and
 * those collections: what disabling the group would take from them.
 */
export const sharedMods = (
  group: IModGroup,
  memberships: { [modId: string]: IMod[] },
): ISharedMods => {
  const collections = new Map<string, string>();

  const rows = group.rows.filter(({ mod }) => {
    const others = (memberships[mod.id] ?? []).filter(
      (collection) => collection.id !== group.collection?.id,
    );
    others.forEach((collection) => collections.set(collection.id, displayName(collection)));
    return others.length > 0;
  });

  return { rows, collections: Array.from(collections.values()).sort((a, b) => a.localeCompare(b)) };
};

/** A group's mods that other groups of the same grouping have too, and those groups. */
export interface IModsInOtherGroups {
  /** The group's mods that are in another group as well. */
  rows: IModRow[];
  /** The names of those other groups, by name. */
  groups: string[];
}

/**
 * The group's mods that are in other groups too, as a column with several values per mod puts
 * them, and those groups: what disabling the group would also turn off there.
 */
export const modsInOtherGroups = (
  group: IModGroup,
  groups: readonly IModGroup[],
): IModsInOtherGroups => {
  const groupsByMod = new Map<string, IModGroup[]>();
  groups
    .filter((other) => other.id !== group.id)
    .forEach((other) =>
      other.rows.forEach(({ mod }) => {
        const list = groupsByMod.get(mod.id);
        if (list) {
          list.push(other);
          return;
        }
        groupsByMod.set(mod.id, [other]);
      }),
    );

  const names = new Map<string, string>();
  const rows = group.rows.filter(({ mod }) => {
    const others = groupsByMod.get(mod.id) ?? [];
    others.forEach((other) => names.set(other.id, other.label));
    return !!others.length;
  });

  return { rows, groups: Array.from(names.values()).sort((a, b) => a.localeCompare(b)) };
};

/** The groups to filter, and what by. */
export interface IFilterGroupsOptions {
  /** The table's groups for the filtered mods; undefined for a flat list. */
  groups: IModGroup[] | undefined;
  /** What the table is grouped by. */
  grouping: ModsTableGrouping;
  /** The open view's filters. */
  filters: IModsTableFilters;
}

/**
 * The groups to show: while a filter narrows the mods, those it leaves rows in. Grouped by
 * collection with collections ticked, only theirs, Not in a collection's being the no-collection
 * group, as others list only the ticked collections' mods they share; a ticked collection's group
 * stays with no rows, so one not yet installed still shows.
 */
export const filterGroups = ({ groups, grouping, filters }: IFilterGroupsOptions) => {
  if (!groups || !isFilteringMods(filters)) {
    return groups;
  }

  if (grouping === "collection" && !!filters.collection.length) {
    return groups.filter((group) =>
      filters.collection.includes(group.id === NO_COLLECTION_GROUP ? NO_COLLECTION : group.id),
    );
  }

  return groups.filter((group) => !!group.rows.length);
};
