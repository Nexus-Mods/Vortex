import React, {
  type FocusEvent,
  type KeyboardEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";
import { hasModifierKey } from "@/ui/utils/hasModifierKey";
import { joinClasses } from "@/ui/utils/joinClasses";
import { SPLIT_ROOM_ATTRIBUTE } from "@/ui/utils/split_room/useSplitRoom.hook";
import {
  OVERFLOW_ITEM_ATTRIBUTE,
  useOverflowItems,
} from "@/ui/utils/use_overflow_items/useOverflowItems.hook";

import { ViewButton } from "./ViewButton";
import { ViewOverflowButton } from "./ViewOverflowButton";

export interface IViewPickerView {
  /** Its stable id, never its label. */
  id: string;
  /** Its name, as shown. */
  label: string;
  /** For a view of the user's own: what can be done with it, in groups, on its menu. */
  actions?: IMenuAction[][];
}

interface IViewPickerProps {
  /** Extra classes for the picker. */
  className?: string;
  /** Names the picker, for screen readers. */
  label: string;
  /** The open view's id; unset while none is. */
  selectedView?: string;
  /** The built-in views, then the user's own. */
  views: IViewPickerView[];
  /** Opens a view, by id. */
  onSelectView: (viewId: string) => void;
  /** Starts making a view of the user's own, from the "+" at the end; without it, no "+". */
  onAddView?: () => void;
  /** Takes what it measured, for a row sharing its room with another. */
  onMeasure?: (metrics: IOverflowMetrics) => void;
}

/** The Tab stop's name while it's on "+N more", which no view's id can be. */
const MORE_STOP = "\u0000more";

/** The picker's own views, in order: each one's pill, holding its "…" if it has one. */
const ownPills = (picker: HTMLElement) =>
  [...picker.querySelectorAll<HTMLElement>(".nxm-view-button")].filter(
    (pill) => pill.closest(".nxm-view-picker") === picker,
  );

/** A view's own button, in its pill. */
const viewButton = (pill: HTMLElement) =>
  pill.querySelector<HTMLElement>(".nxm-view-button-label") ?? pill;

/**
 * The views of a list people can switch between and add their own to: the built-in views,
 * then the user's own after a divider, each with a menu, then a "+" to make another. Views
 * aren't tabs, with no panels of their own, so they're toggle buttons.
 *
 * The views are one Tab stop: the one last focused while focus is in the picker, else the open
 * one, else the first. The arrow keys move focus between them, wrapping, Home and End go to
 * either end, and Space or Enter opens one. The "+" keeps its own Tab stop.
 *
 * It stays on one line: the views that don't fit collapse into a "+N more" after the last that
 * does, before "+", opening a menu of them: the built-in views, then the user's own after a rule,
 * which keep their actions behind a "…". While it holds only the user's own views, the rule that
 * sets them apart stays in the row, before "+N more"; it's drawn while measuring too, to keep its
 * room. While the open view is in that menu, "+N more" is lit, names it, and holds the Tab stop.
 * It grows into its row, so it can share it with {@link useSplitRoom}, given `onMeasure`.
 */
export const ViewPicker = ({
  className,
  label,
  selectedView,
  views,
  onSelectView,
  onAddView,
  onMeasure,
}: IViewPickerProps) => {
  const { t } = useTranslation();
  const rowRef = useRef<HTMLDivElement>(null);
  const [focusedView, setFocusedView] = useState<string>();
  const lastHiddenRef = useRef<IViewPickerView[]>([]);
  const { isMeasuring, visibleCount } = useOverflowItems({
    rowRef,
    itemCount: views.length,
    signature: views.map((view) => `${view.id}:${view.label}`).join("|"),
    onMeasure,
  });
  const shown = views.slice(0, visibleCount);
  const hidden = isMeasuring ? lastHiddenRef.current : views.slice(visibleCount);

  const hiddenOpen = hidden.find((view) => view.id === selectedView);

  useLayoutEffect(() => {
    if (!isMeasuring) {
      lastHiddenRef.current = hidden;
    }
  });

  const hasMore = isMeasuring || !!hidden.length;
  const firstOwn = views.findIndex((view) => !!view.actions);
  const holdsOnlyOwn =
    firstOwn > 0 &&
    hidden.some((view) => view.id === views[firstOwn].id) &&
    !hidden.some((view) => !view.actions);
  const tabStop =
    hasMore && focusedView === MORE_STOP
      ? MORE_STOP
      : ([focusedView, selectedView].find((id) => views.some((view) => view.id === id)) ??
        views[0]?.id);

  const onBlur = (event: FocusEvent<HTMLDivElement>) => {
    if (
      !(event.relatedTarget instanceof Node) ||
      !event.currentTarget.contains(event.relatedTarget)
    ) {
      setFocusedView(undefined);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (hasModifierKey(event)) {
      return;
    }

    const pills = ownPills(event.currentTarget);
    const current = pills.findIndex(
      (pill) => event.target instanceof Node && pill.contains(event.target),
    );

    if (current < 0) {
      return;
    }

    const next: Partial<Record<string, number>> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      Home: 0,
      End: pills.length - 1,
    };
    const index = next[event.key];

    if (index === undefined) {
      return;
    }

    event.preventDefault();
    viewButton(pills[(index + pills.length) % pills.length]).focus();
  };

  return (
    <div
      aria-label={label}
      className={joinClasses(["nxm-view-picker", className])}
      ref={rowRef}
      role="group"
      {...{ [SPLIT_ROOM_ATTRIBUTE]: true }}
      onBlur={onBlur}
      onKeyDown={onKeyDown}
    >
      {shown.map((view, index) => (
        <div
          className="nxm-view-picker-item"
          key={view.id}
          {...{ [OVERFLOW_ITEM_ATTRIBUTE]: true }}
        >
          {!!view.actions && index > 0 && !views[index - 1].actions && (
            <span aria-hidden className="nxm-view-picker-divider" />
          )}

          <ViewButton
            isPressed={view.id === selectedView}
            menu={
              view.actions && {
                actions: view.actions,
                label: t("{{name}} view actions", { name: view.label }),
              }
            }
            tabIndex={view.id === tabStop ? 0 : -1}
            onClick={() => onSelectView(view.id)}
            onFocus={() => setFocusedView(view.id)}
          >
            {view.label}
          </ViewButton>
        </div>
      ))}

      {hasMore && (
        <ViewOverflowButton
          activeLabel={
            hiddenOpen &&
            t("+{{count}} more, including {{name}}", {
              count: hidden.length,
              name: hiddenOpen.label,
            })
          }
          hasDivider={firstOwn > 0 && (isMeasuring || holdsOnlyOwn)}
          isActive={!!hiddenOpen}
          label={t("+{{count}} more", { count: isMeasuring ? views.length : hidden.length })}
          menuLabel={t("More views")}
          groups={[
            hidden.filter((view) => !view.actions),
            hidden.filter((view) => !!view.actions),
          ].map((group) =>
            group.map((view) => ({
              id: view.id,
              label: view.label,
              isCurrent: view.id === selectedView,
              onClick: () => onSelectView(view.id),
              menu: view.actions && {
                label: t("{{name}} view actions", { name: view.label }),
                actions: view.actions,
              },
            })),
          )}
          tabIndex={tabStop === MORE_STOP || hidden.some((view) => view.id === tabStop) ? 0 : -1}
          onFocus={() => setFocusedView(MORE_STOP)}
        />
      )}

      {!!onAddView && (
        <div className="flex shrink-0">
          <Tooltip content={t("Add view")}>
            <Button
              appearance="weak"
              aria-label={t("Add view")}
              brand="neutral"
              data-testid="view-picker-add"
              leftIcon="add"
              onClick={onAddView}
            />
          </Tooltip>
        </div>
      )}
    </div>
  );
};
