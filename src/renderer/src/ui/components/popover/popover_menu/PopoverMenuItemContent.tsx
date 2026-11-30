import React from "react";
import { useTranslation } from "react-i18next";

import { Icon, IconSlot } from "@/ui/components/icon/Icon";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { IMenuAction } from "./PopoverMenu.types";
import { PopoverMenuItemControl } from "./PopoverMenuItemControl";

/**
 * What a row shows, either kind: its icon, with a pip when asked, or a checkbox's box, and label,
 * then its count, its control and pin, its check while it's one of a choice, and its chevron, or the
 * room for one.
 */
export const PopoverMenuItemContent = ({
  action,
  hasPanel = false,
  hasFocus,
  reservesChevron,
  onSelect,
}: {
  action: IMenuAction;
  hasPanel?: boolean;
  hasFocus: boolean;
  reservesChevron: boolean;
  onSelect: () => void;
}) => {
  const { i18n } = useTranslation();

  return (
    <>
      {action.selected === undefined ? (
        <IconSlot className="nxm-dropdown-item-icon" hasPip={action.hasPip} icon={action.icon} />
      ) : (
        <span aria-hidden className="nxm-checkbox" data-checked={action.selected ? "" : undefined}>
          <Icon className="nxm-checkbox-icon nxm-checkbox-icon-check" name="check" size="none" />
        </span>
      )}

      <span className="nxm-dropdown-item-label">{action.label}</span>

      {action.count !== undefined && (
        <span className="nxm-dropdown-item-count">
          <span className="sr-only">, </span>
          {new Intl.NumberFormat(i18n.language).format(action.count)}
        </span>
      )}

      {!!action.control && (
        <PopoverMenuItemControl
          showTooltip
          hasFocus={hasFocus}
          icon={action.control.icon}
          label={action.control.label}
          onActivate={() => {
            action.control?.onClick();
            onSelect();
          }}
        />
      )}

      {!!action.pin && (
        <PopoverMenuItemControl
          hasFocus={hasFocus}
          icon={{ name: action.pin.pinned ? "keep" : "keep_off", filled: action.pin.pinned }}
          label={action.pin.label}
          pressed={action.pin.pinned}
          onActivate={action.pin.onToggle}
        />
      )}

      {action.checked !== undefined && (
        <Icon
          className={joinClasses("nxm-dropdown-item-icon", {
            "nxm-dropdown-item-check-hidden": !action.checked,
          })}
          name="check"
          size="none"
        />
      )}

      {(hasPanel || reservesChevron) && (
        <Icon
          className={joinClasses("nxm-dropdown-item-icon", {
            "nxm-dropdown-item-chevron-hidden": !hasPanel,
          })}
          name="chevron_right"
          size="none"
        />
      )}
    </>
  );
};
