import React, { useEffect, useRef } from "react";

import { Input } from "@/ui/components/form/input/Input";

interface IFilterSearchProps {
  /** The box's accessible name. */
  label: string;
  /** The hint while it's empty, such as "Type to filter…". */
  placeholder: string;
  /** What's typed. */
  value: string;
  /** Takes what's typed as it changes. */
  onChange: (value: string) => void;
}

/**
 * A box at the top of a long filter menu that narrows its choices to those matching what's typed.
 * It takes focus as the menu opens, so typing filters straight away, and ArrowDown moves on to the
 * menu's rows. Hovering a row leaves focus here, so typing carries on. It's borderless, a row of
 * the menu rather than a field on a form, with no focus ring: its caret shows where focus is. At
 * the top of a panel it sits against the panel's edge, over the panel's top padding. It takes
 * focus in an effect rather than by `autoFocus`, which focuses before a submenu's panel has
 * registered with the menu it opened from, so that menu would see focus leave it and close.
 */
export const FilterSearch = ({ label, placeholder, value, onChange }: IFilterSearchProps) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  return (
    <Input
      aria-label={label}
      className="h-8 shrink-0 border-0 bg-transparent px-2 outline-none first:-mt-1"
      data-menu-input
      data-testid="filter-search"
      ref={inputRef}
      placeholder={placeholder}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown") {
          return;
        }

        event.preventDefault();
        event.currentTarget
          .closest(".nxm-popover-panel")
          ?.querySelector<HTMLElement>('[role="menu"] [tabindex="0"]')
          ?.focus();
      }}
    />
  );
};
