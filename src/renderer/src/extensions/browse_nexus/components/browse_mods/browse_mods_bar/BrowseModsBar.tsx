import numeral from "numeral";
import React, { type ReactNode, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { useDisplayOptionsAction } from "@/ui/components/display_options/useDisplayOptionsAction.hook";
import {
  FilterChips,
  type IFilterChipsItem,
} from "@/ui/components/filters/filter_chips/FilterChips";
import { SearchChip } from "@/ui/components/filters/search_chip/SearchChip";
import { Toolbar } from "@/ui/components/toolbar/Toolbar";
import { type IToolbarAction, ToolbarGroup } from "@/ui/components/toolbar/ToolbarGroup";
import { useToolbarAnalytics } from "@/ui/components/toolbar/useToolbarAnalytics.hook";
import { Typography } from "@/ui/components/typography/Typography";
import type { IOverflowMetrics } from "@/ui/utils/fit_visible/fitVisible";
import { useSplitRoom } from "@/ui/utils/split_room/useSplitRoom.hook";
import { PageContent } from "@/views/components/Page/PageContent";

import { useBrowseModsTracker } from "../../../hooks/browse_mods_tracking/BrowseModsTracking.context";
import type { IBrowseModsPanelRefs } from "../../../hooks/use_browse_mods_views/useBrowseModsViews.hook";
import { useChangeModFilters } from "../../../hooks/use_change_mod_filters/useChangeModFilters.hook";
import type { IModSearch } from "../../../hooks/use_mod_search/useModSearch.hook";
import type { IModChoiceFilter, IModFilter } from "../../../util/mod_filters/modFilter.types";
import { MOD_FILTERS } from "../../../util/mod_filters/modFilterList";
import { type IModFilters, NO_FILTERS } from "../../../util/mod_views/modViews";
import { ModFilterChip } from "../mod_filters/ModFilterChip";
import { ModFilterPanel } from "../mod_filters/ModFilterPanel";
import { ModFilters } from "../mod_filters/ModFilters";
import { ModSearchBox } from "../mod_search_box/ModSearchBox";
import { ModSortOptions } from "../mod_sort_options/ModSortOptions";

interface IBrowseModsBarProps {
  /** The active game's mod search, its presets, sorts and total. */
  search: IModSearch;
  /** Draws the views to pick from, as `useBrowseModsViews` has them, passing on what they measure. */
  renderViewPicker: (onMeasure: (metrics: IOverflowMetrics) => void) => ReactNode;
  /** The Filter menu and View options, for a view's menu to open. */
  panelRefs: IBrowseModsPanelRefs;
  /** Whether feedback has been given, which hides its button, and how to open it. */
  feedback: { hasGiven: boolean; onOpen: () => void };
}

/**
 * The bar over Browse's mods: its views, results count, the search and filter chips sharing the row
 * with the views, and the toolbar with the search box. Counts each change and toolbar click.
 */
export const BrowseModsBar = ({
  search,
  renderViewPicker,
  panelRefs,
  feedback,
}: IBrowseModsBarProps) => {
  const { t } = useTranslation();
  const tracker = useBrowseModsTracker();
  const toolbarTracking = useToolbarAnalytics("browse_mods");
  const view = search.trackedView;
  const changeFilters = useChangeModFilters(search);
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const split = useSplitRoom();
  const searchButtonRef = useRef<HTMLButtonElement>(null);

  /**
   * Puts one filter back as the open view has it, as it comes or as saved, counting it as a change
   * from its reset.
   */
  const resetFilter = (key: keyof IModFilters) =>
    changeFilters({ [key]: search.baseFilters[key] }, "filter_reset");

  const feedbackAction: IToolbarAction = {
    id: "feedback",
    label: t("Give feedback"),
    icon: "reviews",
    testId: "browse-mods-feedback",
    onClick: feedback.onOpen,
  };

  const filter: IToolbarAction = {
    id: "filter",
    panelHandle: panelRefs.filters,
    label: t("Filter"),
    icon: "filter_list",
    panelRole: "menu",
    panelSize: "md",
    panel: ({ dismiss }) => (
      <ModFilters
        canSeeAdult={search.canSeeAdult}
        changedFilters={search.changedFilters}
        filters={search.filters}
        categories={search.categories}
        isLoggedIn={search.isLoggedIn}
        isOwnView={view === "custom"}
        onChange={(change) => changeFilters(change, "filter_menu")}
        onReset={() => {
          search.resetFilters();
          tracker.trackFiltersReset({ view, filter_count: search.changedFilterCount });
        }}
        onResetFilter={resetFilter}
        onSelect={dismiss}
      />
    ),
  };

  const displayOptions = useDisplayOptionsAction({
    label: t("View options"),
    canReset: search.canResetSort,
    resetLabel: view === "custom" ? t("Clear unsaved sort") : undefined,
    children: (
      <ModSortOptions
        sort={search.sort}
        onChange={(change) => {
          const sort = { ...search.sort, ...change };

          if (sort.field === search.sort.field && sort.direction === search.sort.direction) {
            return;
          }

          search.setSort(change);
          tracker.trackSortChanged({
            view,
            sort_field: sort.field,
            sort_direction: sort.direction,
            is_reset: false,
          });
        }}
      />
    ),
    onReset: () => {
      search.resetSort();
      tracker.trackSortChanged({
        view,
        sort_field: search.baseSort.field,
        sort_direction: search.baseSort.direction,
        is_reset: true,
      });
    },
  });

  /** What a filter has on, in brief, as its chip shows it. */
  const chipLabel = (modFilter: IModFilter) => {
    if (modFilter.kind === "categories") {
      return modFilter.chipLabel(t, search.filters.categories);
    }

    return (
      modFilter.choices(t).find(({ value }) => value === search.filters[modFilter.key])?.short ?? ""
    );
  };

  const lockedChips = MOD_FILTERS.filter(
    (modFilter): modFilter is IModChoiceFilter =>
      modFilter.kind === "choice" && !!modFilter.lockedReason?.(t, search),
  );
  const chips = MOD_FILTERS.filter(
    ({ key, lockedReason }) => search.activeFilters.includes(key) && !lockedReason?.(t, search),
  ).map(
    (modFilter): IFilterChipsItem => ({
      id: modFilter.key,
      name: modFilter.label(t),
      icon: modFilter.icon,
      label: chipLabel(modFilter),
      removeLabel: modFilter.removeLabel(t),
      panel: ({ close }) => (
        <ModFilterPanel
          canSeeAdult={search.canSeeAdult}
          categories={search.categories}
          filter={modFilter}
          filters={search.filters}
          isLoggedIn={search.isLoggedIn}
          onChange={(change) => changeFilters(change, "applied_filter")}
          onSelect={close}
        />
      ),
      onRemove: () =>
        changeFilters({ [modFilter.key]: NO_FILTERS[modFilter.key] }, "applied_filter_clear"),
    }),
  );

  const hasSearchChip = !isSearchOpen && !!search.searchText;

  return (
    <div className="border-b border-stroke-weak bg-surface-low pr-scrollbar">
      <PageContent isFullWidth className="px-6 py-3">
        <div className="flex items-center gap-x-4" ref={split.rowRef}>
          {renderViewPicker(split.onFirstMeasure)}

          <Typography
            appearance="subdued"
            brand="neutral-translucent"
            className="shrink-0 pl-4"
            typographyType="body-sm"
          >
            {t("{{total}} result", {
              count: search.totalCount,
              total: numeral(search.totalCount).format("0,0"),
            })}
          </Typography>

          {(hasSearchChip || !!lockedChips.length || !!chips.length) && (
            <FilterChips
              chips={chips}
              width={split.secondWidth}
              onMeasure={split.onSecondMeasure}
              leadingKey={[
                hasSearchChip ? search.searchText : "",
                ...lockedChips.map(
                  (lockedFilter) => `${lockedFilter.key}:${chipLabel(lockedFilter)}`,
                ),
              ].join("|")}
              moreLabel={(count) => t("+{{count}} more", { count })}
              moreMenuLabel={t("More filters")}
              moreRemoveLabel={(count) => t("Clear {{count}} filter", { count })}
              leading={
                <>
                  {hasSearchChip && (
                    <SearchChip
                      editLabel={t("Edit search: {{term}}", { term: search.searchText })}
                      removeLabel={t("Clear search")}
                      term={search.searchText}
                      testId="mod-search-chip"
                      onEdit={() => setIsSearchOpen(true)}
                      onRemove={() => {
                        search.setSearchText("");
                        tracker.trackSearchCleared({ view, source: "chip" });
                        searchButtonRef.current?.focus();
                      }}
                    />
                  )}

                  {lockedChips.map((lockedFilter) => (
                    <ModFilterChip
                      canSeeAdult={search.canSeeAdult}
                      filter={lockedFilter}
                      filters={search.filters}
                      isLoggedIn={search.isLoggedIn}
                      key={lockedFilter.key}
                      onChange={(change) => changeFilters(change, "applied_filter")}
                      onRemove={() =>
                        changeFilters(
                          { [lockedFilter.key]: NO_FILTERS[lockedFilter.key] },
                          "applied_filter_clear",
                        )
                      }
                    />
                  ))}
                </>
              }
              onRemoveMany={(keys) =>
                changeFilters(
                  Object.fromEntries(
                    keys.map((key) => [key, NO_FILTERS[key as keyof IModFilters]]),
                  ),
                  "applied_filter_clear",
                )
              }
            />
          )}

          <div className="flex shrink-0 items-center gap-x-2">
            <Toolbar tracking={toolbarTracking}>
              <ToolbarGroup
                actions={[
                  ...(feedback.hasGiven ? [] : [feedbackAction]),
                  filter,
                  { ...displayOptions, id: "view-options", panelHandle: panelRefs.viewOptions },
                ]}
              />
            </Toolbar>

            <ModSearchBox
              isOpen={isSearchOpen}
              ref={searchButtonRef}
              search={search}
              onOpenChange={setIsSearchOpen}
            />
          </div>
        </div>
      </PageContent>
    </div>
  );
};
