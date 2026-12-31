import React, {
  type ComponentType,
  Fragment,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";

import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverMenuItem } from "@/ui/components/popover/popover_menu/PopoverMenuItem";
import { joinClasses } from "@/ui/utils/joinClasses";

import { createSafeArea, SafeAreaContext } from "./safe_area/safeArea";
import { isMenuInputFocused, menuInputOf } from "./takeFocus";
import { useMenuVirtualizer } from "./use_menu_virtualizer/useMenuVirtualizer.hook";

/** Wraps a menu's later groups, leaving the groups before them where they are. */
interface IGroupWrapper {
  /** The first group it wraps; it wraps every group from there on. */
  from: number;
  /** What it wraps them in, such as a scroll area. */
  Wrapper: ComponentType<{ children: ReactNode }>;
}

interface IMoveFocusOptions {
  /** Which way from the highlighted row: down to the next, or up to the previous. */
  direction: "next" | "previous";
}

/**
 * Lets something beside the menu, such as a filter's search, move focus into it. `moveFocus` moves
 * as the arrow keys would, wrapping at the ends, and scrolls the row into view if it's out of view.
 */
export interface IPopoverMenuHandle {
  /** Focuses the row after or before the highlighted one, or the first or last with none. */
  moveFocus: (options: IMoveFocusOptions) => void;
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
  /** Wraps its later groups in a scroll area, virtualised; give its panel an `md` or `lg` size. */
  groupWrapper?: IGroupWrapper;
  /** Focuses a row as it opens, the one in use else the first; off when a search above does. */
  autoFocus?: boolean;
  /** Takes the menu's handle, for something beside it to move focus in. */
  handleRef?: Ref<IPopoverMenuHandle>;
}

/** A row's height with the gap under it, before it's measured. */
const ROW_SIZE = 34;

/** A rule's height with its margins and the gap under it. */
const RULE_SIZE = 7;

/** Whether the arrow keys reach the row: not while it's off, unless it keeps a pin or tooltip. */
const isFocusable = (action: IMenuAction) =>
  !(action.disabled || action.isLoading) || !!action.pin || !!action.tooltip;

/** A row and its place among all the menu's rows. */
interface IIndexedAction {
  /** The row. */
  action: IMenuAction;
  /** Its place among all the menu's rows, for focus. */
  index: number;
  /** Tells it apart from the menu's other rows however the rows change: its id, or its label. */
  key: string;
}

/** A row to render. */
interface IRenderRowOptions extends IIndexedAction {
  /** Gives the row its place in the whole menu, for a virtualised list's screen readers. */
  setPosition?: boolean;
}

/** An item of the wrapped list: one of its rows, or a rule between its groups. */
type IListItem = ({ kind: "row" } & IIndexedAction) | { kind: "rule"; key: string };

/**
 * Keys that move focus, here or in a submenu, which end a submenu's safe area. Caught on the way
 * down, as a submenu's panel stops Escape before it would bubble up to the menu.
 */
const FOCUS_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "Escape",
  "Tab",
]);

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
 * them, so only the rows in view are rendered, however many thousand there are. Its panel has to
 * be `md` or `lg`: a `dynamic` one would change width as rows scroll in and out.
 */

