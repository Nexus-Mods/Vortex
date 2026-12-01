import { PopoverButton as HeadlessPopoverButton } from "@headlessui/react";
import React from "react";

import { Popover } from "@/ui/components/popover/Popover";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { popoverPanelClass } from "@/ui/components/popover/popoverPanelClass";
import { OVERFLOW_CONTROL_ATTRIBUTE } from "@/ui/utils/use_overflow_items/useOverflowItems.hook";

interface IViewOverflowButtonProps {
  /** Its text, such as "+3 more". */
  label: string;
  /** Its accessible name while the open view is in its menu, naming it, as only its look shows it. */
  activeLabel?: string;
  /** The menu's accessible name. */
  menuLabel: string;
  /** The views that didn't fit, as menu rows in groups: the built-in views, then the user's own. */
  groups: IMenuAction[][];
  /** Whether the open view is among them, which lights the button as the open view's would be. */
  isActive: boolean;
  /** Its place in the picker's Tab order: its stop while the open view is in its menu. */
  tabIndex: number;
  /** Tells the picker it took focus, so its Tab stop follows. */
  onFocus: () => void;
  /** Rules it off from the built-in views before it, while it holds only the user's own. */
  hasDivider: boolean;
}

/**
 * The view picker's "+N more", a pill like the views beside it, opening a menu of the views that
 * didn't fit. While the open view is in that menu, the pill is lit as the open view would be, and
 * its accessible name says which view that is.
 */
export const ViewOverflowButton = ({
  label,
  activeLabel,
  menuLabel,
  groups,
  isActive,
  tabIndex,
  onFocus,
  hasDivider,
}: IViewOverflowButtonProps) => (
  <Popover className="nxm-view-picker-item" {...{ [OVERFLOW_CONTROL_ATTRIBUTE]: true }}>
    {hasDivider && <span aria-hidden className="nxm-view-picker-divider" />}

    <HeadlessPopoverButton
      aria-haspopup="menu"
      aria-label={activeLabel}
      className="nxm-view-button"
      data-current={isActive || undefined}
      data-testid="view-picker-more"
      tabIndex={tabIndex}
      onFocus={onFocus}
    >
      {label}
    </HeadlessPopoverButton>

    <PopoverPanel
      anchor={{ gap: 4, to: "bottom start" }}
      className={popoverPanelClass({ role: "menu", size: "md" })}
    >
      {({ close }) => <PopoverMenu actions={groups} label={menuLabel} onSelect={close} />}
    </PopoverPanel>
  </Popover>
);
