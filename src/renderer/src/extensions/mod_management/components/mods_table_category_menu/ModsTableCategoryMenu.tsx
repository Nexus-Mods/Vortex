import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { useSelector } from "react-redux";

import { isFetchingCategories, knownCategories } from "@/extensions/category_management/selectors";
import { categoryChoicesBelowTopLevel } from "@/extensions/category_management/util/category_choices/categoryChoices";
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

/** A category row's test id. */
const rowTestId = (id: string) => `mods-table-category-${id}`;

/**
 * The Category filter's choices: the categories the game's mods are in, and any ticked that none
 * are, each with its count, in the user's order, searchable; No category above them while a mod
 * has none, or one the game's categories don't have. Until the game's categories are known it
 * says they're loading, or that they aren't available, rather than counting every mod as having
 * none.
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
  const choices = useSelector(categoryChoicesBelowTopLevel);
  const gameId = useSelector(activeGameId);
  const isFetching = useSelector((state: IState) => isFetchingCategories(state, gameId));
  const counts = useMemo(() => countModsByCategory(mods, categories), [categories, mods]);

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
      >
        <FilterChoicesMenu
          {...shared}
          choices={[]}
          noMatchesLabel={
            isFetching
              ? t("modsTable::filters::category::loading")
              : t("modsTable::filters::category::unavailable")
          }
        />
      </div>
    );
  }

  const rows: IFilterChoice[] = choices
    .filter(({ value }) => counts.has(value) || category.includes(value))
    .map(({ value, label }) => ({
      id: value,
      label,
      count: counts.get(value) ?? 0,
      testId: rowTestId(value),
    }));

  const noCategoryCount = counts.get(NO_CATEGORY) ?? 0;
  const staticRows: IFilterChoice[] =
    noCategoryCount || category.includes(NO_CATEGORY)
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
    <div className="contents" data-state="known" data-testid="mods-table-category-menu">
      <FilterChoicesMenu
        {...shared}
        choices={rows}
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
