import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

const NONE: readonly string[] = [];

interface IUseTableCollapseOptions {
  /** The collapsed groups' ids, when the page keeps them with `onCollapsedChange`. */
  collapsed?: readonly string[];
  /** Takes the collapsed groups' ids after a change, when the page keeps them with `collapsed`. */
  onCollapsedChange?: (collapsed: string[]) => void;
  /** Groups the table is bringing into view, which open and stay open; `undefined` for none. */
  opening: ReadonlyArray<string | undefined>;
}

/** What `setAllExpanded` changes. */
interface ISetAllExpanded {
  /** Whether the groups open, or collapse. */
  expanded: boolean;
  /** The groups the table has, leaving any others the list keeps as they are. */
  groupIds: readonly string[];
}

/**
 * Which of a table's groups are collapsed, with a toggle for one and a switch for all it has.
 * Given `collapsed` and `onCollapsedChange`, it shows that list and hands each change back,
 * keeping ids of groups the table doesn't have, such as another grouping's.
 *
 * A group in `opening` shows open at once, so its rows count before it's scrolled to, and is then
 * taken out of what's collapsed, so it stays open once it's no longer being brought into view.
 * `opening` should be memoised, as the list is worked out again whenever it changes.
 */
export const useTableCollapse = ({
  collapsed: given,
  onCollapsedChange,
  opening,
}: IUseTableCollapseOptions) => {
  const [own, setOwn] = useState<readonly string[]>(NONE);
  const isControlled = !!given && !!onCollapsedChange;
  const stored = isControlled ? (given ?? NONE) : own;

  // The page's list as of the last change, so changes made before it re-renders build on it.
  const latestRef = useRef(stored);
  useLayoutEffect(() => {
    latestRef.current = stored;
  }, [stored]);

  const withoutOpening = useCallback(
    (list: readonly string[]) => list.filter((id) => !opening.includes(id)),
    [opening],
  );

  const update = useCallback(
    (next: (previous: string[]) => string[]) => {
      if (isControlled) {
        const list = next(withoutOpening(latestRef.current));
        latestRef.current = list;
        onCollapsedChange?.(list);
        return;
      }

      setOwn((previous) => next(withoutOpening(previous)));
    },
    [isControlled, onCollapsedChange, withoutOpening],
  );

  // Keyed on what's shown, not on `stored`: saving a group as opened makes a new list showing the
  // same groups, and a new set would make the table lay out and scroll to it again.
  const shownKey = JSON.stringify(withoutOpening(stored));
  const collapsed = useMemo<ReadonlySet<string>>(
    () => new Set<string>(JSON.parse(shownKey)),
    [shownKey],
  );

  const hasOpened = stored.some((id) => opening.includes(id));

  /** Saves the list without the groups being opened, which `update` always leaves out. */
  const forgetOpening = useCallback(() => update((list) => list), [update]);

  useEffect(() => {
    if (hasOpened) {
      forgetOpening();
    }
  }, [forgetOpening, hasOpened]);

  const toggle = (groupId: string) =>
    update((previous) =>
      previous.includes(groupId) ? previous.filter((id) => id !== groupId) : [...previous, groupId],
    );

  const setAllExpanded = ({ expanded, groupIds }: ISetAllExpanded) =>
    update((previous) => {
      const others = previous.filter((id) => !groupIds.includes(id));
      return expanded ? others : [...others, ...groupIds];
    });

  return { collapsed, toggle, setAllExpanded };
};
