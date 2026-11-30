import { useCallback, useEffect, useMemo, useState } from "react";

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
 */
export const useTableCollapse = ({
  collapsed: given,
  onCollapsedChange,
  opening,
}: IUseTableCollapseOptions) => {
  const [own, setOwn] = useState<readonly string[]>(NONE);
  const stored = given && onCollapsedChange ? given : own;

  const openingKey = JSON.stringify(opening.filter((id) => !!id));
  const opened = useMemo<string[]>(() => JSON.parse(openingKey), [openingKey]);

  const withoutOpening = useCallback(
    (list: readonly string[]) => list.filter((id) => !opened.includes(id)),
    [opened],
  );

  const update = useCallback(
    (next: (previous: string[]) => string[]) => {
      if (given && onCollapsedChange) {
        onCollapsedChange(next(withoutOpening(given)));
        return;
      }

      setOwn((previous) => next(withoutOpening(previous)));
    },
    [given, onCollapsedChange, withoutOpening],
  );

  const shownKey = JSON.stringify(withoutOpening(stored));

  const collapsed = useMemo<ReadonlySet<string>>(
    () => new Set<string>(JSON.parse(shownKey)),
    [shownKey],
  );

  const hasOpened = stored.some((id) => opened.includes(id));

  useEffect(() => {
    if (hasOpened) {
      update((previous) => previous);
    }
  }, [hasOpened, update]);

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
