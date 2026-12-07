import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { MOD_TYPE as COLLECTION_TYPE } from "@/extensions/collections/constants";
import {
  type CollectionMemberships,
  countModsByCollection,
  NO_COLLECTION,
} from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";
import { displayName } from "@/extensions/mod_management/util/mods_table_views/modsTableViews";
import {
  FilterChoicesMenu,
  type IFilterChoice,
} from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";

import type { IModWithState } from "../../types/IModProps";

interface IModsTableCollectionMenuProps {
  /** The game's mods before any filter, its collections among them, which the counts are of. */
  mods: { [id: string]: IModWithState };
  /** The collections each mod belongs to. */
  memberships: CollectionMemberships;
  /** The collection ids ticked. */
  collection: string[];
  /** Takes the collection ids ticked after one's toggled. */
  onChange: (collection: string[]) => void;
  /** Puts Collection back as the view has it; unset, there's no reset. */
  onReset?: () => void;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu. */
  onSelect: () => void;
}

/** The id of the one row for ticked collections no longer there, which no mod's can be. */
const GONE = ":gone";

/** A collection row's test id. */
const rowTestId = (id: string) => `mods-table-collection-${id}`;

/**
 * The Collection filter's choices: Not in a collection while a mod is in none and the game has a
 * collection; then every collection the game has, installed or being made in the workshop, by
 * name; then one row for any ticked that are no longer there, which unticks them all. Each choice
 * has its count; a row ticked when it opened stays until it opens again. With no collections, it
 * says so.
 */
export const ModsTableCollectionMenu = ({
  mods,
  memberships,
  collection,
  onChange,
  onReset,
  onClose,
  onSelect,
}: IModsTableCollectionMenuProps) => {
  const { t } = useTranslation("mod_management");
  const counts = useMemo(() => countModsByCollection(mods, memberships), [memberships, mods]);
  const [tickedOnOpen] = useState(collection);
  const kept = new Set([...tickedOnOpen, ...collection]);

  const collections = useMemo(
    () =>
      Object.values(mods)
        .filter((mod) => mod.type === COLLECTION_TYPE)
        .map((mod) => ({ id: mod.id, name: displayName(mod) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [mods],
  );

  const isGone = (id: string) => id !== NO_COLLECTION && !mods[id];
  const goneIds = [...kept].filter(isGone);
  const tickedGoneIds = collection.filter(isGone);
  const withoutGone = collection.filter((id) => !isGone(id));

  const rows: IFilterChoice[] = [
    ...collections.map(({ id, name }) => ({
      id,
      label: name,
      count: counts.get(id) ?? 0,
      testId: rowTestId(id),
    })),
    ...(goneIds.length
      ? [
          {
            id: GONE,
            label: t("modsTable::filters::collection::unknown"),
            count: 0,
            testId: rowTestId(GONE),
          },
        ]
      : []),
  ];

  const noCollectionCount = counts.get(NO_COLLECTION) ?? 0;
  const staticRows: IFilterChoice[] =
    (!!collections.length && !!noCollectionCount) || kept.has(NO_COLLECTION)
      ? [
          {
            id: NO_COLLECTION,
            label: t("modsTable::filters::collection::noCollection"),
            count: noCollectionCount,
            testId: rowTestId(NO_COLLECTION),
          },
        ]
      : [];

  return (
    <div className="contents" data-testid="mods-table-collection-menu">
      <FilterChoicesMenu
        choices={rows}
        emptyLabel={t("modsTable::filters::collection::none")}
        label={t("modsTable::filters::collection::label")}
        reset={onReset && { label: t("modsTable::filters::collection::reset"), onReset }}
        search={{
          label: t("modsTable::filters::collection::search"),
          placeholder: t("modsTable::filters::collection::searchPlaceholder"),
          noMatchesLabel: t("modsTable::filters::collection::noMatches"),
        }}
        staticChoices={staticRows}
        ticked={tickedGoneIds.length ? [...withoutGone, GONE] : collection}
        onChange={(ticked) =>
          onChange([
            ...ticked.filter((id) => id !== GONE),
            ...(ticked.includes(GONE) ? goneIds : []),
          ])
        }
        onClose={onClose}
        onSelect={onSelect}
      />
    </div>
  );
};
