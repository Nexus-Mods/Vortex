import React, { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { isFetchingCategories, knownCategories } from "@/extensions/category_management/selectors";
import { categoryChildren } from "@/extensions/category_management/util/category_children/categoryChildren";
import { hidesSoleTopLevel } from "@/extensions/category_management/util/category_choices/categoryChoices";
import {
  countModsByCategory,
  NO_CATEGORY,
} from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";
import { activeGameId } from "@/extensions/profile_management/selectors";
import type { IState } from "@/types/IState";
import {
  FilterChoicesMenu,
  type IFilterChoice,
} from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";

import type { IModWithState } from "../../types/IModProps";

interface IModsTableCategoryMenuProps {
  /** The game's mods before any filter, which the counts are of. */
  mods: { [id: string]: IModWithState };
  /** The category ids ticked. */
  category: string[];
  /** Takes the category ids ticked after one's toggled. */
  onChange: (category: string[]) => void;
  /** Puts Category back as the view has it; unset, there's no reset. */
  onReset?: () => void;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu. */
  onSelect: () => void;
}

/** The id of the one row for ticked categories the game no longer has, which no category's can be. */
const GONE = ":gone";

/** A category row's test id. */
const rowTestId = (id: string) => `mods-table-category-${id}`;

/**
 * The Category filter's choices: No category while a mod has none, or one the game's categories
 * don't have; then the categories the mods are in, and any ticked, as nested menus as deep as the
 * user nested them, each parent heading its own submenu as a choice and kept, with no mods of its
 * own, to reach what's under it; then one row for any ticked the game no longer has, which unticks
 * them all. Where the game's own top level is the only one, it comes first and what's under it
 * takes its place. Each choice has its count; a row ticked when it opened stays until it opens
 * again. Until the game's categories are known it says they're loading, or that they aren't
 * available, rather than counting every mod as having none.
 */
export const ModsTableCategoryMenu = ({
  mods,
  category,
  onChange,
  onReset,
  onClose,
  onSelect,
}: IModsTableCategoryMenuProps) => {
  const { t } = useTranslation("mod_management");
  const categories = useSelector(knownCategories);
  const hideTopLevel = useSelector(hidesSoleTopLevel);
  const gameId = useSelector(activeGameId);
  const isFetching = useSelector((state: IState) => isFetchingCategories(state, gameId));
  const counts = useMemo(() => countModsByCategory(mods, categories), [categories, mods]);
  const childIds = useMemo(() => categoryChildren(categories ?? {}), [categories]);
  const [tickedOnOpen] = useState(category);
  const kept = new Set([...tickedOnOpen, ...category]);

  const shared = {
    label: t("modsTable::filters::category::label"),
    ticked: category,
    onChange,
    reset: onReset && { label: t("modsTable::filters::category::reset"), onReset },
    onClose,
    onSelect,
  };

  if (!categories) {
    return (
      <div
        className="contents"
        data-state={isFetching ? "loading" : "unavailable"}
        data-testid="mods-table-category-menu"
        key="unknown"
      >
        <FilterChoicesMenu
          {...shared}
          choices={[]}
          noMatchesLabel={t("modsTable::filters::category::noMatches")}
          emptyLabel={
            isFetching
              ? t("modsTable::filters::category::loading")
              : t("modsTable::filters::category::unavailable")
          }
        />
      </div>
    );
  }

  const isGone = (id: string) => id !== NO_CATEGORY && !categories[id];
  const goneIds = [...kept].filter(isGone);
  const tickedGoneIds = category.filter(isGone);
  const gone: IFilterChoice[] = goneIds.length
    ? [
        {
          id: GONE,
          label: t("modsTable::filters::category::unknown"),
          count: 0,
          testId: rowTestId(GONE),
        },
      ]
    : [];

  const isShown = (id: string): boolean =>
    counts.has(id) || kept.has(id) || (childIds.get(id) ?? []).some(isShown);
  const row = (id: string): IFilterChoice => ({
    id,
    label: categories[id].name,
    count: counts.get(id) ?? 0,
    testId: rowTestId(id),
  });
  const node = (id: string): IFilterChoice => {
    const children = (childIds.get(id) ?? []).filter(isShown).map(node);
    return { ...row(id), ...(!!children.length && { children }) };
  };

  const rows: IFilterChoice[] = [
    ...(childIds.get("") ?? []).flatMap((id) => {
      if (!isShown(id)) {
        return [];
      }

      if (hideTopLevel && !categories[id].parentCategory && childIds.has(id)) {
        return [row(id), ...(childIds.get(id) ?? []).filter(isShown).map(node)];
      }

      return [node(id)];
    }),
    ...gone,
  ];

  const withoutGone = category.filter((id) => !isGone(id));
  const noCategoryCount = counts.get(NO_CATEGORY) ?? 0;
  const staticRows: IFilterChoice[] =
    noCategoryCount || kept.has(NO_CATEGORY)
      ? [
          {
            id: NO_CATEGORY,
            label: t("modsTable::filters::category::noCategory"),
            count: noCategoryCount,
            testId: rowTestId(NO_CATEGORY),
          },
        ]
      : [];

  return (
    <div className="contents" data-state="known" data-testid="mods-table-category-menu" key="known">
      <FilterChoicesMenu
        {...shared}
        ticked={tickedGoneIds.length ? [...withoutGone, GONE] : category}
        onChange={(ticked) =>
          onChange([
            ...ticked.filter((id) => id !== GONE),
            ...(ticked.includes(GONE) ? goneIds : []),
          ])
        }
        choices={rows}
        emptyLabel={t("modsTable::filters::category::noneInUse")}
        noMatchesLabel={t("modsTable::filters::category::noMatches")}
        search={{
          label: t("modsTable::filters::category::search"),
          placeholder: t("modsTable::filters::category::searchPlaceholder"),
        }}
        staticChoices={staticRows}
      />
    </div>
  );
};
