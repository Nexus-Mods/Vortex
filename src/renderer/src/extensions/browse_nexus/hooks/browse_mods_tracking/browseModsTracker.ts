import type { MixpanelEvent } from "@/extensions/analytics/mixpanel/MixpanelEvents";
import type { EmptyStateKind } from "@/extensions/browse_nexus/util/empty_state_kind/emptyStateKind";
import type { ModDetailsTab } from "@/extensions/browse_nexus/util/mod_details_tab/modDetailsTab";
import type {
  TrackedView,
  ModAdultContent,
  ModSortDirection,
  ModSortField,
  ModTimeRange,
} from "@/extensions/browse_nexus/util/mod_views/modViews";
import type { IExtensionApi } from "@/types/IExtensionContext";
import type { FeedbackSentiment } from "@/ui/components/feedback_modal/FeedbackModal";

/**
 * Where a filter was changed from: its submenu or its reset there, the chip the bar shows while
 * it's on, or that chip's remove, or an empty state's Remove filters.
 */
export type FilterSource =
  | "filter_menu"
  | "filter_reset"
  | "applied_filter"
  | "applied_filter_clear"
  | "empty_state";

/** How a mod or picture was picked: clicked, or moved to with the keys. */
export type SelectionInput = "pointer" | "keyboard";

/** Which way the gallery's strip was paged. */
export type GalleryDirection = "back" | "forward";

/** The filters as the events name them; each filter gives its own. */
export type IFilterEventProps = {
  /** How far back the mods go, in days or all time. */
  time_range: ModTimeRange;
  /** Whether adult mods are shown alongside the rest, left out, or shown alone. */
  adult: ModAdultContent;
  /** The names of the game's categories ticked; empty for none. */
  categories: string[];
};

/** The search a results event is about: its view, sort and filters, and whether names were searched. */
export type ISearchEventProps = {
  /** The open view: its preset, or `custom` for the user's own. */
  view: TrackedView;
  /** What the mods are sorted by. */
  sort_field: ModSortField;
  /** Which way round they're sorted. */
  sort_direction: ModSortDirection;
  /** Whether the mods' names were searched. */
  has_search: boolean;
} & IFilterEventProps;

/**
 * What opened the main file picker: 1-click install on a mod with no primary file, the split
 * button's main part with several files downloaded or installed, or its View all main files.
 */
export type FilePickerSource = "one_click" | "split_button" | "split_menu";

/** Which of the split button's options opened the removal modal: Uninstall or Delete. */
export type RemoveMenuOption = "uninstall" | "delete";

/** Where a search was cleared from: the search box, or an empty state's Clear search. */
export type SearchClearSource = "box" | "chip" | "empty_state";

/** Where Browse's feedback was opened from: the toolbar's button, or under Load more. */
export type FeedbackSource = "toolbar" | "load_more";

/**
 * The mod a Premium upsell is for, and what the click would have done: install, download or
 * update with 1-click, or open the picker from View all main files.
 */
type OneClickUpsellProps = {
  /** The mod's composite UID. */
  mod_uid: string;
  /** What the click would have done. */
  action: "install" | "download" | "update" | "view_files";
};

/** An event about one mod. */
type ModEventProps = {
  /** The mod's composite UID. */
  mod_uid: string;
};

/** Builds a Browse mods event, leaving out `undefined` properties rather than sending null. */
const browseModsEvent = (
  eventName: string,
  properties: Record<string, unknown> = {},
): MixpanelEvent => ({
  eventName,
  properties: Object.fromEntries(
    Object.entries(properties).filter(([, value]) => value !== undefined),
  ),
});

/**
 * Browse mods' analytics, one typed method per event. Game, profile and user ride along as
 * super properties, and consent is the analytics extension's, so neither is handled here. Mods
 * are sent as `mod_uid`, which Mixpanel's lookup table names. Pure, so it can be built outside
 * React; the page memoises one per api.
 */
