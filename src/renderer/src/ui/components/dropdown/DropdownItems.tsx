import { MenuItems } from "@headlessui/react";
import React, { type ComponentProps } from "react";

import type { IDropdownSize } from "@/ui/components/popover/popoverPanelClass";
import { joinClasses } from "@/ui/utils/joinClasses";

type IDropdownItemsProps = ComponentProps<typeof MenuItems> & {
  /** How wide it is, `dynamic` unless given. */
  size?: IDropdownSize;
};

/**
 * The menu surface of a `Dropdown`. `anchor` hands positioning to Headless UI's
 * Floating UI integration, which also portals the panel — so it escapes any
 * clipping ancestor and flips itself when there's no room below. `gap` replaces
 * the margin the stylesheet used to carry. Pass `anchor` to place it elsewhere.
 */
export const DropdownItems = ({ className, size, ...props }: IDropdownItemsProps) => (
  <MenuItems
    anchor={{ gap: 4, to: "bottom end" }}
    className={joinClasses(["nxm-dropdown-items", className], {
      "nxm-dropdown-items-md": size === "md",
      "nxm-dropdown-items-lg": size === "lg",
    })}
    {...props}
  />
);
