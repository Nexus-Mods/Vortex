import React, { useCallback, useLayoutEffect, useRef, useState } from "react";

import type { IIconProp } from "@/ui/components/icon/Icon";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IPopoverPanel } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import type { IDropdownSize } from "@/ui/components/popover/popoverPanelClass";
import { fitVisibleItems, type IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";

import { FilterChip } from "../filter_chip/FilterChip";

/** An active filter, as a chip. */
export interface IFilterChipsItem {
  /** Tells the filters apart, for React. */
  id: string;
  /** The filter's name, for its row in the "+N more" menu, such as "Language". */
  name: string;
  /** The filter's icon. */
  icon: IIconProp;
  /** What's on, in brief, such as "3 languages". */
  label: string;
  /** The chip's × button's accessible name. */
  removeLabel: string;
  /** The filter's choices, which its chip opens. */
  panel: IPopoverPanel;
  /** How wide the menu of choices is, `md` unless they need `lg`. */
  panelSize?: IDropdownSize;
  /** Takes the filter off. */
  onRemove: () => void;
}

interface IFilterChipsProps {
  /** The active filters, in order. */
  chips: IFilterChipsItem[];
  /** The "+N more" chip's text for the filters that don't fit, such as "+2 more". */
  moreLabel: (count: number) => string;
  /** The "+N more" chip's × button's accessible name, which clears every filter it holds. */
  moreRemoveLabel: (count: number) => string;
  /** The "+N more" menu's accessible name. */
  moreMenuLabel: string;
  /** Takes off the filters with these ids together, for the "+N more" chip's ×. */
  onRemoveMany: (ids: string[]) => void;
}

const parsePx = (value: string) => Number.parseFloat(value) || 0;

/** Marks the wrapper of each chip the row measures, and of its "+N more" chip. */
const CHIP_ATTRIBUTE = "data-filter-chip";
const MORE_ATTRIBUTE = "data-filter-chip-more";

/** The chips' widths, and the chips they were measured for. */
interface IChipsMeasurement {
  /** The chips' ids and labels when measured, to tell when they've changed. */
  signature: string;
  /** Their widths. */
  metrics: IOverflowMetrics;
}

/** An active filter's chip. */
const toChip = (chip: IFilterChipsItem) => (
  <FilterChip
    icon={chip.icon}
    label={chip.label}
    panel={chip.panel}
    panelSize={chip.panelSize}
    removeLabel={chip.removeLabel}
    testId={`filter-chip-${chip.id}`}
    onRemove={chip.onRemove}
  />
);

interface IHiddenFiltersMenuProps {
  /** The filters that didn't fit. */
  hidden: IFilterChipsItem[];
  /** The menu's accessible name. */
  label: string;
  /** Puts the menu away. */
  close: () => void;
  /** Told when the menu opens and closes. */
  onOpenChange: (isOpen: boolean) => void;
  /** Whether a filter it held has been taken off, which closes it. */
  hasLostFilter: boolean;
}

/** The "+N more" chip's menu: the filters that didn't fit, each opening its choices. */
const HiddenFiltersMenu = ({
  hidden,
  label,
  close,
  onOpenChange,
  hasLostFilter,
}: IHiddenFiltersMenuProps) => {
  useLayoutEffect(() => {
    onOpenChange(true);
    return () => onOpenChange(false);
  }, [onOpenChange]);

  useLayoutEffect(() => {
    if (hasLostFilter) {
      close();
    }
  }, [hasLostFilter, close]);

  return (
    <PopoverMenu
      actions={[
        hidden.map((chip) => ({
          id: chip.id,
          label: chip.name,
          icon: chip.icon,
          panelRole: "menu" as const,
          panelSize: chip.panelSize ?? "md",
          panel: chip.panel,
        })),
      ]}
      label={label}
      onSelect={close}
    />
  );
};

interface IVisibleChipsOptions {
  /** The active filters, in order. */
  chips: IFilterChipsItem[];
  /** How many fit, from the front. */
  visibleCount: number;
  /** Whether every chip is drawn to be measured. */
  isMeasuring: boolean;
  /** The chips the open "+N more" menu holds; null while it's closed. */
  openHiddenIds: string[] | null;
}

/** The chips drawn in the row: all of them to measure, else those the "+N more" menu doesn't hold. */
const getVisibleChips = ({
  chips,
  visibleCount,
  isMeasuring,
  openHiddenIds,
}: IVisibleChipsOptions) => {
  if (isMeasuring) {
    return chips;
  }

  if (openHiddenIds) {
    return chips.filter((chip) => !openHiddenIds.includes(chip.id));
  }

  return chips.slice(0, visibleCount);
};

/**
 * The active filters' chips in a row, as many as fit the room it's given; the rest collapse into
 * a "+N more" chip with no icon, which opens a menu of just those filters, each opening its choices
 * as a submenu, and whose × clears them all.
 *
 * As a toolbar does, it draws every chip once, before paint, to measure them, and keeps their
 * widths until the chips change; as the row resizes it only works out again how many fit, with
 * {@link fitVisibleItems}. It waits to measure while the row has no width, such as on a hidden
 * page, since every chip would measure 0 and seem to fit.
 *
 * While the "+N more" menu is open, the chips it holds stay hidden and the row doesn't refit until
 * it closes, so a submenu open in it stays put as its label changes or the row resizes. Taking off
 * a filter it holds closes it. If the "+N more" chip goes, whether after its menu closes or because
 * its × cleared everything it held, focus moves to the last chip rather than being lost.
 */
export const FilterChips = ({
  chips,
  moreLabel,
  moreRemoveLabel,
  moreMenuLabel,
  onRemoveMany,
}: IFilterChipsProps) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [measurement, setMeasurement] = useState<IChipsMeasurement | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);
  const lastHiddenIdsRef = useRef<string[]>([]);
  const refocusPendingRef = useRef(false);
  const [openHiddenIds, setOpenHiddenIds] = useState<string[] | null>(null);
  const handleMoreOpenChange = useCallback(
    (isOpen: boolean) => setOpenHiddenIds(isOpen ? lastHiddenIdsRef.current : null),
    [],
  );

  const signature = chips.map((chip) => `${chip.id}:${chip.label}`).join("|");
  const isMeasuring = !!chips.length && measurement?.signature !== signature;

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!isMeasuring || !row || !row.clientWidth) {
      return;
    }

    const children = Array.from(row.children) as HTMLElement[];

    setMeasurement({
      signature,
      metrics: {
        itemWidths: children
          .filter((child) => child.hasAttribute(CHIP_ATTRIBUTE))
          .map((child) => child.offsetWidth),
        overflowWidth:
          children.find((child) => child.hasAttribute(MORE_ATTRIBUTE))?.offsetWidth ?? 0,
        gap: parsePx(getComputedStyle(row).columnGap),
        padding: 0,
      },
    });
  }, [isMeasuring, signature, availableWidth]);

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!row) {
      return undefined;
    }

    const update = () => setAvailableWidth(row.clientWidth);

    update();

    if (typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(update);
    observer.observe(row);
    return () => observer.disconnect();
  }, []);

  const visibleCount = isMeasuring
    ? chips.length
    : fitVisibleItems({
        itemCount: chips.length,
        availableWidth,
        metrics: measurement?.metrics ?? null,
      }).size;

  const visible = getVisibleChips({ chips, visibleCount, isMeasuring, openHiddenIds });
  const hidden = openHiddenIds
    ? chips.filter((chip) => openHiddenIds.includes(chip.id))
    : chips.slice(visibleCount);

  const hasMoreChip = isMeasuring || !!hidden.length || !!openHiddenIds;

  useLayoutEffect(() => {
    if (!isMeasuring && !openHiddenIds) {
      lastHiddenIdsRef.current = hidden.map((chip) => chip.id);
    }
  });

  useLayoutEffect(() => {
    if (openHiddenIds) {
      refocusPendingRef.current = true;
      return;
    }

    if (!refocusPendingRef.current || isMeasuring) {
      return;
    }

    refocusPendingRef.current = false;
    const row = rowRef.current;

    if (!row || hasMoreChip || row.ownerDocument.activeElement !== row.ownerDocument.body) {
      return;
    }

    const shownChips = row.querySelectorAll(`[${CHIP_ATTRIBUTE}]`);
    shownChips[shownChips.length - 1]?.querySelector("button")?.focus();
  });

  return (
    <div className="flex min-w-0 flex-1 items-center gap-x-2" ref={rowRef}>
      {visible.map((chip) => (
        <div className="flex shrink-0" key={chip.id} {...{ [CHIP_ATTRIBUTE]: true }}>
          {toChip(chip)}
        </div>
      ))}

      {hasMoreChip && (
        <div className="flex shrink-0" {...{ [MORE_ATTRIBUTE]: true }}>
          <FilterChip
            label={moreLabel(isMeasuring ? chips.length : hidden.length)}
            panel={({ close }) => (
              <HiddenFiltersMenu
                close={close}
                hasLostFilter={!!openHiddenIds && hidden.length < openHiddenIds.length}
                hidden={hidden}
                label={moreMenuLabel}
                onOpenChange={handleMoreOpenChange}
              />
            )}
            removeLabel={moreRemoveLabel(isMeasuring ? chips.length : hidden.length)}
            testId="filter-chip-more"
            onRemove={() => {
              refocusPendingRef.current = true;
              onRemoveMany(hidden.map((chip) => chip.id));
            }}
          />
        </div>
      )}
    </div>
  );
};
