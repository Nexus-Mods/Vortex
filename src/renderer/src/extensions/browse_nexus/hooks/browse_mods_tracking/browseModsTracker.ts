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
  time_range: ModTimeRange;
  adult: ModAdultContent;
};

/** The search a results event is about: its view, sort and filters, and whether names were searched. */
export type ISearchEventProps = {
  view: TrackedView;
  sort_field: ModSortField;
  sort_direction: ModSortDirection;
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
  mod_uid: string;
  action: "install" | "download" | "update" | "view_files";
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
    trackViewSelected: (props: { view: TrackedView; previous_view: TrackedView }) =>
      track("browse_mods_view_selected", props),

    // A view of the user's own, made from what's showing, renamed or deleted; `view` is what it
    // was made from, never its name.
    trackViewCreated: (props: { view: TrackedView; source: "picker" | "edited_strip" }) =>
      track("browse_mods_view_created", props),

    trackViewRenamed: () => track("browse_mods_view_renamed"),

    trackViewDeleted: () => track("browse_mods_view_deleted"),

    // The edited strip's Reset to default, putting a preset's sort and filters back.
    trackViewReset: (props: { view: TrackedView }) => track("browse_mods_view_reset", props),

    // The edited strip's Update view, saving a view of the user's own's changes to it.
    trackViewUpdated: (props: { view: TrackedView }) => track("browse_mods_view_updated", props),

    // The edited strip's Clear changes, putting a view of the user's own back as it was saved.
    trackViewChangesCleared: (props: { view: TrackedView }) =>
      track("browse_mods_view_changes_cleared", props),

    // The sort as it is after the change; `is_reset` when View options' reset put it back.
    trackSortChanged: (props: {
      view: TrackedView;
      sort_field: ModSortField;
      sort_direction: ModSortDirection;
      is_reset: boolean;
    }) => track("browse_mods_sort_changed", props),

    trackTimeRangeChanged: (props: {
      view: TrackedView;
      time_range: ModTimeRange;
      previous_time_range: ModTimeRange;
      source: FilterSource;
    }) => track("browse_mods_time_range_changed", props),

    trackAdultFilterChanged: (props: {
      view: TrackedView;
      adult: ModAdultContent;
      previous_adult: ModAdultContent;
      source: FilterSource;
    }) => track("browse_mods_adult_filter_changed", props),

    // `filter_count` is how many differed from the view's own, which the reset puts back.
    trackFiltersReset: (props: { view: TrackedView; filter_count: number }) =>
      track("browse_mods_filters_reset", props),

    // `position` counts from 1 across the pages loaded, so the 3rd mod of the second page of 20
    // is 23. Sent as the mod's shown: at once for a click, and once the keys settle for the
    // keyboard, so moving through the list with the keys counts only the mod it stops on.
    trackModSelected: (props: {
      mod_uid: string;
      view: TrackedView;
      position: number;
      input: SelectionInput;
    }) => track("browse_mods_mod_selected", props),

    // 1-click download, by a Premium user or a free one once the upsell sees them unlock Premium;
    // `action` says whether it installs too, as the user's settings say. The download and install themselves are mods_download_* and
    // mods_installation_*.
    trackOneClickClicked: (props: {
      mod_uid: string;
      file_uid: string;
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
    trackInstallClicked: (props: { mod_uid: string }) =>
      track("browse_mods_install_clicked", props),

    trackUpdateClicked: (props: { mod_uid: string }) => track("browse_mods_update_clicked", props),

    trackViewInstalledClicked: (props: { mod_uid: string }) =>
      track("browse_mods_view_installed_clicked", props),

    // The main file picker opened on a mod's Main files; `file_count` is how many, and `source`
    // the control that opened it.
    trackFilePickerOpened: (props: {
      mod_uid: string;
      file_count: number;
      source: FilePickerSource;
    }) => track("browse_mods_file_picker_opened", props),

    // The split button's Uninstall or Delete picked, as `menu_option`; `file_count` is how many
    // of the mod's files the modal lists, 0 when there were none to remove and it said so instead.
    trackRemoveClicked: (props: {
      mod_uid: string;
      file_count: number;
      menu_option: RemoveMenuOption;
    }) => track("browse_mods_remove_clicked", props),

    // The removal modal's main action: how many of the chosen files went for good, and how many
    // were uninstalled keeping a download to reinstall from, as its button said, and whether the
    // user asked for downloads to be deleted too, whichever `menu_option` opened it.
    trackRemoveConfirmed: (props: {
      mod_uid: string;
      menu_option: RemoveMenuOption;
      deleted_count: number;
      uninstalled_count: number;
      deletes_downloads: boolean;
    }) => track("browse_mods_remove_confirmed", props),

    // The removal modal closed without removing anything; `file_count` and `menu_option` as on
    // its opening.
    trackRemoveCancelled: (props: {
      mod_uid: string;
      file_count: number;
      menu_option: RemoveMenuOption;
    }) => track("browse_mods_remove_cancelled", props),

    trackModPageOpened: (props: { mod_uid: string }) => track("browse_mods_mod_page_opened", props),

    // Another of the details' tabs picked, by click or the keys; not sent for the one already open.
    trackDetailsTabSelected: (props: {
      mod_uid: string;
      tab: ModDetailsTab;
      previous_tab: ModDetailsTab;
    }) => track("browse_mods_details_tab_selected", props),

    // The Comments tab's View comments, opening the mod's comments on the website.
    trackCommentsOpened: (props: { mod_uid: string }) =>
      track("browse_mods_comments_opened", props),

    // From the details' … menu: the mod's page link copied, and its page opened to report it.
    trackModLinkCopied: (props: { mod_uid: string }) => track("browse_mods_mod_link_copied", props),

    trackModReportOpened: (props: { mod_uid: string }) =>
      track("browse_mods_mod_report_opened", props),

    // `image_index` counts from 1, as `position` does; the keys on the strip pick too, counted as
    // `keyboard`.
    trackGalleryImageSelected: (props: {
      mod_uid: string;
      image_index: number;
      image_count: number;
      input: SelectionInput;
    }) => track("browse_mods_gallery_image_selected", props),

    // Placeholders for images from outside Nexus Mods in a mod's description: sent once per mod,
    // with how many images they stand for and how many placeholders that took.
    trackExternalImagesShown: (props: {
      mod_uid: string;
      image_count: number;
      placeholder_count: number;
    }) => track("browse_mods_external_images_shown", props),

    // From a placeholder, or its Why? dialog; `image_count` is the placeholder's.
    trackExternalImagesWebsiteOpened: (props: {
      mod_uid: string;
      image_count: number;
      source: "placeholder" | "dialog";
    }) => track("browse_mods_external_images_website_opened", props),

    trackExternalImagesWhyOpened: (props: { mod_uid: string }) =>
      track("browse_mods_external_images_why_opened", props),

    trackExternalImageLinkOpened: (props: { mod_uid: string; link_domain: string }) =>
      track("browse_mods_external_image_link_opened", props),

    trackGalleryPaged: (props: { mod_uid: string; direction: GalleryDirection }) =>
      track("browse_mods_gallery_paged", props),

    // A search of the mods' names, on Enter; `query_length` is how long it is, never what it says.
    trackSearchSubmitted: (props: { view: TrackedView; query_length: number }) =>
      track("browse_mods_search_submitted", props),

    // The box emptied, by its clear button, Escape or deleting the text, the search chip's ×, or an
    // empty state's Clear search.
    trackSearchCleared: (props: { view: TrackedView; source: SearchClearSource }) =>
      track("browse_mods_search_cleared", props),

    // Once per search that comes back empty.
    trackNoResults: (props: ISearchEventProps) => track("browse_mods_no_results", props),

    // `filter_count` is how many filters Remove filters cleared; each also sends its own change.
    trackEmptyStateFiltersRemoved: (props: {
      view: TrackedView;
      state: EmptyStateKind;
      filter_count: number;
    }) => track("browse_mods_empty_state_filters_removed", props),

    trackEmptyStateWebsiteSearchOpened: (props: { view: TrackedView; state: EmptyStateKind }) =>
      track("browse_mods_empty_state_website_search_opened", props),

    trackEmptyStateLearnMoreOpened: (props: { view: TrackedView; state: EmptyStateKind }) =>
      track("browse_mods_empty_state_learn_more_opened", props),

    // Load more, while the list's paused; `pages_loaded` is how many pages it had paused after.
    trackLoadMoreClicked: (props: ISearchEventProps & { pages_loaded: number }) =>
      track("browse_mods_load_more_clicked", props),

    // `pages_loaded` is how many pages were loaded when Try again was clicked, 0 when none were.
    trackRetryClicked: (props: ISearchEventProps & { pages_loaded: number }) =>
      track("browse_mods_retry_clicked", props),

    // A thumb given, once per modal, with what was being browsed; `reasons` only when sent, empty
    // if nothing was ticked.
    trackFeedbackGiven: (
      props: ISearchEventProps & {
        pages_loaded: number;
        sentiment: FeedbackSentiment;
        source: FeedbackSource;
        reasons?: string[];
      },
    ) => track("browse_mods_feedback_given", props),
  };
};

export type BrowseModsTracker = ReturnType<typeof createBrowseModsTracker>;
