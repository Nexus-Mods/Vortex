import { createContext, useContext } from "react";

/** Whether a row has been pointed at or focused since it rendered, or is selected. */
export const TableRowEngagedContext = createContext(false);

/**
 * Whether the row a cell is in has been pointed at or focused since it rendered, and stays so
 * while the row does, or is selected: so a cell can hold off mounting what only shows then.
 * False outside a row.
 */
export const useTableRowEngaged = () => useContext(TableRowEngagedContext);

/** Whether a row is pointed at, has focus within it, or is selected. */
export const TableRowActiveContext = createContext(false);

/**
 * Whether the row a cell is in is pointed at, has focus within it, or is selected, as it is
 * now: so a cell can keep what only shows then up to date only while it does. False outside a
 * row.
 */
export const useTableRowActive = () => useContext(TableRowActiveContext);
