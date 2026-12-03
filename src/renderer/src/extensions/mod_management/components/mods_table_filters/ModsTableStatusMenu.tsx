import React from "react";
import { useTranslation } from "react-i18next";

import { FilterChoicesMenu } from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";

import {
  MODS_TABLE_STATUSES,
  type ModsTableStatus,
} from "../../util/mods_table_filters/modsTableFilters";

interface IModsTableStatusMenuProps {
  /** The statuses ticked. */
  status: ModsTableStatus[];
  /** Takes the statuses ticked after one's toggled. */
  onChange: (status: ModsTableStatus[]) => void;
  /** Puts Status back as the view has it; unset, there's no reset. */
  onReset?: () => void;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu. */
  onSelect: () => void;
}

/**
 * The Status filter's choices, any of them ticked, each toggling without closing the menu, as the
 * shared filter menu lays them out; with a reset while it differs from the view's own. Statuses are
 * passed on in their own order, whatever order they were ticked in.
 */
export const ModsTableStatusMenu = ({
  status,
  onChange,
  onReset,
  onClose,
  onSelect,
}: IModsTableStatusMenuProps) => {
  const { t } = useTranslation("mod_management");

  return (
    <FilterChoicesMenu
      choices={MODS_TABLE_STATUSES.map((value) => ({
        id: value,
        label: t(`modsTable::filters::${value}`),
        testId: `mods-table-status-${value}`,
      }))}
      label={t("modsTable::filters::status")}
      reset={onReset && { label: t("modsTable::filters::resetStatus"), onReset }}
      ticked={status}
      onChange={(ticked) => onChange(MODS_TABLE_STATUSES.filter((each) => ticked.includes(each)))}
      onClose={onClose}
      onSelect={onSelect}
    />
  );
};
