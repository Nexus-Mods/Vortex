import React, { type RefObject, useEffect, useRef } from "react";

import { Input } from "@/ui/components/form/input/Input";
import type { IPopoverMenuHandle } from "@/ui/components/popover/popover_menu/PopoverMenu";

interface IFilterSearchProps {
  /** The box's accessible name. */
  label: string;
  /** The hint while it's empty, such as "Type to filter…". */
  placeholder: string;
  /** What's typed. */
  value: string;
  /** Takes what's typed as it changes. */
  onChange: (value: string) => void;
  /** Whether it can't be typed in, such as while the choices load; it still takes focus. */
  readOnly?: boolean;
  /** The handle of the menu it narrows, whose rows ArrowDown and ArrowUp move on to. */
  menuHandleRef: RefObject<IPopoverMenuHandle | null>;
}

interface IHoldPanelHeightOptions {
  /** The search box, inside the panel to hold. */
  input: HTMLElement;
  /** Whether anything's typed: the height is held from the first character until it's cleared. */
  isSearching: boolean;
}

/**
 * Holds the panel at the height it had when the search began, so narrowing the list, down to no
 * matches, doesn't shrink it. A panel that shrinks is re-anchored and capped at the room left
 * where it lands, and can't grow back when the search is cleared.
 */
const holdPanelHeight = ({ input, isSearching }: IHoldPanelHeightOptions) => {
  const panel = input.closest<HTMLElement>(".nxm-popover-panel");

  if (!panel) {
    return;
  }

  if (!isSearching) {
    panel.style.minHeight = "";
    return;
  }

  if (!panel.style.minHeight) {
    panel.style.minHeight = `${panel.offsetHeight}px`;
  }
};

/**
 * A box at the top of a long filter menu that narrows its choices to those matching what's typed.
 * It takes focus as the menu opens, so typing filters straight away. ArrowDown and ArrowUp move on
 * to the row after or before the one hovered while typing, or with none hovered, to the first or
 * last row, through `menuHandleRef`. Hovering a row while typing leaves focus here, so typing
 * carries on. While anything's typed, the panel keeps the height it had, however few rows match.
 * It's borderless, a row of the menu rather than a field on a form, with no focus ring: its caret
 * shows where focus is. At the top of a panel it sits against the panel's edge, over the panel's
 * top padding. It takes focus in an effect rather than by `autoFocus`, which focuses before a
 * submenu's panel has registered with the menu it opened from, so that menu would see focus leave
 * it and close.
 */
export const FilterSearch = ({
  label,
  placeholder,
  value,
  onChange,
  readOnly,
  menuHandleRef,
}: IFilterSearchProps) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!value && inputRef.current) {
      holdPanelHeight({ input: inputRef.current, isSearching: false });
    }
  }, [value]);

  return (
    <Input
      aria-label={label}
      className="h-8 shrink-0 border-0 bg-transparent px-2 outline-none first:-mt-1"
      data-menu-input
      data-testid="filter-search"
      readOnly={readOnly}
      ref={inputRef}
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        if (event.target.value) {
          holdPanelHeight({ input: event.currentTarget, isSearching: true });
        }

        onChange(event.target.value);
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
          return;
        }

        event.preventDefault();
        menuHandleRef.current?.moveFocus({
          direction: event.key === "ArrowDown" ? "next" : "previous",
        });
      }}
    />
  );
};
