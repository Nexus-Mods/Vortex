import React, { forwardRef, useContext } from "react";

import { dropdownItemBrandClass } from "@/ui/components/dropdown/dropdownItemBrand";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { IPopoverMenuItemProps } from "./PopoverMenu.types";
import { PopoverMenuItemContent } from "./PopoverMenuItemContent";
import { PopoverMenuPanelItem } from "./PopoverMenuPanelItem";
import { PopoverMenuSplitItem } from "./PopoverMenuSplitItem";
import { SafeAreaContext } from "./safe_area/safeArea";
import { menuInputOf, takeFocus } from "./takeFocus";

/** The row's role: a checkbox, one of a choice, or a plain item. */
const roleOf = ({ checked, selected }: { checked?: boolean; selected?: boolean }) => {
  if (selected !== undefined) {
    return "menuitemcheckbox";
  }

  if (checked !== undefined) {
    return "menuitemradio";
  }

  return "menuitem";
};

/**
 * One row of a {@link PopoverMenu}. A plain action runs and dismisses the menu; a checkbox row
 * runs and leaves it open; one with a panel opens it alongside instead; one with a `menu` runs
 * and has a "…" opening more actions. A `tooltip` shows while the row's hovered or focused.
 */
export const PopoverMenuItem = forwardRef<HTMLButtonElement, IPopoverMenuItemProps>(
  (
    {
      action,
      hasFocus,
      reservesBox,
      reservesChevron,
      setPosition,
      tabIndex,
      onTakeFocus,
      onSelect,
    },
    ref,
  ) => {
    const disabled = !!action.disabled || !!action.isLoading;
    // A disabled row with a pin or tooltip stays reachable, so it can still be pinned or explain
    // itself: only its action is off.
    const staysReachable = disabled && (!!action.pin || !!action.tooltip);
    const safeArea = useContext(SafeAreaContext);

    if (action.menu) {
      return (
        <PopoverMenuSplitItem
          action={action}
          disabled={disabled}
          hasFocus={hasFocus}
          menu={action.menu}
          ref={ref}
          reservesBox={reservesBox}
          setPosition={setPosition}
          tabIndex={tabIndex}
          onSelect={onSelect}
          onTakeFocus={onTakeFocus}
        />
      );
    }

    if (action.panel) {
      return (
        <PopoverMenuPanelItem
          action={action}
          disabled={disabled}
          hasFocus={hasFocus}
          panel={action.panel}
          ref={ref}
          reservesBox={reservesBox}
          setPosition={setPosition}
          tabIndex={tabIndex}
          onSelect={onSelect}
          onTakeFocus={onTakeFocus}
        />
      );
    }

    const row = (
      <button
        aria-checked={action.selected ?? action.checked}
        aria-current={action.isCurrent || undefined}
        aria-disabled={staysReachable || undefined}
        aria-posinset={setPosition?.posInSet}
        aria-setsize={setPosition?.setSize}
        className={joinClasses(["nxm-dropdown-item", dropdownItemBrandClass(action.brand)], {
          "nxm-dropdown-item-active": !!action.active,
          "nxm-dropdown-item-wraps": !!action.exclude,
          "nxm-dropdown-item-focus": hasFocus,
          "nxm-dropdown-item-current": !!action.isCurrent,
        })}
        data-shows-box-on-hover={action.showsBoxOnHover || undefined}
        data-testid={action.testId}
        disabled={disabled && !staysReachable}
        ref={ref}
        role={roleOf(action)}
        tabIndex={tabIndex}
        type="button"
        onClick={() => {
          if (staysReachable) {
            return;
          }
          action.onClick?.();
          if (action.selected === undefined) {
            onSelect();
          }
        }}
        onFocus={onTakeFocus}
        onMouseDown={(event) => {
          if (menuInputOf(event.currentTarget)) {
            event.preventDefault();
          }
        }}
        onMouseEnter={(event) => {
          const row = event.currentTarget;
          safeArea.hover(row, () => takeFocus({ row, onTakeFocus }));
        }}
        onMouseLeave={(event) => safeArea.leave(event.currentTarget)}
      >
        <PopoverMenuItemContent
          action={action}
          hasFocus={hasFocus}
          reservesBox={reservesBox}
          reservesChevron={reservesChevron}
          onSelect={onSelect}
        />
      </button>
    );

    if (!action.tooltip) {
      return row;
    }

    return <Tooltip content={action.tooltip}>{row}</Tooltip>;
  },
);

PopoverMenuItem.displayName = "PopoverMenuItem";
