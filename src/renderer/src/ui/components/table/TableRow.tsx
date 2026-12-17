import React, { type HTMLAttributes, memo, type MouseEvent, type ReactNode, useState } from "react";

import { joinClasses } from "@/ui/utils/joinClasses";

import type { ITableColumn, ITableGroup } from "./Table.types";
import { TableCell } from "./TableCell";
import { TableCheckbox } from "./TableCheckbox";
import { TableRowActiveContext, TableRowEngagedContext } from "./TableRow.context";
import type { ITableRowClick } from "./useTableSelection.hook";

interface ITableRowProps<T, G extends ITableGroup<T>> {
  /** Classes for the row, beside its own. */
  className?: string;
  /** The table's columns, each rendering one of the row's cells. */
  columns: Array<ITableColumn<T, G>>;
  /** Its place among the table's rows, under the head. */
  index: number;
  /** Whether it's muted: faded, all but its sticky end cell. */
  isMuted?: boolean;
  /** Its item's id, which its `data-testid` is made from and the selection holds. */
  rowId: string;
  /** Its key among the table's rows: a row in two groups has one for each. */
  rowKey: string;
  /** Its place among every row, the head's included, counting from 1. */
  rowIndex: number;
  /** The row's depth in a treegrid: 2 under a group. Unset in a flat grid. */
  level?: number;
  /** The item the row shows, passed to each column's cell. */
  row: T;
  /** Whether it's selected; unset when rows can't be, and then it has no checkbox. */
  checked?: boolean;
  /** Names its checkbox, at the start of its first cell. */
  checkboxLabel?: string;
  /** The column the rows are sorted by, whose cell stands out. */
  sortedColumnId?: string;
  /** Ticks or unticks its checkbox. */
  onCheck?: (rowKey: string, rowId: string, checked: boolean) => void;
  /** A click on the row, not on a control in it, with the keys held. */
  onClick?: (rowKey: string, rowId: string, click: ITableRowClick) => void;
  /** A double-click on the row, not on a control in it; its second click isn't an `onClick`. */
  onDoubleClick?: (rowKey: string, row: T) => void;
  /** Opens the row's context menu, from a right-click or the keyboard's menu key. */
  onContextMenu?: (rowKey: string, row: T, event: MouseEvent<HTMLDivElement>) => void;
}

// What a click lands on to use a control in the row, rather than to select the row.
const CONTROL = 'a, button, input, select, textarea, [role="button"], [role="checkbox"]';

/**
 * Whether a click is on the row itself. One in a panel a control opened reaches the row too,
 * through React, though the panel is portalled out of it.
 */
const isRowClick = (event: MouseEvent<HTMLDivElement>) => {
  const target = event.target as Element;
  return event.currentTarget.contains(target) && target.closest(CONTROL) === null;
};

/** Whether Ctrl, Cmd or Shift is held, which makes a click only change the selection. */
const isModified = (event: MouseEvent<HTMLDivElement>) =>
  event.ctrlKey || event.metaKey || event.shiftKey;

/**
 * The row's element, which notes once it's pointed at or focused, and whether it is now, and
 * counts as both while it's selected, so a selected row's actions show as a hovered one's do.
 * Its cells come in as `children`, made by {@link TableRow}, so noting it re-renders only the
 * cells that read it.
 */
const EngagingRow = ({
  children,
  selected,
  ...props
}: HTMLAttributes<HTMLDivElement> & { children: ReactNode; selected: boolean }) => {
  const [engaged, setEngaged] = useState(false);
  const [pointed, setPointed] = useState(false);
  const [focused, setFocused] = useState(false);

  return (
    <div
      {...props}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setFocused(false);
        }
      }}
      onFocus={() => {
        setEngaged(true);
        setFocused(true);
      }}
      onPointerEnter={() => {
        setEngaged(true);
        setPointed(true);
      }}
      onPointerLeave={() => setPointed(false)}
    >
      <TableRowEngagedContext.Provider value={engaged || selected}>
        <TableRowActiveContext.Provider value={pointed || focused || selected}>
          {children}
        </TableRowActiveContext.Provider>
      </TableRowEngagedContext.Provider>
    </div>
  );
};

const TableRowView = <T, G extends ITableGroup<T>>({
  className,
  columns,
  index,
  isMuted,
  level,
  row,
  rowId,
  rowKey,
  rowIndex,
  checked,
  checkboxLabel,
  sortedColumnId,
  onCheck,
  onClick,
  onDoubleClick,
  onContextMenu,
}: ITableRowProps<T, G>) => (
  <EngagingRow
    aria-level={level}
    aria-rowindex={rowIndex}
    aria-selected={checked}
    className={joinClasses(["nxm-table-row", className])}
    data-index={index}
    data-muted={isMuted ? "" : undefined}
    data-testid={`table-row-${rowId}`}
    selected={checked ?? false}
    role="row"
    onClick={(event) => {
      // A double-click's second click, which would deselect the row it acts on. A modified
      // click never acts on the row, so each one is its own toggle or range.
      const isRepeat = onDoubleClick !== undefined && event.detail > 1 && !isModified(event);
      if (onClick !== undefined && !isRepeat && isRowClick(event)) {
        onClick(rowKey, rowId, { toggle: event.ctrlKey || event.metaKey, range: event.shiftKey });
      }
    }}
    onContextMenu={(event) => {
      if (onContextMenu && event.currentTarget.contains(event.target as Node)) {
        onContextMenu(rowKey, row, event);
      }
    }}
    onDoubleClick={(event) => {
      if (onDoubleClick !== undefined && !isModified(event) && isRowClick(event)) {
        onDoubleClick(rowKey, row);
      }
    }}
    // Shift and Ctrl would otherwise select the text between this click and the last, and a
    // double-click the word under it.
    onMouseDown={(event) => {
      const selectsText =
        (onClick !== undefined && (event.shiftKey || event.ctrlKey)) ||
        (onDoubleClick !== undefined && event.detail > 1);
      if (selectsText && isRowClick(event)) {
        event.preventDefault();
      }
    }}
  >
    {columns.map((column, index) => (
      <TableCell
        align={column.align}
        key={column.id}
        sorted={column.id === sortedColumnId}
        sticky={column.sticky}
      >
        {index === 0 && checked !== undefined && (
          <TableCheckbox
            checked={checked}
            label={checkboxLabel ?? ""}
            onChange={(isChecked) => onCheck?.(rowKey, rowId, isChecked)}
          />
        )}
        {column.cell(row)}
      </TableCell>
    ))}
  </EngagingRow>
);

/**
 * One item's row: a cell per column, each a subgrid track of the table. Tells its cells once
 * it's been pointed at or focused, through `useTableRowEngaged`, and while it is, through
 * `useTableRowActive`. Draws again only when its props do, so a change to one row leaves the
 * others as they were. Its handlers are the table's, the same for every row and every render,
 * and each is told which row it's for.
 */
export const TableRow = memo(TableRowView) as typeof TableRowView;
