import React from "react";
import { useTranslation } from "react-i18next";

import { Icon, IconSlot } from "@/ui/components/icon/Icon";
import { formatCount } from "@/ui/utils/format_count/formatCount";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { IMenuAction } from "./PopoverMenu.types";
import { PopoverMenuItemControl } from "./PopoverMenuItemControl";

/** The start of a row: include and exclude toggles, a checkbox's box, or its icon. */
const PopoverMenuItemLead = ({
  action,
  hasFocus,
  reservesBox,
}: {
  /** The row's action, which says what its start shows. */
  action: IMenuAction;
  /** Whether it's the row the keyboard is on, which makes its exclude toggle tabbable. */
  hasFocus: boolean;
  /** Keeps a checkbox's room where the row has no icon. */
  reservesBox: boolean;
}) => {
  if (action.exclude) {
    return (
      <span className="nxm-dropdown-item-toggles">
        <span
          aria-hidden
          className="nxm-dropdown-item-toggle"
          data-on={action.selected ? "" : undefined}
        >
          <Icon name="add" size="none" />
        </span>

        <PopoverMenuItemControl
          className="nxm-dropdown-item-toggle"
          hasFocus={hasFocus}
          icon="remove"
          label={action.exclude.label}
          pressed={action.exclude.excluded}
          onActivate={action.exclude.onToggle}
        />
      </span>
    );
  }

  if (action.selected !== undefined) {
    return (
      <span aria-hidden className="nxm-checkbox" data-checked={action.selected ? "" : undefined}>
        <Icon className="nxm-checkbox-icon nxm-checkbox-icon-check" name="check" size="none" />
      </span>
    );
  }

  if (!action.icon && reservesBox) {
    return <span aria-hidden className="nxm-dropdown-item-icon nxm-dropdown-item-box-room" />;
  }

  return <IconSlot className="nxm-dropdown-item-icon" hasPip={action.hasPip} icon={action.icon} />;
};

/**
 * What a row shows, either kind: its start (include and exclude toggles, a checkbox's box, or its
 * icon, with a pip when asked), and label, then its count, its control and pin, its check while
 * it's one of a choice, and its chevron, or the room for one unless a count ends the row.
 */
export const PopoverMenuItemContent = ({
  action,
  hasPanel = false,
  hasFocus,
  reservesBox,
  reservesChevron,
  onSelect,
}: {
  /** The row's action, which says what it shows. */
  action: IMenuAction;
  /** Whether it opens a panel, which shows its chevron. */
  hasPanel?: boolean;
  /** Whether it's the row the keyboard is on, which makes its controls tabbable. */
  hasFocus: boolean;
  /** Keeps a chevron's room on a row without one, so its controls line up. */
  reservesChevron: boolean;
  /** Keeps a checkbox's room on a row with no icon, so its label lines up with checkbox rows'. */
  reservesBox: boolean;
  /** Dismisses the menu once a control's action has run. */
  onSelect: () => void;
}) => {
  const { i18n } = useTranslation();

  return (
    <>
      <PopoverMenuItemLead action={action} hasFocus={hasFocus} reservesBox={reservesBox} />

      <span className="nxm-dropdown-item-label">{action.label}</span>

      {action.count !== undefined && (
        <span className="nxm-dropdown-item-count">
          <span className="sr-only">, </span>
          {formatCount({ count: action.count, language: i18n.language })}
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

      {(hasPanel || (reservesChevron && action.count === undefined)) && (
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
