import type { ReactNode } from "react";

import type { IButtonBrand } from "@/ui/components/button/Button";
import type { IIconProp, IIconSource } from "@/ui/components/icon/Icon";
import type { IDropdownSize, IPopoverPanelRole } from "@/ui/components/popover/popoverPanelClass";
import type { XOr } from "@/ui/utils/types";

/**
 * The contents of the floating panel an action opens. Whatever rendered the action
 * anchors the panel to it (a toolbar button, or its row in a menu), so the panel
 * doesn't have to know where it was opened from.
 *
 * `close` dismisses the panel. `dismiss` also dismisses whatever the panel was
 * opened from, for a control that ends the interaction rather than adjusting
 * something: picking a destination should put the whole stack away, where toggling
 * a setting should leave it standing.
 */
export type IPopoverPanel = (props: { close: () => void; dismiss: () => void }) => ReactNode;

interface IMenuActionBase {
  /** Tells the row apart as its label changes, such as a count in it; its label stands in. */
  id?: string;
  /** The row's text, and its accessible name. */
  label: string;
  /** The icon before the label: a symbol or SVG path to draw, or a node, such as a logo. */
  icon?: IIconProp;
  /**
   * Turns the action off; a row with a pin stays reachable so it can still be pinned, and one with
   * a tooltip so it can still show it.
   */
  disabled?: boolean;
  /** Shown as the row's tooltip while it's hovered or focused, such as why it's off. */
  tooltip?: string;
  /** Turns the action off while something it started is under way, as `disabled` does. */
  isLoading?: boolean;
  /** What the panel is, for `aria-haspopup`: a "menu" opens as a submenu, a "dialog" by default. */
  panelRole?: IPopoverPanelRole;
  /** How wide its submenu is, `dynamic` unless given. */
  panelSize?: IDropdownSize;
  /** Colours the row for a brand, such as a premium action. */
  brand?: IButtonBrand;
  /** Shows a toggle as on, in the accent colour; its label says what activating it does next. */
  active?: boolean;
  /** A pin toggle at the row's end, for pinning the action outside the menu. */
  pin?: {
    /** Whether the action is pinned now, which picks the pin or unpin icon. */
    pinned: boolean;
    /** The toggle's accessible name. */
    label: string;
    /** Pins or unpins the action. */
    onToggle: () => void;
  };
  /** A button at the row's end, such as remove, that runs only itself and closes the menu. */
  control?: {
    /** The button's accessible name, and its tooltip. */
    label: string;
    /** Its icon. */
    icon: IIconSource;
    /** What it does. */
    onClick: () => void;
  };
  /** Makes the row one of a choice, checked while it's the one chosen; others keep the room. */
  checked?: boolean;
  /** Makes the row a checkbox, ticked while true, that toggles without closing the menu. */
  selected?: boolean;
  /** Shows its checkbox only while hovered, focused or ticked; +/− toggles always show. */
  showsBoxOnHover?: boolean;
  /** Makes a checkbox row include, with an exclude toggle beside it; `selected` is "included". */
  exclude?: {
    /** Whether it's excluded. */
    excluded: boolean;
    /** The toggle's accessible name, such as "Exclude AI Media". */
    label: string;
    /** Excludes it, or stops excluding it. */
    onToggle: () => void;
  };
  /** A number at the row's end, such as how many results the choice has; unset, there's none. */
  count?: number;
  /** Marks it with a dot, such as while a filter it opens is on. */
  hasPip?: boolean;
  /** A `data-testid` for its row. */
  testId?: string;
  /** Marks the row as the one in use, such as the open view; not a check or a toggle. */
  isCurrent?: boolean;
  /** A "…" at the row's end opening more actions, while the row runs its `onClick`. */
  menu?: {
    /** The "…"'s accessible name, and its submenu's. */
    label: string;
    /** The actions it opens, in groups. */
    actions: IMenuAction[][];
  };
}

/**
 * One activatable thing in a menu. Activating it either runs `onClick` or opens
 * `panel`; activation has a single meaning, so the two are mutually exclusive. A `menu`, the
 * "…" with more actions, goes only with `onClick`.
 */
export type IMenuAction = IMenuActionBase &
  XOr<{ onClick?: () => void }, { panel?: IPopoverPanel }>;

export interface IPopoverMenuItemProps {
  /** What the row shows, and runs or opens. */
  action: IMenuAction;
  /** Whether the row is the one the menu has focused, which it highlights. */
  hasFocus: boolean;
  /** Keeps a chevron's room on a row without one, so its pin lines up with a submenu row's. */
  reservesChevron: boolean;
  /** Keeps a checkbox's room on a row with no icon, so its label lines up with checkbox rows'. */
  reservesBox: boolean;
  /** The row's place in the tab order: the menu keeps its tab stop on the first row. */
  tabIndex: number;
  /** Its place among all the menu's rows, for a menu that doesn't render them all at once. */
  setPosition?: {
    /** Its position, from 1. */
    posInSet: number;
    /** How many rows the menu has. */
    setSize: number;
  };
  /** Tells the menu the row has taken focus. */
  onTakeFocus: () => void;
  /** Dismisses the menu once the row's action has run. */
  onSelect: () => void;
}
