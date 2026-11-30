import React from "react";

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
 * menu's rows. It's borderless, a row of the menu rather than a field on a form, and its focus ring
 * is drawn inside it, as the panel would cut off one drawn outside.
 */
export const FilterSearch = ({ label, placeholder, value, onChange }: IFilterSearchProps) => (
  <Input
    autoFocus
    aria-label={label}
    className="h-8 shrink-0 border-0 bg-transparent px-2 focus-ring-inset"
    data-testid="filter-search"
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
