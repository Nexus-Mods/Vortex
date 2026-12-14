import React from "react";
import { useTranslation } from "react-i18next";

import {
  MODS_TABLE_UPDATE_STATUSES,
  type ModsTableUpdateStatus,
} from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";
import type { IFilterChoicesReset } from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";
import { FilterReset } from "@/ui/components/filters/FilterReset";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";

interface IModsTableUpdateMenuProps {
  /** The update status picked. */
  update: ModsTableUpdateStatus;
  /** Takes the update status picked. */
  onChange: (update: ModsTableUpdateStatus) => void;
  /** Puts Update status back as the view has it, and what that says; unset, there's no reset. */
  reset?: IFilterChoicesReset;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu once a choice has been picked. */
  onSelect: () => void;
}

/**
 * The Update status filter's choices, the one picked checked, picking one closing the menu; with a
 * reset while it differs from the view's own.
 */
export const ModsTableUpdateMenu = ({
  update,
  onChange,
  reset,
  onClose,
  onSelect,
}: IModsTableUpdateMenuProps) => {
  const { t } = useTranslation("mod_management");
  const labels: Record<ModsTableUpdateStatus, string> = {
    all: t("modsTable::filters::update::all"),
    available: t("modsTable::filters::update::available"),
    current: t("modsTable::filters::update::current"),
  };

  return (
    <>
      <PopoverMenu
        actions={[
          MODS_TABLE_UPDATE_STATUSES.map((value) => ({
            label: labels[value],
            checked: update === value,
            onClick: () => onChange(value),
          })),
        ]}
        label={t("modsTable::filters::update::label")}
        onClose={onClose}
        onSelect={onSelect}
      />

      {!!reset && <FilterReset label={reset.label} onReset={reset.onReset} />}
    </>
  );
};
