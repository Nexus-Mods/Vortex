import { createContext } from "react";

import { joinClasses } from "@/ui/utils/joinClasses";

/**
 * How wide a dropdown is: `dynamic`, sized to its rows between 208px and 288px; `md`, 240px; or
 * `lg`, 288px, for long labels such as tags.
 */
export type IDropdownSize = "dynamic" | "md" | "lg";

/** What a popover panel holds: menu rows, or a dialog's controls. */
export type IPopoverPanelRole = "dialog" | "menu";

interface IPopoverPanelClassOptions {
  /** What the panel holds, `dialog` unless given. */
  role?: IPopoverPanelRole;
  /** For a menu: how wide it is, `dynamic` unless given. */
  size?: IDropdownSize;
}

/** A popover panel's classes for what it holds and, for a menu, how wide it is. */
export const popoverPanelClass = ({
  role = "dialog",
  size = "dynamic",
}: IPopoverPanelClassOptions = {}) => {
  if (role === "dialog") {
    return "nxm-popover-panel-controls";
  }

  return joinClasses(["nxm-popover-panel-dropdown"], {
    "nxm-popover-panel-dropdown-md": size === "md",
    "nxm-popover-panel-dropdown-lg": size === "lg",
  });
};

/** Whether a className from `popoverPanelClass` fixes the panel's width at `md` or `lg`. */
export const isFixedWidthPanelClass = (className: string) =>
  className
    .split(/\s+/)
    .some(
      (name) =>
        name === "nxm-popover-panel-dropdown-md" || name === "nxm-popover-panel-dropdown-lg",
    );

/** Whether the popover panel around it has a fixed width; unset outside a panel. */
export const PanelFixedWidthContext = createContext<boolean | undefined>(undefined);
