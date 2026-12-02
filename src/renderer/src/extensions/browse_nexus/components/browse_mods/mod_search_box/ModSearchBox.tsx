import React, { forwardRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ToolbarSearch } from "@/ui/components/toolbar/toolbar_search/ToolbarSearch";

import { useBrowseModsTracker } from "../../../hooks/browse_mods_tracking/BrowseModsTracking.context";
import {
  type IModSearch,
  MAX_QUERY_LENGTH,
  MIN_QUERY_CHARACTERS,
  searchQueryFor,
} from "../../../hooks/use_mod_search/useModSearch.hook";

interface IModSearchBoxProps {
  /** The mod search whose names it searches, and the view it's in. */
  search: Pick<IModSearch, "searchText" | "setSearchText" | "viewId" | "trackedView">;
  /** Whether the box is open; the toolbar shows the search as a chip while it's closed. */
  isOpen: boolean;
  /** Opens or closes the box. */
  onOpenChange: (isOpen: boolean) => void;
}

/**
 * Browse's search box: Enter or leaving it searches and closes it into a chip; text too short keeps
 * it open with a hint on Enter, and is dropped on leaving. Counts each search and clear.
 */
export const ModSearchBox = forwardRef<HTMLButtonElement, IModSearchBoxProps>(
  ({ search, isOpen, onOpenChange }, ref) => {
    const { t } = useTranslation();
    const tracker = useBrowseModsTracker();
    const view = search.trackedView;
    const [draft, setDraft] = useState(search.searchText);
    const [isTooShort, setIsTooShort] = useState(false);
    const [draftFor, setDraftFor] = useState({ text: search.searchText, viewId: search.viewId });

    if (draftFor.text !== search.searchText || draftFor.viewId !== search.viewId) {
      setDraftFor({ text: search.searchText, viewId: search.viewId });
      setDraft(search.searchText);
      setIsTooShort(false);
    }

    /** Searches for the draft, clearing on blank; says whether it could, false when too short. */
    const submit = () => {
      const query = searchQueryFor(draft);

      if (!draft.trim()) {
        if (search.searchText) {
          search.setSearchText("");
          tracker.trackSearchCleared({ view, source: "box" });
        }

        return true;
      }

      if (!query) {
        return false;
      }

      if (query !== searchQueryFor(search.searchText)) {
        search.setSearchText(draft);
        tracker.trackSearchSubmitted({ view, query_length: query.length });
      }

      return true;
    };

    return (
      <ToolbarSearch
        errorMessage={
          isTooShort
            ? t("Enter at least {{count}} characters to search.", { count: MIN_QUERY_CHARACTERS })
            : undefined
        }
        isOpen={isOpen}
        label={t("Search mods...")}
        ref={ref}
        maxLength={MAX_QUERY_LENGTH}
        testId="mod-search"
        value={draft}
        onBlur={() => {
          setIsTooShort(false);

          if (!submit()) {
            setDraft(search.searchText);
          }

          onOpenChange(false);
        }}
        onChange={(text) => {
          setDraft(text);
          setIsTooShort(false);

          if (!text && search.searchText) {
            search.setSearchText("");
            tracker.trackSearchCleared({ view, source: "box" });
          }
        }}
        onOpenChange={onOpenChange}
        onSubmit={() => {
          if (submit()) {
            onOpenChange(false);
            return;
          }

          setIsTooShort(true);
        }}
      />
    );
  },
);

ModSearchBox.displayName = "ModSearchBox";