export const createBrowseModsTracker = (api: IExtensionApi) => {
  const track = (eventName: string, properties?: Record<string, unknown>) => {
    api.events.emit("analytics-track-mixpanel-event", browseModsEvent(eventName, properties));
  };

  return {
    // The Mods tab coming into view: opening Browse on it, or switching to it.
    trackViewed: () => track("browse_mods_viewed"),

    // Sent again when the open preset is picked with its filters changed, which puts them back.
    trackViewSelected: (props: {
      /** The view picked. */
      view: TrackedView;
      /** The view open before it. */
      previous_view: TrackedView;
    }) => track("browse_mods_view_selected", props),

    // A view of the user's own, made from what's showing, renamed or deleted; `view` is what it
    // was made from, never its name.
    trackViewCreated: (props: {
      /** The view it was made from. */
      view: TrackedView;
      /** Whether the view picker's + or the edited strip's Save as new view made it. */
      source: "picker" | "edited_strip";
    }) => track("browse_mods_view_created", props),

    trackViewRenamed: () => track("browse_mods_view_renamed"),

    trackViewDeleted: () => track("browse_mods_view_deleted"),

    // The edited strip's Reset to default, putting a preset's sort and filters back.
    trackViewReset: (props: {
      /** The preset reset. */
      view: TrackedView;
    }) => track("browse_mods_view_reset", props),

    // The edited strip's Update view, saving a view of the user's own's changes to it.
    trackViewUpdated: (props: {
      /** The view updated, always `custom`. */
      view: TrackedView;
    }) => track("browse_mods_view_updated", props),

    // The edited strip's Clear changes, putting a view of the user's own back as it was saved.
    trackViewChangesCleared: (props: {
      /** The view cleared, always `custom`. */
      view: TrackedView;
    }) => track("browse_mods_view_changes_cleared", props),

    // The sort as it is after the change; `is_reset` when View options' reset put it back.
    trackSortChanged: (props: {
      /** The open view. */
      view: TrackedView;
      /** What the mods are sorted by now. */
      sort_field: ModSortField;
      /** Which way round they're sorted now. */
      sort_direction: ModSortDirection;
      /** Whether View options' reset put it back. */
      is_reset: boolean;
    }) => track("browse_mods_sort_changed", props),

    trackTimeRangeChanged: (props: {
      /** The open view. */
      view: TrackedView;
      /** The time range after the change. */
      time_range: ModTimeRange;
      /** The time range before it. */
      previous_time_range: ModTimeRange;
      /** Where it was changed from. */
      source: FilterSource;
    }) => track("browse_mods_time_range_changed", props),

    trackAdultFilterChanged: (props: {
      /** The open view. */
      view: TrackedView;
      /** The adult content choice after the change. */
      adult: ModAdultContent;
      /** The choice before it. */
      previous_adult: ModAdultContent;
      /** Where it was changed from. */
      source: FilterSource;
    }) => track("browse_mods_adult_filter_changed", props),

    // The names ticked after the change and before it, each covering the categories under it.
    trackCategoryFilterChanged: (props: {
      /** The open view. */
      view: TrackedView;
      /** The category names ticked after the change. */
      categories: string[];
      /** The names ticked before it. */
      previous_categories: string[];
      /** Where it was changed from. */
      source: FilterSource;
    }) => track("browse_mods_category_filter_changed", props),

    trackFiltersReset: (props: {
      /** The open view. */
      view: TrackedView;
      /** How many filters differed from the view's own, which the reset put back. */
      filter_count: number;
    }) => track("browse_mods_filters_reset", props),

    // Sent as the mod's shown: at once for a click, and once the keys settle for the keyboard, so
    // moving through the list with the keys counts only the mod it stops on.
    trackModSelected: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** The open view. */
      view: TrackedView;
      /** Where it is in the list, from 1 across the pages loaded: the 3rd of page 2 of 20 is 23. */
      position: number;
      /** Whether it was clicked or moved to with the keys. */
      input: SelectionInput;
    }) => track("browse_mods_mod_selected", props),

    // 1-click download, by a Premium user or a free one once the upsell sees them unlock Premium.
    // The download and install themselves are mods_download_* and mods_installation_*.
    trackOneClickClicked: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** The file's composite UID. */
      file_uid: string;
      /** Whether it installs too, as the user's settings say. */
      action: "install" | "download";
    }) => track("browse_mods_one_click_clicked", props),

    // The upsell raised for a free user who clicked 1-click, and what they did with it; `action` as
    // on browse_mods_one_click_clicked, `update` for a mod they have an update for, or
    // `view_files` for the split button's View all main files.
    trackPremiumModalShown: (props: OneClickUpsellProps) =>
      track("browse_mods_premium_modal_shown", props),

    trackPremiumModalDismissed: (props: OneClickUpsellProps) =>
      track("browse_mods_premium_modal_dismissed", props),

    trackPremiumModalUnlockClicked: (props: OneClickUpsellProps) =>
      track("browse_mods_premium_modal_unlock_clicked", props),

    // Opened the mod's Files tab to download it from the website instead.
    trackPremiumModalFallbackClicked: (props: OneClickUpsellProps) =>
      track("browse_mods_premium_modal_fallback_clicked", props),

    // The details' button for a mod the user already has: installing its download, updating it as
    // the Mods page's update check says, or showing it on the Mods page.
    trackInstallClicked: (props: ModEventProps) => track("browse_mods_install_clicked", props),

    trackUpdateClicked: (props: ModEventProps) => track("browse_mods_update_clicked", props),

    trackViewInstalledClicked: (props: ModEventProps) =>
      track("browse_mods_view_installed_clicked", props),

    // The main file picker opened on a mod's Main files.
    trackFilePickerOpened: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** How many Main files it has. */
      file_count: number;
      /** The control that opened it. */
      source: FilePickerSource;
    }) => track("browse_mods_file_picker_opened", props),

    // The split button's Uninstall or Delete picked.
    trackRemoveClicked: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** How many of its files the modal lists; 0 when there were none to remove and it said so. */
      file_count: number;
      /** Which option opened the modal. */
      menu_option: RemoveMenuOption;
    }) => track("browse_mods_remove_clicked", props),

    // The removal modal's main action, whichever `menu_option` opened it.
    trackRemoveConfirmed: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** Which option opened the modal. */
      menu_option: RemoveMenuOption;
      /** How many of the chosen files went for good. */
      deleted_count: number;
      /** How many were uninstalled, keeping a download to reinstall from, as its button said. */
      uninstalled_count: number;
      /** Whether the user asked for the downloads to be deleted too. */
      deletes_downloads: boolean;
    }) => track("browse_mods_remove_confirmed", props),

    // The removal modal closed without removing anything.
    trackRemoveCancelled: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** How many files the modal listed, as on its opening. */
      file_count: number;
      /** Which option opened the modal. */
      menu_option: RemoveMenuOption;
    }) => track("browse_mods_remove_cancelled", props),

    trackModPageOpened: (props: ModEventProps) => track("browse_mods_mod_page_opened", props),

    // Another of the details' tabs picked, by click or the keys; not sent for the one already open.
    trackDetailsTabSelected: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** The tab picked. */
      tab: ModDetailsTab;
      /** The tab open before it. */
      previous_tab: ModDetailsTab;
    }) => track("browse_mods_details_tab_selected", props),

    // The Comments tab's View comments, opening the mod's comments on the website.
    trackCommentsOpened: (props: ModEventProps) => track("browse_mods_comments_opened", props),

    // From the details' … menu: the mod's page link copied, and its page opened to report it.
    trackModLinkCopied: (props: ModEventProps) => track("browse_mods_mod_link_copied", props),

    trackModReportOpened: (props: ModEventProps) => track("browse_mods_mod_report_opened", props),

    trackGalleryImageSelected: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** Which image, counting from 1. */
      image_index: number;
      /** How many images the gallery has. */
      image_count: number;
      /** Whether it was clicked or picked with the keys on the strip. */
      input: SelectionInput;
    }) => track("browse_mods_gallery_image_selected", props),

    // Placeholders for images from outside Nexus Mods in a mod's description, sent once per mod.
    trackExternalImagesShown: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** How many images the placeholders stand for. */
      image_count: number;
      /** How many placeholders that took. */
      placeholder_count: number;
    }) => track("browse_mods_external_images_shown", props),

    trackExternalImagesWebsiteOpened: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** How many images the placeholder stands for. */
      image_count: number;
      /** Whether it was opened from a placeholder or its Why? dialog. */
      source: "placeholder" | "dialog";
    }) => track("browse_mods_external_images_website_opened", props),

    trackExternalImagesWhyOpened: (props: ModEventProps) =>
      track("browse_mods_external_images_why_opened", props),

    trackExternalImageLinkOpened: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** The domain the image's link goes to. */
      link_domain: string;
    }) => track("browse_mods_external_image_link_opened", props),

    trackGalleryPaged: (props: {
      /** The mod's composite UID. */
      mod_uid: string;
      /** Which way the strip was paged. */
      direction: GalleryDirection;
    }) => track("browse_mods_gallery_paged", props),

    // A search of the mods' names, on Enter.
    trackSearchSubmitted: (props: {
      /** The open view. */
      view: TrackedView;
      /** How long the search is, never what it says. */
      query_length: number;
    }) => track("browse_mods_search_submitted", props),

    // The box emptied, by its clear button, Escape or deleting the text, the search chip's ×, or an
    // empty state's Clear search.
    trackSearchCleared: (props: {
      /** The open view. */
      view: TrackedView;
      /** Where it was cleared from. */
      source: SearchClearSource;
    }) => track("browse_mods_search_cleared", props),

    // Once per search that comes back empty.
    trackNoResults: (props: ISearchEventProps) => track("browse_mods_no_results", props),

    // Each filter Remove filters cleared also sends its own change.
    trackEmptyStateFiltersRemoved: (props: {
      /** The open view. */
      view: TrackedView;
      /** Which empty state it was. */
      state: EmptyStateKind;
      /** How many filters Remove filters cleared. */
      filter_count: number;
    }) => track("browse_mods_empty_state_filters_removed", props),

    trackEmptyStateWebsiteSearchOpened: (props: {
      /** The open view. */
      view: TrackedView;
      /** Which empty state it was. */
      state: EmptyStateKind;
    }) => track("browse_mods_empty_state_website_search_opened", props),

    trackEmptyStateLearnMoreOpened: (props: {
      /** The open view. */
      view: TrackedView;
      /** Which empty state it was. */
      state: EmptyStateKind;
    }) => track("browse_mods_empty_state_learn_more_opened", props),

    // Load more, while the list's paused.
    trackLoadMoreClicked: (
      props: ISearchEventProps & {
        /** How many pages it had paused after. */
        pages_loaded: number;
      },
    ) => track("browse_mods_load_more_clicked", props),

    trackRetryClicked: (
      props: ISearchEventProps & {
        /** How many pages were loaded when Try again was clicked; 0 when none were. */
        pages_loaded: number;
      },
    ) => track("browse_mods_retry_clicked", props),

    // A thumb given, once per modal, with what was being browsed.
    trackFeedbackGiven: (
      props: ISearchEventProps & {
        /** How many pages had loaded. */
        pages_loaded: number;
        /** Which thumb was given. */
        sentiment: FeedbackSentiment;
        /** Where the feedback was opened from. */
        source: FeedbackSource;
        /** The reasons ticked, only once sent; empty if none were. */
        reasons?: string[];
      },
    ) => track("browse_mods_feedback_given", props),
  };
};

export type BrowseModsTracker = ReturnType<typeof createBrowseModsTracker>;
