import React, { useRef, useState } from "react";

import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import {
  type IPopoverMenuHandle,
  PopoverMenu,
} from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";

import { FilterLoadStatus, type IFilterLoadStatus } from "../filter_load_status/FilterLoadStatus";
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
  /** Why it can't be toggled now; set, its row's off and says this in a tooltip. */
  disabledReason?: string;
  /** Choices under it: its row then opens them as a submenu, headed by itself. */
  children?: IFilterChoice[];
}

/** A choice as the search leaves it: whether its own row shows, and what's left under it. */
interface IShownChoice {
  /** The choice. */
  choice: IFilterChoice;
  /** Whether its own row shows, as it matches. */
  showsSelf: boolean;
  /** What's left under it; empty, it's a row of its own. */
  children: IShownChoice[];
}

/** A filter menu's search box. */
interface IFilterChoicesSearch {
  /** The box's accessible name. */
  label: string;
  /** What the empty box says. */
  placeholder: string;
  /** What it says when nothing matches what's typed. */
  noMatchesLabel: string;
  /** Whether it can't be typed in, such as while the choices load; it still takes focus. */
  readOnly?: boolean;
}

/** A filter menu's reset. */
export interface IFilterChoicesReset {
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
  /** The ids at the top as it opens; unset, those ticked or excluded. */
  pinned?: string[];
  /** The ids excluded, which gives the rows exclude toggles along with `onExcludedChange`. */
  excluded?: string[];
  /** Takes the ids excluded after one's toggled. */
  onExcludedChange?: (excluded: string[]) => void;
  /** A row's exclude toggle's accessible name; unset, the choice's label. */
  excludeLabel?: (choice: IFilterChoice) => string;
  /** A search above the choices; unset, there's none. */
  search?: IFilterChoicesSearch;
  /** What it says when there are no choices at all; unset, nothing. */
  emptyLabel?: string;
  /** While the choices load or failed to, what shows in their place; unset, they're there. */
  loadStatus?: IFilterLoadStatus;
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

/**
 * The choices matching what's typed, each kept while it or anything under it matches, with only
 * what matches under it.
 */
const narrow = (choices: IFilterChoice[], query: string): IShownChoice[] =>
  choices.flatMap((choice) => {
    const showsSelf = choice.label.toLowerCase().includes(query);
    const children = narrow(choice.children ?? [], query);
    return showsSelf || children.length ? [{ choice, showsSelf, children }] : [];
  });

/** Every choice shown, whatever it's under. */
const flatten = (shown: IShownChoice[]): IFilterChoice[] =>
  shown.flatMap(({ choice, showsSelf, children }) => [
    ...(showsSelf ? [choice] : []),
    ...flatten(children),
  ]);

/** The list with the id added, or taken out if it's there. */
const toggle = (list: string[], id: string) =>
  list.includes(id) ? list.filter((each) => each !== id) : [...list, id];

/**
 * A multi-select filter's menu of choices, scrolling when they're long. Every multi-select filter
 * uses it, so they all lay out and tick alike. What was on when it opened
 * sits in a group at the top; what's ticked while it's open stays where it is until it opens again,
 * so rows don't move under the pointer. Static choices sit above the scrolling list, outside it,
 * and keep their place. With a search, a box above them all narrows the scrolling choices to those
 * matching what's typed. Below the ones on when it opened, a row shows its checkbox only while
 * hovered or ticked. Given excluded choices, each row includes as it's clicked and has a toggle
 * beside it that excludes instead. With no list to scroll and nothing typed, as when only static
 * choices are left, there's no list, nor the rule above it. A choice with choices under it opens
 * them as a submenu, headed by itself above a divider, with no count of its own; the search keeps
 * it while it or anything under it matches, and those on when it opened are at the top wherever
 * they sit.
 */
export const FilterChoicesMenu = ({
  label,
  choices,
  staticChoices,
  ticked,
  onChange,
  pinned,
  excluded,
  onExcludedChange,
  excludeLabel,
  search,
  emptyLabel,
  loadStatus,
  reset,
  onClose,
  onSelect,
}: IFilterChoicesMenuProps) => {
  const [activeOnOpen] = useState(() => pinned ?? [...ticked, ...(excluded ?? [])]);
  const [query, setQuery] = useState("");
  const menuHandleRef = useRef<IPopoverMenuHandle>(null);

  const isEmpty = !choices.length && !staticChoices?.length;
  const matching = narrow(choices, query.trim().toLowerCase());

  const toAction = ({ choice, showsBoxOnHover }: IActionOptions): IMenuAction => ({
    id: choice.id,
    label: choice.label,
    showsBoxOnHover,
    count: choice.count,
    testId: choice.testId,
    disabled: !!choice.disabledReason,
    tooltip: choice.disabledReason,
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

  const toRow = ({ choice, showsSelf, children }: IShownChoice): IMenuAction => {
    if (!children.length) {
      return toAction({ choice, showsBoxOnHover: true });
    }

    return {
      id: `menu:${choice.id}`,
      label: choice.label,
      testId: choice.testId && `${choice.testId}-menu`,
      panelRole: "menu",
      panel: ({ close, dismiss }) => (
        <PopoverMenu
          actions={[
            showsSelf ? [toAction({ choice, showsBoxOnHover: true })] : [],
            children.map(toRow),
          ]}
          groupWrapper={{ from: 1, Wrapper: FilterScrollArea }}
          label={choice.label}
          onClose={close}
          onSelect={dismiss}
        />
      ),
    };
  };

  return (
    <>
      {!!search && (
        <>
          <FilterSearch
            readOnly={search.readOnly}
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
          flatten(matching)
            .filter((choice) => activeOnOpen.includes(choice.id))
            .map((choice) => toAction({ choice })),
          matching
            .filter((shown) => !!shown.children.length || !activeOnOpen.includes(shown.choice.id))
            .map(toRow),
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

      {!!search && !!query.trim() && !isEmpty && !matching.length && (
        <FilterNoMatches label={search.noMatchesLabel} />
      )}

      {!!loadStatus && <FilterLoadStatus {...loadStatus} />}

      {!loadStatus && !!emptyLabel && isEmpty && <FilterNoMatches label={emptyLabel} />}

      {!!reset && <FilterReset label={reset.label} onReset={reset.onReset} />}
    </>
  );
};
