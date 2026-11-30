import React, { useLayoutEffect, useRef, useState } from "react";

import type { IIconProp } from "@/ui/components/icon/Icon";
import type { IDropdownSize } from "@/ui/components/popover/dropdownPanelClass";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IPopoverPanel } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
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

/** The "+N more" chip's menu: the filters that didn't fit, each opening its choices. */
const hiddenFiltersPanel =
  (hidden: IFilterChipsItem[], label: string): IPopoverPanel =>
  ({ close }) => (
    <PopoverMenu
      actions={[
        hidden.map((chip) => ({
          label: chip.name,
          icon: chip.icon,
          panelRole: "menu" as const,
          panelSize: chip.panelSize,
          panel: chip.panel,
        })),
      ]}
      label={label}
      onSelect={close}
    />
  );

/**
 * The active filters' chips in a row, as many as fit the room it's given; the rest collapse into
 * a "+N more" chip with no icon, which opens a menu of just those filters, each opening its choices
 * as a submenu, and whose × clears them all.
 *
 * As a toolbar does, it draws every chip once, before paint, to measure them, and keeps their
 * widths until the chips change; as the row resizes it only works out again how many fit, with
 * {@link fitVisibleItems}.
 */
export const FilterChips = ({
  chips,
  moreLabel,
  moreRemoveLabel,
  moreMenuLabel,
}: IFilterChipsProps) => {
  const rowRef = useRef<HTMLDivElement>(null);
  const [measurement, setMeasurement] = useState<IChipsMeasurement | null>(null);
  const [availableWidth, setAvailableWidth] = useState<number | null>(null);

  const signature = chips.map((chip) => `${chip.id}:${chip.label}`).join("|");
  const isMeasuring = chips.length > 0 && measurement?.signature !== signature;

  useLayoutEffect(() => {
    const row = rowRef.current;

    if (!isMeasuring || !row) {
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
  }, [isMeasuring, signature]);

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

  const hidden = chips.slice(visibleCount);

  return (
    <div className="flex min-w-0 flex-1 items-center gap-x-2" ref={rowRef}>
      {chips.slice(0, visibleCount).map((chip) => (
        <div className="flex shrink-0" key={chip.id} {...{ [CHIP_ATTRIBUTE]: true }}>
          {toChip(chip)}
        </div>
      ))}

      {(isMeasuring || hidden.length > 0) && (
        <div className="flex shrink-0" {...{ [MORE_ATTRIBUTE]: true }}>
          <FilterChip
            label={moreLabel(isMeasuring ? chips.length : hidden.length)}
            panel={hiddenFiltersPanel(hidden, moreMenuLabel)}
            removeLabel={moreRemoveLabel(isMeasuring ? chips.length : hidden.length)}
            testId="filter-chip-more"
            onRemove={() => hidden.forEach((chip) => chip.onRemove())}
          />
        </div>
      )}
    </div>
  );
};
