import type { ReactNode } from "react";

import type { IToolbarContext } from "@/ui/components/toolbar/Toolbar.context";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";

/** A collapsible run of rows under a row of its own. */
export interface ITableGroup<T> {
  /** Stable, unique identifier for the group. */
  id: string;
  /** The group's name, which also names its collapse button. */
  label: string;
  /** The rows under it, shown while it's open. */
  rows: T[];
  /** A picture whose colour tints the group's row and the rows under it. */
  image?: string;
}

/**
 * A track that doesn't size to its content: the table only renders the rows in view, so
 * an `auto` track would change width as it scrolls.
 */
export type TableColumnWidth = `${number}px` | `${number}fr` | `minmax(${string})`;

export interface ITableColumn<T, G extends ITableGroup<T> = ITableGroup<T>> {
  /** Stable, unique identifier for the column. */
  id: string;
  /** Header label, also the column's accessible name. */
  header: string;
  /** The column's cell in an item's row. */
  cell: (row: T) => ReactNode;
  /** The column's cell in a group's row. The first column's follows the collapse button. */
  groupCell?: (group: G) => ReactNode;
  /** A grid track, e.g. `"minmax(120px, 1fr)"` or `"206px"`. Default `"minmax(280px, 1fr)"`. */
  width?: TableColumnWidth;
  /** Where the header and cells sit in the column. Default `start`. */
  align?: "start" | "end";
  /** `end` keeps the last column at the right of the view while the columns overflow. */
  sticky?: "end";
  /** For a sticky column, how far its cell widens over the cells before it while its row is hovered. */
  revealWidth?: `${number}px`;
  /** The least the user can resize it to, in px. Default 60. */
  minWidth?: number;
  /** `false` keeps it at its `width`. Default `true`. */
  resizable?: boolean;
  /** Makes the column sortable: compares two rows for A to Z, as `Array.sort` does. */
  sort?: (a: T, b: T) => number;
  /** Whether a row has no value, which sorts it last either way. */
  isBlank?: (row: T) => boolean;
}

/** The column the rows are sorted by, and which way. */
export interface ITableSort {
  /** The sorted column's `id`. */
  columnId: string;
  /** A to Z, or Z to A; the values `aria-sort` takes. */
  direction: "ascending" | "descending";
}

/** What a context menu was opened on: a group header, a row, or a row in a multi-selection. */
export type TableMenuTarget = "group" | "row" | "selection";

export type ITableProps<T, G extends ITableGroup<T> = ITableGroup<T>> = {
  /** The columns, in order, each making a track of the table's grid. */
  columns: Array<ITableColumn<T, G>>;
  /** A row's stable, unique id, which keys it across renders. */
  getRowId: (row: T) => string;
  /** The table's accessible name. */
  label: string;
  /** Controls above the header row, in the sticky head: a page's tabs and actions. */
  toolbar?: ReactNode;
  /** A panel pinned over the right edge, outside the grid, hung from the view's top right. */
  aside?: ReactNode;
  /** The room the columns leave at their right for `aside`. */
  asideWidth?: `${number}rem`;
  /** Along the bottom of the view, below the rows: a bar for the selected rows. */
  footer?: ReactNode;
  /** In place of the rows while there are none: what a search that matched nothing says. */
  empty?: ReactNode;
  /** Resized columns' widths in px, by id; a column not in it is at its `width`. */
  columnWidths?: { [columnId: string]: number };
  /** Takes the widths a resize changes, by id, `undefined` for one reset; unset, none resize. */
  onColumnWidthsChange?: (widths: { [columnId: string]: number | undefined }) => void;
  /** The sort to start with; unset, the rows keep the order they're given in. */
  defaultSort?: ITableSort;
  /** The sort, when the page keeps it; the table then sorts by it and doesn't keep its own. */
  sort?: ITableSort;
  /** Takes the sort a header click asks for, when the page keeps it. */
  onSortChange?: (sort: ITableSort) => void;
  /** The collapsed groups' ids, when the page keeps them; the table then doesn't keep its own. */
  collapsed?: readonly string[];
  /** Takes the collapsed groups' ids after a group is collapsed or opened, when the page keeps them. */
  onCollapsedChange?: (collapsed: string[]) => void;
  /** Classes for the table's grid element. */
  className?: string;
  /** Classes for an item's row, beside its own; unset or `undefined`, none. */
  getRowClassName?: (row: T) => string | undefined;
  /** Whether an item's row is muted, as one that's off: faded, all but its sticky end cell. */
  isRowMuted?: (row: T) => boolean;
  /** Lets rows be selected, each from a checkbox at its start, every row from the header's. */
  selectable?: boolean;
  /** A row's name, for its checkbox. */
  getRowLabel?: (row: T) => string;
  /** The selected rows' ids, for a page that acts on them; unset, the table keeps its own. */
  selectedIds?: ReadonlySet<string>;
  /** Takes the selection the user changes it to, with `selectedIds`. */
  onSelectedIdsChange?: (ids: ReadonlySet<string>) => void;
  /**
   * A double-click on a row, not on a control in it, to act on it. A selectable table
   * selects just that row first, and its second click doesn't deselect it.
   */
  onRowDoubleClick?: (row: T) => void;
  /** A row's context menu, given the way to close it; unset, rows have none. */
  rowMenu?: (row: T, close: () => void) => ReactNode;
  /** A group heading's own actions, after the built-ins in its "…" and right-click menu. */
  groupMenu?: (group: G) => IToolbarAction[];
  /** Counts the clicks in a heading's menus, built-ins included, as a toolbar's `tracking` does. */
  groupTracking?: IToolbarContext["tracking"];
  /** A row to bring into view and select, once the table has it. */
  focusRowId?: string;
  /** Told once `focusRowId`'s row is being scrolled to and selected, so it can be dropped. */
  onRowFocused?: () => void;
  /**
   * Told how far below the table's top its header row starts, in px, and again whenever the
   * toolbar above it grows or shrinks: for something over or beside the table to line up with it.
   */
  onHeaderOffsetChange?: (offset: number) => void;
  /** Told when a context menu opens, on what, and whether from the pointer or keyboard. */
  onMenuOpen?: (target: TableMenuTarget, via: "pointer" | "keyboard") => void;
} & (
  | {
      /** The rows, ungrouped. */
      rows: T[];
      groups?: never;
    }
  | {
      /** Grouped rows. A row can sit in more than one group. */
      groups: G[];
      rows?: never;
    }
);

/** One of the table's rows as it renders them: an item's row, or a group's own row. */
export type TableItem<T, G> =
  | {
      kind: "row";
      /** Unique among the table's rows; a row in two groups has a key for each. */
      key: string;
      /** The item the row shows. */
      row: T;
      /** 2 under a group, unset in a flat grid. */
      level?: number;
    }
  | {
      kind: "group";
      /** Unique among the table's rows. */
      key: string;
      /** The group the row heads. */
      group: G;
      /** Whether the group's rows are showing. */
      expanded: boolean;
    };
