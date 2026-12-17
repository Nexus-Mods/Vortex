import type { ITableColumn, TableColumnWidth } from "../Table.types";

/** A column without a width shares what's left, but never shrinks past this when columns overflow. */
export const DEFAULT_COLUMN_WIDTH: TableColumnWidth = "minmax(280px, 1fr)";

/** How far an arrow key resizes a column, in px. */
export const RESIZE_STEP = 16;

/** How narrow a column can be resized to, unless it sets its own `minWidth`. */
export const MIN_COLUMN_WIDTH = 60;

type SizedColumn = Pick<ITableColumn<unknown>, "width" | "minWidth">;

/** The least a column can be resized to: its own `minWidth`, or {@link MIN_COLUMN_WIDTH}. */
export const minColumnWidth = (column: SizedColumn): number => column.minWidth ?? MIN_COLUMN_WIDTH;

/** Whether the user can resize a column: any, unless it says not. */
export const isResizable = (column: Pick<ITableColumn<unknown>, "resizable">): boolean =>
  column.resizable !== false;

/** Whether a column shares what's left of the table's width with any others that do. */
export const sharesSpace = (column: SizedColumn): boolean =>
  (column.width ?? DEFAULT_COLUMN_WIDTH).includes("fr");

/** A width a column is resized to: exactly so many px, or at least so many, sharing what's left. */
export type ResizedWidth = number | { atLeast: number };

/**
 * A column's grid track: its own, or the width it was resized to, which a column that shared
 * what's left then stops doing unless it's only kept at least that.
 */
export const columnTrack = (column: SizedColumn, width?: ResizedWidth): string => {
  if (width === undefined) {
    return column.width ?? DEFAULT_COLUMN_WIDTH;
  }

  if (typeof width === "number") {
    return `${Math.max(width, minColumnWidth(column))}px`;
  }

  return `minmax(${Math.max(width.atLeast, minColumnWidth(column))}px, 1fr)`;
};

/**
 * The columns' grid tracks. In a table whose columns resize, once none shares what's left, a
 * gap takes it: before the sticky column, so that stays at the right, or after the last.
 */
export const columnTracks = (
  columns: Array<Pick<ITableColumn<unknown>, "width" | "resizable" | "sticky"> & { id: string }>,
  widthOf: (columnId: string) => ResizedWidth | undefined,
  resizes: boolean,
): string[] => {
  const tracks = columns.map((column) =>
    columnTrack(column, resizes && isResizable(column) ? widthOf(column.id) : undefined),
  );

  if (!resizes || tracks.some((track) => track.includes("fr"))) {
    return tracks;
  }

  const sticky = columns.findIndex((column) => column.sticky === "end");
  const gapAt = sticky === -1 ? tracks.length : sticky;
  return [...tracks.slice(0, gapAt), "minmax(0, 1fr)", ...tracks.slice(gapAt)];
};

/** A fixed column's own width in px; unset for one whose width isn't a single `Npx`. */
const ownWidth = (column: SizedColumn): number | undefined => {
  const px = /^(\d+(?:\.\d+)?)px$/.exec(column.width ?? "");
  return px ? Number(px[1]) : undefined;
};

/**
 * A width a column was resized to, worth keeping, no narrower than its least. A fixed column
 * keeps none at its own width, so a later change to that width still reaches it.
 */
export const keptWidth = (column: SizedColumn, width: number): number | undefined => {
  const rounded = Math.max(Math.round(width), minColumnWidth(column));
  return rounded === ownWidth(column) ? undefined : rounded;
};
