import React, { useMemo } from "react";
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
import type { IFilterChoicesReset } from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";
import {
  FilterChoicesMenu,
  type IFilterChoice,
} from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";
import {
  GONE_CHOICE,
  useGoneChoice,
} from "@/ui/components/filters/use_gone_choice/useGoneChoice.hook";

import type { IModWithState } from "../../types/IModProps";

interface IModsTableCategoryMenuProps {
  /** The game's mods before any filter, which the counts are of. */
  mods: { [id: string]: IModWithState };
  /** The category ids ticked. */
  category: string[];
  /** Takes the category ids ticked after one's toggled. */
  onChange: (category: string[]) => void;
  /** Puts Category back as the view has it, and what that says; unset, there's no reset. */
  reset?: IFilterChoicesReset;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu. */
  onSelect: () => void;
}

/** A category row's test id. */
const rowTestId = (id: string) => `mods-table-category-${id}`;

/**
 * The Category filter's choices: No category while a mod has none, or one the game's categories
 * don't have; then the categories the mods are in, and any ticked, as nested menus as deep as the
 * user nested them, each parent heading its own submenu as a choice and kept, with no mods of its
 * own, to reach what's under it; then one row for any ticked the game no longer has, which unticks
 * them all. Where the game's own top level is the only one, it comes first and what's under it
 * takes its place. Each choice has its count; a row ticked when it opened stays until it opens
 * again. Until the game's categories are known it says they're loading, with a spinner, or that
 * they aren't available, rather than counting every mod as having none.
 */
export const ModsTableCategoryMenu = ({
  mods,
  category,
  onChange,
  reset,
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
  const {
    kept,
    gone,
    ticked,
    onChange: onTickedChange,
  } = useGoneChoice({
    ticked: category,
    isGone: (id) => id !== NO_CATEGORY && !!categories && !categories[id],
    label: t("modsTable::filters::category::unknown"),
    testId: rowTestId(GONE_CHOICE),
    onChange,
  });

  const shared = {
    label: t("modsTable::filters::category::label"),
    ticked,
    onChange: onTickedChange,
    reset,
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
          loadStatus={
            isFetching
              ? { status: "loading", label: t("modsTable::filters::category::loading") }
              : { status: "error", label: t("modsTable::filters::category::unavailable") }
          }
        />
      </div>
    );
  }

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
        choices={rows}
        emptyLabel={t("modsTable::filters::category::noneInUse")}
        search={{
          label: t("modsTable::filters::category::search"),
          placeholder: t("modsTable::filters::category::searchPlaceholder"),
          noMatchesLabel: t("modsTable::filters::category::noMatches"),
        }}
        staticChoices={staticRows}
      />
    </div>
  );
};