export const PopoverMenu = ({
  actions,
  label,
  onClose,
  onSelect,
  groupWrapper,
  autoFocus = true,
  handleRef,
}: IPopoverMenuProps) => {
  const rowsRef = useRef<(HTMLButtonElement | null)[]>([]);

  // Groups are a visual device only. The rows are laid out and focused as one flat
  // list, so arrowing runs through the whole menu rather than stopping at a rule,
  // and one group's refs can't overwrite another's.
  const { sections, listItems, allActions, rowKeys } = useMemo(() => {
    let nextIndex = 0;
    const seen = new Map<string, number>();
    const keyOf = (action: IMenuAction) => {
      const base = action.id ?? action.label;
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return count ? `${base}#${count}` : base;
    };
    const toSections = (groups: IMenuAction[][]): IIndexedAction[][] =>
      groups
        .filter((section) => !!section.length)
        .map((section) =>
          section.map((action) => ({ action, index: nextIndex++, key: keyOf(action) })),
        );

    const wrapFrom = groupWrapper?.from ?? actions.length;
    const outside = toSections(actions.slice(0, wrapFrom));
    const wrapped = toSections(actions.slice(wrapFrom));

    return {
      sections: outside,
      listItems: wrapped.flatMap((section, sectionIndex): IListItem[] => [
        ...(sectionIndex > 0 ? [{ kind: "rule" as const, key: `rule:${section[0].key}` }] : []),
        ...section.map((row) => ({ kind: "row" as const, ...row })),
      ]),
      allActions: [...outside, ...wrapped].flat().map(({ action }) => action),
      rowKeys: [...outside, ...wrapped].flat().map(({ key }) => key),
    };
  }, [actions, groupWrapper?.from]);

  /**
   * The row the menu considers focused, by its key, so the highlight stays on the same row, or
   * none, as a search narrows the rows. The highlight reads from this rather than from `:hover`
   * or `:focus-visible`, so the pointer and the arrow keys can't light up two rows between them.
   *
   * Focus feeds it: arrowing moves focus, hovering a row takes focus, and opening the menu focuses
   * the row in use, such as the open view, else the first row, or, when something above takes focus
   * instead, leaves none highlighted. Nothing
   * clears it, so a row keeps the highlight while the submenu it opened holds focus.
   */
  const currentRow = allActions.findIndex((action) => !!action.isCurrent && isFocusable(action));
  const menuRef = useRef<HTMLDivElement>(null);
  const [safeArea] = useState(() =>
    createSafeArea({
      onHolding: (holding) => menuRef.current?.toggleAttribute("data-safe-area", holding),
    }),
  );
  const [focusedKey, setFocusedKey] = useState(() => {
    if (!autoFocus) {
      return undefined;
    }

    return rowKeys[currentRow === -1 ? 0 : currentRow];
  });
  const focusedRow = focusedKey ? rowKeys.indexOf(focusedKey) : -1;

  /** Where each wrapped row sits in the list, which has rules among its rows. */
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

  const getItemKey = useCallback((index: number) => listItems[index]?.key ?? index, [listItems]);

  const list = useMenuVirtualizer({
    count: listItems.length,
    estimateSize: (index) => (listItems[index]?.kind === "rule" ? RULE_SIZE : ROW_SIZE),
    getItemKey,
    keptIndexes,
  });

  const focusable = allActions.flatMap((action, index) => (isFocusable(action) ? [index] : []));

  /**
   * A row to focus once it's rendered, by its key, so a search narrowing the rows meanwhile can't
   * send focus to another: the first the arrow keys reach, as the menu opens unless told not to,
   * or one scrolled to from out of view.
   */
  const [pendingFocus, setPendingFocus] = useState<string | undefined>(() => {
    if (!autoFocus) {
      return undefined;
    }

    return rowKeys[currentRow === -1 ? focusable[0] : currentRow];
  });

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
      setPendingFocus(rowKeys[index]);
    }
  };

  useImperativeHandle(handleRef, () => ({
    moveFocus: ({ direction }) => {
      if (!focusable.length) {
        return;
      }

      const current = focusable.indexOf(focusedRow);
      const step = direction === "next" ? 1 : -1;
      const destination =
        current === -1 && direction === "previous" ? focusable.length - 1 : current + step;

      focusRow(focusable[(destination + focusable.length) % focusable.length]);
    },
  }));

  useEffect(() => {
    if (!pendingFocus) {
      return;
    }

    const index = rowKeys.indexOf(pendingFocus);

    if (index === -1) {
      setPendingFocus(undefined);
      return;
    }

    const row = rowsRef.current[index];

    if (row?.isConnected) {
      row.focus();
      setPendingFocus(undefined);
    }
  }, [pendingFocus, rowKeys, list.items]);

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

    const input = menuInputOf(event.currentTarget);

    if (event.key === "ArrowUp" && current === 0 && input) {
      event.preventDefault();
      input.focus();
      return;
    }

    const destination = destinations[event.key];

    if (destination === undefined || !focusable.length) {
      return;
    }

    event.preventDefault();
    focusRow(focusable[destination % focusable.length]);
  };

  // Without a submenu there's no chevron to line up with, so the pins sit against the end.
  const reservesChevron = allActions.some((action) => !!action.panel);
  const reservesBox = allActions.some((action) => action.selected !== undefined);

  const renderRow = ({ action, index, key, setPosition }: IRenderRowOptions) => (
    <PopoverMenuItem
      action={action}
      hasFocus={index === focusedRow}
      key={key}
      ref={(element) => {
        rowsRef.current[index] = element;
      }}
      reservesBox={reservesBox}
      reservesChevron={reservesChevron}
      setPosition={setPosition ? { posInSet: index + 1, setSize: allActions.length } : undefined}
      tabIndex={index === 0 ? 0 : -1}
      onSelect={onSelect}
      onTakeFocus={() => setFocusedKey(key)}
    />
  );

  const Wrapper = groupWrapper?.Wrapper;

  return (
    <SafeAreaContext.Provider value={safeArea}>
      <div
        aria-label={label}
        className={joinClasses(["flex flex-col gap-y-0.5"], { "min-h-0 shrink": !!Wrapper })}
        ref={menuRef}
        role="menu"
        onKeyDown={handleKeyDown}
        onKeyDownCapture={(event) => {
          if (FOCUS_KEYS.has(event.key)) {
            safeArea.cancel();
          }
        }}
        onMouseLeave={(event) => {
          if (isMenuInputFocused(event.currentTarget)) {
            setFocusedKey(undefined);
          }
        }}
      >
        {sections.map((section, sectionIndex) => (
          <Fragment key={section[0].key}>
            {sectionIndex > 0 && <DropdownDivider />}

            {section.map((row) => renderRow({ ...row, setPosition: !!Wrapper }))}
          </Fragment>
        ))}

        {!!Wrapper && !!sections.length && <DropdownDivider />}

        {!!Wrapper && !!listItems.length && (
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
                    key={item.key}
                    ref={list.measureElement}
                    style={gap ? { marginTop: gap } : undefined}
                  >
                    {item.kind === "row" ? (
                      renderRow({ ...item, setPosition: true })
                    ) : (
                      <DropdownDivider />
                    )}
                  </div>
                );
              })}
            </div>
          </Wrapper>
        )}
      </div>
    </SafeAreaContext.Provider>
  );
};
