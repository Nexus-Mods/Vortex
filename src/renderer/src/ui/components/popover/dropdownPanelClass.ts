import { joinClasses } from "@/ui/utils/joinClasses";

/** How wide a dropdown is: `md`, 240px, or `lg`, 288px, for long labels such as tags. */
export type IDropdownSize = "md" | "lg";

/** A popover panel's classes for a menu of the size given, `md` unless told otherwise. */
export const dropdownPanelClass = (size?: IDropdownSize) =>
  joinClasses(["nxm-popover-panel-dropdown"], { "nxm-popover-panel-dropdown-lg": size === "lg" });
