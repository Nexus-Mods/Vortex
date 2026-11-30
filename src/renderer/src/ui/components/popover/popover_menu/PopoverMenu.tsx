import React, {
  type ComponentType,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverMenuItem } from "@/ui/components/popover/popover_menu/PopoverMenuItem";
import { joinClasses } from "@/ui/utils/joinClasses";

import { useMenuVirtualizer } from "./use_menu_virtualizer/useMenuVirtualizer.hook";

/** Wraps a menu's later groups, leaving the groups before them where they are. */
interface IGroupWrapper {
  /** The first group it wraps; it wraps every group from there on. */
  from: number;
  /** What it wraps them in, such as a scroll area. */
  Wrapper: ComponentType<{ children: ReactNode }>;
}

interface IPopoverMenuProps {
  /** Its rows, in groups with a rule between each. */
  actions: IMenuAction[][];
  /** Its accessible name. */
  label: string;
  /** Dismisses the menu once a row's action has run. */
  onSelect: () => void;
  /** Goes back to the menu this one opened from, for a submenu, on ArrowLeft. */
  onClose?: () => void;
  /** Wraps its later groups, such as in a scroll area under a static option. */
  groupWrapper?: IGroupWrapper;
  /** Focuses its first row as it opens; off when something above, such as a search, does. */
  autoFocus?: boolean;
}

/**
 * A menu of actions filling a {@link PopoverPanel}.
 *
 * A `Popover` rather than a `Menu`, because an action here can open a panel of its
 * own and a `Menu` closes the moment focus reaches one. It has no notion of a
 * surface nested inside it, where a `Popover` registers a child's portal as part of
 * itself. What `Menu` would have given us for free is supplied here instead: the
 * menu roles, focus on open, and arrow-key navigation.
 *
 * With `groupWrapper`, the groups from its `from` on are wrapped, such as to scroll a long list
 * under a static option, and the arrow keys still run through every row. The menu can then shrink,
 * so a scroll area can give way, and the wrapped groups are virtualised against whatever scrolls
 * them, so only the rows in view are rendered, however many thousand there are.
 */
/** A row's height with the gap under it, before it's measured. */
const ROW_SIZE = 34;

/** A rule's height with its margins and the gap under it. */
const RULE_SIZE = 7;

/** Whether the arrow keys can reach the row: not while it's off, unless it keeps a pin. */
const isFocusable = (action: IMenuAction) => !(action.disabled || action.isLoading) || !!action.pin;

/** A row and its place among all the menu's rows. */
interface IIndexedAction {
  /** The row. */
  action: IMenuAction;
  /** Its place among all the menu's rows, for focus. */
  index: number;
}

/** An item of the wrapped list: one of its rows, or a rule between its groups. */
type IListItem = ({ kind: "row" } & IIndexedAction) | { kind: "rule" };

