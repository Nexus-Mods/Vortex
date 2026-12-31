import React, {
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type MouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import {
  ContextMenu,
  contextMenuPosition,
  type IContextMenuPosition,
  openedFromKeyboard,
} from "@/ui/components/context_menu/ContextMenu";
import { Toolbar } from "@/ui/components/toolbar/Toolbar";
import { ToolbarGroup } from "@/ui/components/toolbar/ToolbarGroup";
import { ToolbarMenu } from "@/ui/components/toolbar/ToolbarMenu";
import { hasOpenTooltip } from "@/ui/components/tooltip/Tooltip";
import { joinClasses } from "@/ui/utils/joinClasses";

import type { ITableGroup, ITableProps, TableItem } from "./Table.types";
import {
  columnTracks,
  isResizable,
  keptWidth,
  type ResizedWidth,
  sharesSpace,
} from "./table_column_resize/tableColumnResize";
import { TableGroup } from "./TableGroup";
import { tableGroupBlocks } from "./tableGroupBlocks";
import { tableGroupMenuActions } from "./TableGroupMenu";
import { TableGroupRow } from "./TableGroupRow";
import { TableHeader } from "./TableHeader";
import { TableRow } from "./TableRow";
import { TableSpacer } from "./TableSpacer";
import { useScrollableRight } from "./use_scrollable_right/useScrollableRight.hook";
import { useTableCollapse } from "./use_table_collapse/useTableCollapse.hook";
import { type ITableRowClick, useTableSelection } from "./useTableSelection.hook";
import { useTableSort } from "./useTableSort.hook";
import { useTableVirtualizer } from "./useTableVirtualizer.hook";

// Fixed, so the virtualiser knows every row's height without measuring; table.css reads them.
const ROW_HEIGHT = 40;
const GROUP_ROW_HEIGHT = 48;
const GROUP_ROW_GAP = 4;

/**
 * A resized column's drawn width; the columns sharing what's left that it holds if it widens;
 * and those sharing it that were resized before, kept at least that if it narrows.
 */
interface ResizeStart {
  from: number;
  held: { [columnId: string]: number };
  floored: { [columnId: string]: number };
}

/** The other columns' widths in a resize to `width`: held if it's wider, else kept at least. */
const othersAt = (
  { from, held, floored }: ResizeStart,
  width: number,
): { [columnId: string]: ResizedWidth } =>
  width > from
    ? held
    : Object.fromEntries(Object.entries(floored).map(([id, atLeast]) => [id, { atLeast }]));

const isSelectAll = (event: KeyboardEvent) =>
  // On macOS, Ctrl+A moves to the line's start; select-all is Cmd+A.
  (process.platform === "darwin" ? event.metaKey : event.ctrlKey) &&
  !event.shiftKey &&
  !event.altKey &&
  // A non-Latin layout reports its own letter, so fall back to where A is.
  (event.key.toLowerCase() === "a" || (!/^[a-z]$/i.test(event.key) && event.code === "KeyA"));

// Escape alone, so Shift+Escape or a window manager's chord leaves the selection be.
const isClearSelection = (event: KeyboardEvent) =>
  event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;

// Where Ctrl+A and Escape already mean something: a text field, or whatever the aside holds.
const ownsSelectionKeys = (target: Element) =>
  !!target.closest(
    'input:not([type="checkbox"], [type="radio"], [type="range"], [type="button"], [type="submit"], [type="reset"], [type="color"], [type="file"], [type="image"]), textarea, select, [contenteditable]:not([contenteditable="false"]), .nxm-table-aside',
  );

/**
 * A column-driven table drawn as one CSS grid: the columns' widths make its tracks, and
 * every row is a subgrid of them, so cells line up across rows without a `<table>`.
 * Carries the grid roles, so it reads as a table to assistive tech; grouped, it's a
 * treegrid whose group rows collapse. Only the rows in view render, against the page's
 * scroller, under a header that sticks to it. A right-click on a row offers its `rowMenu`, once
 * the row is selected, and a double-click acts on it through `onRowDoubleClick`, selected alone;
 * one with Ctrl, Cmd or Shift held doesn't.
 * Every selected row shows what's in it as a hovered one does, so a table that shows actions in
 * its rows decides itself what several selected rows show.
 *
 * Each group's heading and rows render in a rowgroup as tall as all its rows, rendered or not,
 * so the heading sticks under the header while they pass and the next group's pushes it off.
 *
 * A group heading has a "…" at its end, in the sticky column or the last, and a right-click menu,
 * both listing the same items, drawn by the toolbar components as a row's are. First the table's
 * built-in items, each with a stable id (`collapse`, `collapse-all`, `select-all`): collapsing or
 * expanding the group or every group, and selecting its rows. Then the page's `groupMenu` actions.
 * The heading's toolbar counts every click through `groupTracking`, as a row's toolbar counts its
 * own; the built-ins say in `trackingProperties` which way they went.
 *
 * Given `focusRowId`, it opens the first group that row is in and scrolls the row into view once
 * it has it, then selects it alone; the group opens while rendering, so its rows are counted
 * before it's scrolled to.
 *
 * The grid role sits on a `display: contents` wrapper, so an `aside` shares the layout but not
 * the grid. A click on its empty space, not the head or the aside, clears the selection.
 *
 * With selectable rows, a click focuses the table, out of the Tab order, and Ctrl+A (Cmd+A on
 * macOS) then selects every row on show, not those in a collapsed group, and Escape clears the
 * selection, except from a text field or the aside, which keep their own. The aside is focusable,
 * so a click on its plain text focuses it rather than the table. An open menu or tooltip takes
 * Escape to close, and with none of the rows selected it's left to whatever else listens; held
 * down, it stays the table's once it has cleared the selection, as Ctrl+A does.
 */
export const Table = <T, G extends ITableGroup<T> = ITableGroup<T>>({
  columns,
  rows,
  groups,
  getRowId,
  label,
  toolbar,
  aside,
  asideWidth,
  footer,
  empty,
  defaultSort,
  sort: givenSort,
  onSortChange,
  collapsed: givenCollapsed,
  onCollapsedChange,
  columnWidths,
  onColumnWidthsChange,
  className,
  getRowClassName,
  isRowMuted,
  selectable = false,
  getRowLabel,
  selectedIds,
  onSelectedIdsChange,
  onRowDoubleClick,
  rowMenu,
  groupMenu,
  groupTracking,
  focusRowId,
  onRowFocused,
  onMenuOpen,
  onHeaderOffsetChange,
}: ITableProps<T, G>) => {
  const { t } = useTranslation();
  const { sort, sortRows, toggleSort } = useTableSort(columns, defaultSort, {
    sort: givenSort,
    onSortChange,
  });

  // Each row once, though a row in two groups shows in both.
  const rowIds = useMemo(
    () => [...new Set((rows ?? groups?.flatMap((group) => group.rows) ?? []).map(getRowId))],
    [getRowId, groups, rows],
  );

  const focusRowGroup = focusRowId
    ? groups?.find((group) => group.rows.some((row) => getRowId(row) === focusRowId))
    : undefined;

  const { collapsed, toggle, setAllExpanded } = useTableCollapse({
    collapsed: givenCollapsed,
    onCollapsedChange,
    opening: useMemo(() => [focusRowGroup?.id], [focusRowGroup?.id]),
  });

  const [menu, setMenu] = useState<
    | { position: IContextMenuPosition; kind: "row"; rowId: string }
    | { position: IContextMenuPosition; kind: "group"; groupId: string }
  >();

  const menuGroup =
    menu?.kind === "group" ? groups?.find((group) => group.id === menu.groupId) : undefined;

  const menuRow =
    menu?.kind === "row"
      ? (rows ?? groups?.flatMap((group) => group.rows))?.find(
          (row) => getRowId(row) === menu.rowId,
        )
      : undefined;

  // Closed while rendering once what it was opened on is gone, so it never shows a frame for
  // nothing.
  if ((menu?.kind === "group" && !menuGroup) || (menu?.kind === "row" && menuRow === undefined)) {
    setMenu(undefined);
  }

  // Every row in order, a group's under it while it's open, as the virtualiser counts them.
  const items = useMemo<Array<TableItem<T, G>>>(() => {
    if (groups === undefined) {
      return sortRows(rows).map((row) => ({ kind: "row", key: getRowId(row), row }));
    }

    return groups.flatMap((group): Array<TableItem<T, G>> => {
      const expanded = !collapsed.has(group.id);

      const groupItem: TableItem<T, G> = {
        kind: "group",
        key: `group:${group.id}`,
        group,
        expanded,
      };

      if (!expanded) {
        return [groupItem];
      }

      return [
        groupItem,
        ...sortRows(group.rows).map(
          (row): TableItem<T, G> => ({
            kind: "row",
            key: `${group.id}:${getRowId(row)}`,
            row,
            level: 2,
          }),
        ),
      ];
    });
  }, [collapsed, getRowId, groups, rows, sortRows]);

  const shownRows = useMemo(
    () =>
      items.flatMap((item) =>
        item.kind === "row" ? [{ key: item.key, id: getRowId(item.row) }] : [],
      ),
    [getRowId, items],
  );

  const selection = useTableSelection(rowIds, shownRows, selectedIds, onSelectedIdsChange);

  const groupMenuOptions = (group: G) => ({
    allSelected:
      !!group.rows.length && group.rows.every((row) => selection.selected.has(getRowId(row))),
    expanded: !collapsed.has(group.id),
    onDeselectAll: selectable ? () => selection.remove(group.rows.map(getRowId)) : undefined,
    onSelectAll: selectable ? () => selection.add(group.rows.map(getRowId)) : undefined,
    onSetAllExpanded: (expanded: boolean) =>
      setAllExpanded({ expanded, groupIds: (groups ?? []).map((other) => other.id) }),
    onToggle: () => toggle(group.id),
  });

  const groupActions = (group: G) => [
    ...tableGroupMenuActions({ ...groupMenuOptions(group), t }),
    ...(groupMenu?.(group) ?? []),
  ];

  const getItemKey = useCallback((index: number) => items[index].key, [items]);
  const getItemSize = useCallback(
    (index: number) =>
      items[index].kind === "group" ? GROUP_ROW_HEIGHT + GROUP_ROW_GAP : ROW_HEIGHT,
    [items],
  );

  const stickyIndexes = useMemo(
    () => items.flatMap((item, index) => (item.kind === "group" ? [index] : [])),
    [items],
  );

  const virtual = useTableVirtualizer({
    count: items.length,
    getItemKey,
    getItemSize,
    stickyIndexes,
  });
  useScrollableRight(virtual.scroller, virtual.tableRef);

  const { ready, scrollToIndex } = virtual;

  useEffect(() => {
    if (!focusRowId || !ready) {
      return;
    }

    const index = items.findIndex(
      (item) => item.kind === "row" && getRowId(item.row) === focusRowId,
    );
    if (index === -1) {
      return;
    }

    scrollToIndex(index);
    onSelectedIdsChange?.(new Set([focusRowId]));
    onRowFocused?.();
  }, [focusRowId, getRowId, items, onRowFocused, onSelectedIdsChange, ready, scrollToIndex]);

  const stickyEnd = columns.find((column) => column.sticky === "end");
  const revealWidth = stickyEnd?.revealWidth;

  // The rows in the sticky head, which come before the table's own in aria-rowindex.
  const headRows = toolbar ? 2 : 1;
  const showsEmpty = items.length === 0 && !!empty;
  // The rows after the head: the items, or what stands in for them.
  const bodyRows = showsEmpty ? 1 : items.length;

  const starts = useMemo(() => {
    const tops = [0];
    items.forEach((_, index) => tops.push(tops[index] + getItemSize(index)));
    return tops;
  }, [getItemSize, items]);

  // The toolbar grows as what's in it wraps, and the head and the scroll margins reckon with its
  // height, so it's measured into the variable they read.
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [toolbarHeight, setToolbarHeight] = useState<number>();
  const hasToolbar = !!toolbar;

  useLayoutEffect(() => {
    const element = toolbarRef.current;
    if (element === null || typeof ResizeObserver === "undefined") {
      return undefined;
    }

    const observer = new ResizeObserver(() => setToolbarHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasToolbar]);

  const { tableRef } = virtual;
  const resizes = !!onColumnWidthsChange;

  // Measured within the head, which sticks, so it's the same scrolled or not; again once the
  // toolbar's new height is drawn.
  useLayoutEffect(() => {
    const head = tableRef.current?.querySelector(".nxm-table-head");
    const header = head?.querySelector(".nxm-table-header");
    if (onHeaderOffsetChange && head && header) {
      onHeaderOffsetChange(header.getBoundingClientRect().top - head.getBoundingClientRect().top);
    }
  }, [onHeaderOffsetChange, tableRef, toolbarHeight]);

  const template = (widths: { [columnId: string]: ResizedWidth | undefined }) =>
    [
      "var(--nxm-table-gutter-start)",
      ...columnTracks(columns, (columnId) => widths[columnId], resizes),
      "calc(var(--nxm-table-gutter) + var(--nxm-table-aside-width))",
    ].join(" ");

  const savedTemplate = template(columnWidths ?? {});

  const drawnWidth = (columnId: string) =>
    [
      ...(tableRef.current?.querySelectorAll<HTMLElement>(".nxm-table-header [data-column-id]") ??
        []),
    ]
      .find((header) => header.dataset.columnId === columnId)
      ?.getBoundingClientRect().width;

  /**
   * Where a resize starts: the resized column's drawn width, and the columns that share what's
   * left at theirs, held there while it's wider so it pushes the columns after it along rather
   * than taking their room. While it's narrower they take what it frees, those resized before
   * once it has freed more than the table overflowed. One whose header can't be measured isn't
   * held.
   */
  const resizeStart = (resizedId: string): ResizeStart => {
    const sharing = columns.filter(
      (column) => column.id !== resizedId && isResizable(column) && sharesSpace(column),
    );

    const held = Object.fromEntries(
      sharing.flatMap((column) => {
        if (columnWidths?.[column.id] !== undefined) {
          return [];
        }

        const drawn = drawnWidth(column.id);
        const width = drawn ? keptWidth(column, drawn) : undefined;
        return width === undefined ? [] : [[column.id, width]];
      }),
    );

    const floored = Object.fromEntries(
      sharing.flatMap((column) => {
        const saved = columnWidths?.[column.id];
        return saved === undefined ? [] : [[column.id, saved]];
      }),
    );

    return { from: drawnWidth(resizedId) ?? 0, held, floored };
  };

  /**
   * The other columns' widths to keep from a resize to `width`: if it narrowed, those kept at
   * least their width share what's left again once drawn wider than it.
   */
  const keptOthers = (
    start: ResizeStart,
    resizedId: string,
    width: number,
  ): { [columnId: string]: number | undefined } => {
    const element = tableRef.current;
    if (width > start.from) {
      return start.held;
    }
    if (!element) {
      return {};
    }

    element.style.gridTemplateColumns = template({
      ...columnWidths,
      ...othersAt(start, width),
      [resizedId]: width,
    });
    const freed = Object.entries(start.floored).flatMap(([id, saved]) =>
      (drawnWidth(id) ?? 0) > saved + 0.5 ? [[id, undefined]] : [],
    );
    element.style.gridTemplateColumns = savedTemplate;
    return Object.fromEntries(freed);
  };

  // Whether the Escape now held down cleared the selection, so its repeats are the table's too.
  const escapeClearedRef = useRef(false);

  // Where a drag started; its widths are drawn straight onto the grid as it goes, so the rows
  // don't render for every move, and kept in one change once it's let go of.
  const dragStartRef = useRef<ResizeStart>(undefined);

  // What the row handlers below read, kept current so the handlers stay the same between
  // renders and an unchanged row isn't drawn again.
  const latest = useRef({ getRowId, selection, selectable, onMenuOpen, onRowDoubleClick });
  latest.current = { getRowId, selection, selectable, onMenuOpen, onRowDoubleClick };

  const checkRow = useCallback((key: string, id: string, checked: boolean) => {
    latest.current.selection.checkbox({ key, id }).onChange(checked);
  }, []);

  const clickRow = useCallback((key: string, id: string, click: ITableRowClick) => {
    latest.current.selection.click({ key, id }, click);
  }, []);

  const doubleClickRow = useCallback((key: string, row: T) => {
    const { getRowId: idOf, selection: current, selectable: canSelect } = latest.current;
    if (canSelect) {
      current.only({ key, id: idOf(row) });
    }
    latest.current.onRowDoubleClick?.(row);
  }, []);

  const openRowMenu = useCallback((key: string, row: T, event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const {
      getRowId: idOf,
      selection: current,
      selectable: canSelect,
      onMenuOpen: opened,
    } = latest.current;
    const id = idOf(row);
    const inSelection = canSelect && current.selected.has(id) && current.selected.size > 1;
    opened?.(inSelection ? "selection" : "row", openedFromKeyboard(event) ? "keyboard" : "pointer");
    if (canSelect) {
      current.contextClick({ key, id });
    }
    setMenu({ position: contextMenuPosition(event), kind: "row", rowId: id });
  }, []);

  const renderItem = (index: number) => {
    const item = items[index];

    if (item.kind === "group") {
      return (
        <TableGroupRow
          columns={columns}
          expanded={item.expanded}
          group={item.group}
          index={index}
          menu={
            <Toolbar className="ml-auto pl-1" tracking={groupTracking}>
              <ToolbarGroup actions={groupActions(item.group)} maxVisible={0} />
            </Toolbar>
          }
          rowIndex={index + headRows + 1}
          onContextMenu={(event: MouseEvent<HTMLDivElement>) => {
            event.preventDefault();
            onMenuOpen?.("group", openedFromKeyboard(event) ? "keyboard" : "pointer");
            setMenu({
              position: contextMenuPosition(event),
              kind: "group",
              groupId: item.group.id,
            });
          }}
          onToggle={() => toggle(item.group.id)}
        />
      );
    }

    const rowId = getRowId(item.row);
    const box = selectable
      ? selection.checkbox({ key: item.key, id: rowId }, getRowLabel?.(item.row))
      : undefined;

    return (
      <TableRow
        checkboxLabel={box?.label}
        checked={box?.checked}
        className={getRowClassName?.(item.row)}
        columns={columns}
        index={index}
        isMuted={isRowMuted?.(item.row)}
        level={item.level}
        row={item.row}
        rowId={rowId}
        rowIndex={index + headRows + 1}
        rowKey={item.key}
        sortedColumnId={sort?.columnId}
        onCheck={selectable ? checkRow : undefined}
        onClick={selectable ? clickRow : undefined}
        onContextMenu={rowMenu ? openRowMenu : undefined}
        onDoubleClick={onRowDoubleClick ? doubleClickRow : undefined}
      />
    );
  };

  const blocks = tableGroupBlocks(
    virtual.items.map(({ index }) => index),
    stickyIndexes,
    starts,
  );

  /** A row's Ctrl/Shift mousedown is prevented to keep text unselected, which also blocks focus. */
  const focusOnRowPress = (event: MouseEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (
      selectable &&
      event.defaultPrevented &&
      event.currentTarget.contains(target) &&
      !!target.closest(".nxm-table-row")
    ) {
      event.currentTarget.focus({ preventScroll: true });
    }
  };

  const handleSelectionKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as Element;
    if (!selectable || !event.currentTarget.contains(target) || ownsSelectionKeys(target)) {
      return;
    }

    if (isSelectAll(event)) {
      event.preventDefault();
      selection.allShown();
    } else if (isClearSelection(event)) {
      if (!event.repeat) {
        escapeClearedRef.current =
          !menu && !hasOpenTooltip(target.ownerDocument) && selection.count > 0;

        if (escapeClearedRef.current) {
          selection.clear();
        }
      }

      if (escapeClearedRef.current) {
        event.preventDefault();
      }
    }
  };

  return (
    <div
      className={joinClasses(["nxm-table", className])}
      data-aside={asideWidth ? "" : undefined}
      data-grouped={groups ? "" : undefined}
      data-sticky-reveal={revealWidth ? "" : undefined}
      data-toolbar={toolbar ? "" : undefined}
      ref={virtual.tableRef}
      style={
        {
          "--nxm-table-row-height": `${ROW_HEIGHT}px`,
          "--nxm-table-group-row-height": `${GROUP_ROW_HEIGHT}px`,
          "--nxm-table-group-row-gap": `${GROUP_ROW_GAP}px`,
          "--nxm-table-sticky-reveal": revealWidth,
          "--nxm-table-toolbar-height": toolbarHeight ? `${toolbarHeight}px` : undefined,
          "--nxm-table-aside-width": asideWidth,
          gridTemplateColumns: savedTemplate,
        } as CSSProperties
      }
      tabIndex={selectable ? -1 : undefined}
      onClick={(event) => {
        const target = event.target as Element;
        if (
          selectable &&
          event.currentTarget.contains(target) &&
          target.closest('[role="row"], .nxm-table-head, .nxm-table-aside') === null
        ) {
          selection.clear();
        }
      }}
      onKeyDown={handleSelectionKey}
      onMouseDown={focusOnRowPress}
    >
      <div
        aria-label={label}
        aria-rowcount={bodyRows + headRows + (footer ? 1 : 0)}
        className="contents"
        role={groups === undefined ? "grid" : "treegrid"}
        onBlur={virtual.onBlur}
        onFocus={virtual.onFocus}
      >
        <TableHeader
          checkbox={selectable ? selection.header : undefined}
          columns={columns}
          sort={sort}
          toolbar={toolbar}
          toolbarRef={toolbarRef}
          onColumnDrag={(columnId, width) => {
            const element = tableRef.current;
            if (width === undefined) {
              dragStartRef.current = undefined;
              if (element) {
                element.style.gridTemplateColumns = savedTemplate;
              }
              return;
            }

            dragStartRef.current ??= resizeStart(columnId);
            if (element) {
              element.style.gridTemplateColumns = template({
                ...columnWidths,
                ...othersAt(dragStartRef.current, width),
                [columnId]: width,
              });
            }
          }}
          onColumnResize={
            onColumnWidthsChange &&
            ((columnId, width) => {
              const column = columns.find(({ id }) => id === columnId);
              if (!column) {
                return;
              }
              if (width === undefined) {
                onColumnWidthsChange({ [columnId]: undefined });
                return;
              }
              onColumnWidthsChange({
                ...keptOthers(dragStartRef.current ?? resizeStart(columnId), columnId, width),
                [columnId]: keptWidth(column, width),
              });
            })
          }
          onSort={toggleSort}
        />

        {/* Always rendered, at the top of the rows: where the virtualiser measures from. */}
        <div className="nxm-table-spacer" ref={virtual.startRef} role="presentation" />

        {!groups &&
          virtual.items.map(({ gap, index }) => (
            <Fragment key={items[index].key}>
              {/* Rows out of view, before a focused row kept far from the rest too. */}
              <TableSpacer height={gap} />

              {renderItem(index)}
            </Fragment>
          ))}

        {!!groups &&
          blocks.blocks.map(({ endGap, gap, heading, rows: blockRows }) => {
            const item = items[heading];

            return (
              <Fragment key={`block:${item.key}`}>
                <TableSpacer height={gap} />

                <TableGroup image={item.kind === "group" ? item.group.image : undefined}>
                  {blockRows.map((row) => (
                    <Fragment key={items[row.index].key}>
                      <TableSpacer height={row.gap} />

                      {renderItem(row.index)}
                    </Fragment>
                  ))}

                  <TableSpacer height={endGap} />
                </TableGroup>
              </Fragment>
            );
          })}

        <TableSpacer height={groups ? blocks.endGap : virtual.endGap} />

        {showsEmpty && (
          <div aria-rowindex={headRows + 1} className="nxm-table-empty" role="row">
            <div aria-colspan={columns.length} className="nxm-table-empty-cell" role="gridcell">
              {empty}
            </div>
          </div>
        )}

        <ContextMenu position={menu?.position} onClose={() => setMenu(undefined)}>
          {(close) => {
            if (menu?.kind === "group") {
              if (!menuGroup) {
                return null;
              }

              return (
                <ToolbarMenu
                  actions={groupActions(menuGroup)}
                  label={t("{{name}} group actions", { name: menuGroup.label })}
                  tracking={groupTracking}
                  onSelect={close}
                />
              );
            }

            return menuRow === undefined ? null : rowMenu?.(menuRow, close);
          }}
        </ContextMenu>

        {!!footer && (
          <div aria-rowindex={bodyRows + headRows + 1} className="nxm-table-footer" role="row">
            <div aria-colspan={columns.length} className="nxm-table-footer-cell" role="gridcell">
              {footer}
            </div>
          </div>
        )}
      </div>

      {!!stickyEnd && <div aria-hidden className="nxm-table-end" />}

      {!!aside && (
        <div className="nxm-table-aside" tabIndex={-1}>
          {aside}
        </div>
      )}
    </div>
  );
};
