import React, { useRef, useState } from "react";

import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import {
  type IPopoverMenuHandle,
  PopoverMenu,
} from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";

import { FilterNoMatches } from "../filter_no_matches/FilterNoMatches";
import { FilterScrollArea } from "../filter_scroll_area/FilterScrollArea";
import { FilterSearch } from "../filter_search/FilterSearch";
import { FilterReset } from "../FilterReset";

/** A choice in a filter's menu. */
export interface IFilterChoice {
  /** Its stable id, which is what's ticked; never its translated label. */
  id: string;
  /** What its row says. */
  label: string;
  /** How many items it matches, shown on its row; unset, there's none. */
  count?: number;
  /** Its row's test id. */
  testId?: string;
}

/** A filter menu's search box. */
interface IFilterChoicesSearch {
  /** The box's accessible name. */
  label: string;
  /** What the empty box says. */
  placeholder: string;
}

/** A filter menu's reset. */
interface IFilterChoicesReset {
  /** What the reset says. */
  label: string;
  /** Puts the filter back. */
  onReset: () => void;
}

interface IFilterChoicesMenuProps {
  /** The filter's name, which names its menu. */
  label: string;
  /** Its choices, which scroll and which the search narrows. */
  choices: IFilterChoice[];
  /** Choices above the scrolling list that keep their place, such as Hide translations. */
  staticChoices?: IFilterChoice[];
  /** The ids ticked, or included. */
  ticked: string[];
  /** Takes the ids ticked after one's toggled. */
  onChange: (ticked: string[]) => void;
  /** The ids excluded, which gives the rows exclude toggles along with `onExcludedChange`. */
  excluded?: string[];
  /** Takes the ids excluded after one's toggled. */
  onExcludedChange?: (excluded: string[]) => void;
  /** A row's exclude toggle's accessible name; unset, the choice's label. */
  excludeLabel?: (choice: IFilterChoice) => string;
  /** A search above the choices; unset, there's none. */
  search?: IFilterChoicesSearch;
  /** What it says when nothing matches what's typed. */
  noMatchesLabel: string;
  /** What it says when there are no choices at all, such as while they load; unset, nothing. */
  emptyLabel?: string;
  /** A reset below the choices; unset, there's none. */
  reset?: IFilterChoicesReset;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu. */
  onSelect: () => void;
}

interface IActionOptions {
  /** The choice the row is for. */
  choice: IFilterChoice;
  /** Shows its checkbox only while hovered or ticked. */
  showsBoxOnHover?: boolean;
}

/** The list with the id added, or taken out if it's there. */
const toggle = (list: string[], id: string) =>
  list.includes(id) ? list.filter((each) => each !== id) : [...list, id];

/**
 * A multi-select filter's menu of choices, scrolling when they're long. What was on when it opened
 * sits in a group at the top; what's ticked while it's open stays where it is until it opens again,
 * so rows don't move under the pointer. Static choices sit above the scrolling list, outside it,
 * and keep their place. With a search, a box above them all narrows the scrolling choices to those
 * matching what's typed. Below the ones on when it opened, a row shows its checkbox only while
 * hovered or ticked. Given excluded choices, each row includes as it's clicked and has a toggle
 * beside it that excludes instead. With no list to scroll and nothing typed, as when only static
 * choices are left, there's no list, nor the rule above it.
 */
export const FilterChoicesMenu = ({
  label,
  choices,
  staticChoices,
  ticked,
  onChange,
  excluded,
  onExcludedChange,
  excludeLabel,
  search,
  noMatchesLabel,
  emptyLabel,
  reset,
  onClose,
  onSelect,
}: IFilterChoicesMenuProps) => {
  const [activeOnOpen] = useState(() => [...ticked, ...(excluded ?? [])]);
  const [query, setQuery] = useState("");
  const menuHandleRef = useRef<IPopoverMenuHandle>(null);

  const isEmpty = !choices.length && !staticChoices?.length;
  const matching = choices.filter((choice) =>
    choice.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const toAction = ({ choice, showsBoxOnHover }: IActionOptions): IMenuAction => ({
    id: choice.id,
    label: choice.label,
    showsBoxOnHover,
    count: choice.count,
    testId: choice.testId,
    selected: ticked.includes(choice.id),
    onClick: () => {
      onChange(toggle(ticked, choice.id));
      if (excluded?.includes(choice.id)) {
        onExcludedChange?.(excluded.filter((each) => each !== choice.id));
      }
    },
    exclude:
      excluded && onExcludedChange
        ? {
            excluded: excluded.includes(choice.id),
            label: excludeLabel?.(choice) ?? choice.label,
            onToggle: () => {
              onExcludedChange(toggle(excluded, choice.id));
              if (ticked.includes(choice.id)) {
                onChange(ticked.filter((each) => each !== choice.id));
              }
            },
          }
        : undefined,
  });

  return (
    <>
      {!!search && (
        <>
          <FilterSearch
            label={search.label}
            menuHandleRef={menuHandleRef}
            placeholder={search.placeholder}
            value={query}
            onChange={setQuery}
          />

          <DropdownDivider />
        </>
      )}

      <PopoverMenu
        actions={[
          (staticChoices ?? []).map((choice) => toAction({ choice })),
          matching
            .filter((choice) => activeOnOpen.includes(choice.id))
            .map((choice) => toAction({ choice })),
          matching
            .filter((choice) => !activeOnOpen.includes(choice.id))
            .map((choice) => toAction({ choice, showsBoxOnHover: true })),
        ]}
        autoFocus={!search}
        handleRef={menuHandleRef}
        groupWrapper={
          matching.length || query.trim() ? { from: 1, Wrapper: FilterScrollArea } : undefined
        }
        label={label}
        onClose={onClose}
        onSelect={onSelect}
      />

      {!!query.trim() && !isEmpty && !matching.length && <FilterNoMatches label={noMatchesLabel} />}

      {!!emptyLabel && isEmpty && <FilterNoMatches label={emptyLabel} />}

      {!!reset && <FilterReset label={reset.label} onReset={reset.onReset} />}
    </>
  );
};