export const PopoverMenu = ({
  actions,
  label,
  onClose,
  onSelect,
  groupWrapper,
  autoFocus = true,
}: IPopoverMenuProps) => {
  const rowsRef = useRef<(HTMLButtonElement | null)[]>([]);

  /**
   * Which row the menu considers focused. The highlight reads from this rather than
   * from `:hover` or `:focus-visible`, so the pointer and the arrow keys can't light
   * up two rows between them.
   *
   * Focus feeds it: arrowing moves focus, hovering a row takes focus, and opening the
   * menu focuses the first row, or, when something above takes focus instead, leaves none
   * highlighted. Nothing clears it, so a row keeps the highlight while the submenu it opened
   * holds focus.
   */
  const [focusedRow, setFocusedRow] = useState(autoFocus ? 0 : -1);

  // Groups are a visual device only. The rows are laid out and focused as one flat
  // list, so arrowing runs through the whole menu rather than stopping at a rule,
  // and one group's refs can't overwrite another's.
  const { sections, listItems, allActions } = useMemo(() => {
    let nextIndex = 0;
    const toSections = (groups: IMenuAction[][]): IIndexedAction[][] =>
      groups
        .filter((section) => section.length > 0)
        .map((section) => section.map((action) => ({ action, index: nextIndex++ })));

    const wrapFrom = groupWrapper?.from ?? actions.length;
    const outside = toSections(actions.slice(0, wrapFrom));
    const wrapped = toSections(actions.slice(wrapFrom));

    return {
      sections: outside,
      listItems: wrapped.flatMap((section, sectionIndex): IListItem[] => [
        ...(sectionIndex > 0 ? [{ kind: "rule" as const }] : []),
        ...section.map((row) => ({ kind: "row" as const, ...row })),
      ]),
      allActions: [...outside, ...wrapped].flat().map(({ action }) => action),
    };
  }, [actions, groupWrapper?.from]);

  // Where each wrapped row sits in the list, which has rules among its rows.
  const itemOfRow = useMemo(
    () =>
      new Map(
        listItems.flatMap((item, itemIndex) =>
          item.kind === "row" ? [[item.index, itemIndex] as const] : [],
        ),
      ),
    [listItems],
  );

  const keptIndexes = useMemo(
    () => [itemOfRow.get(focusedRow), itemOfRow.get(0)].filter((index) => index !== undefined),
    [itemOfRow, focusedRow],
  );

  const list = useMenuVirtualizer({
    count: listItems.length,
    estimateSize: (index) => (listItems[index]?.kind === "rule" ? RULE_SIZE : ROW_SIZE),
    keptIndexes,
  });

  const focusable = allActions.flatMap((action, index) => (isFocusable(action) ? [index] : []));

  /**
   * A row to focus once it's rendered: the first the arrow keys reach, as the menu opens unless
   * told not to, or one scrolled to from out of view.
   */
  const [pendingFocus, setPendingFocus] = useState<number | undefined>(() =>
    autoFocus ? focusable[0] : undefined,
  );

  /** Focuses the row, scrolling it into view first if it's out of view and not rendered. */
  const focusRow = (index: number) => {
    const row = rowsRef.current[index];

    if (row?.isConnected) {
      row.focus();
      return;
    }

    const item = itemOfRow.get(index);

    if (item !== undefined) {
      list.scrollToIndex(item);
      setPendingFocus(index);
    }
  };

  useEffect(() => {
    if (pendingFocus === undefined) {
      return;
    }

    const row = rowsRef.current[pendingFocus];

    if (row?.isConnected) {
      row.focus();
      setPendingFocus(undefined);
    }
  }, [pendingFocus, list.items]);

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // A panel opened from a row is portalled out of this element but remains a
    // React child of it, so its key presses arrive here too. Only the rows' own
    // keys may move the roving focus.
    if (!event.currentTarget.contains(event.target as Node)) {
      return;
    }

    if (event.key === "ArrowLeft" && onClose) {
      event.preventDefault();
      onClose();
      return;
    }

    const focused = event.currentTarget.ownerDocument.activeElement;
    // The row focus is on, or the row holding whatever is: a row can contain a
    // control of its own, such as a pin, and arrowing from there has to carry on
    // from that row rather than from nowhere.
    const current = focusable.findIndex((index) => {
      const row = rowsRef.current[index];
      return !!row && (row === focused || row.contains(focused));
    });

    const destinations: Record<string, number | undefined> = {
      ArrowDown: current + 1,
      ArrowUp: current <= 0 ? focusable.length - 1 : current - 1,
      End: focusable.length - 1,
      Home: 0,
    };

    const destination = destinations[event.key];

    if (destination === undefined || !focusable.length) {
      return;
    }

    event.preventDefault();
    focusRow(focusable[destination % focusable.length]);
  };

  // Without a submenu there's no chevron to line up with, so the pins sit against the end.
  const reservesChevron = allActions.some((action) => !!action.panel);

  const renderRow = ({ action, index }: IIndexedAction, setPosition?: boolean) => (
    <PopoverMenuItem
      action={action}
      hasFocus={index === focusedRow}
      key={index}
      ref={(element) => {
        rowsRef.current[index] = element;
      }}
      reservesChevron={reservesChevron}
      setPosition={setPosition ? { posInSet: index + 1, setSize: allActions.length } : undefined}
      tabIndex={index === 0 ? 0 : -1}
      onSelect={onSelect}
      onTakeFocus={() => setFocusedRow(index)}
    />
  );

  const Wrapper = groupWrapper?.Wrapper;

  return (
    <div
      aria-label={label}
      className={joinClasses(["flex flex-col gap-y-0.5"], { "min-h-0 shrink": !!Wrapper })}
      role="menu"
      onKeyDown={handleKeyDown}
    >
      {sections.map((section, sectionIndex) => (
        <Fragment key={sectionIndex}>
          {sectionIndex > 0 && <DropdownDivider />}

          {section.map((row) => renderRow(row, !!Wrapper))}
        </Fragment>
      ))}

      {!!Wrapper && listItems.length > 0 && (
        <>
          {sections.length > 0 && <DropdownDivider />}

          <Wrapper>
            <div
              className="flex flex-col"
              ref={list.listRef}
              style={{ paddingBottom: list.paddingBottom }}
            >
              {list.items.map(({ index, gap }) => {
                const item = listItems[index];

                return (
                  <div
                    className="flex flex-col pb-0.5"
                    data-index={index}
                    key={item.kind === "row" ? `row-${item.index}` : `rule-${index}`}
                    ref={list.measureElement}
                    style={gap ? { marginTop: gap } : undefined}
                  >
                    {item.kind === "row" ? renderRow(item, true) : <DropdownDivider />}
                  </div>
                );
              })}
            </div>
          </Wrapper>
        </>
      )}
    </div>
  );
};
