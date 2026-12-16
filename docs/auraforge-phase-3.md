# Phase 3 · AuraForge desktop interface

This plan describes the proposed screens, delivery order and acceptance checks for the redesign. It starts from the [Phase 2 development build](auraforge-status.md). All milestones below are planned.

## Outcome

From a saved game and profile, find a mod, see its installed version and source, understand any conflict, and review the effect of a change without leaving the library. Keep the active game, profile, pending changes and route back to History visible throughout.

The agreed direction is the dark AuraCore and AuraMind background treatment, rounded panels, consistent icons, a single accent, custom game art and a dense list with an adjacent detail card. Exact spacing, breakpoints, navigation order and the shortcut behavior below are proposals for desktop review. Start with one coherent design. Custom themes, tags, favorites, personal notes and an in-app Nexus browser are deferred.

## Proposed desktop layout

```text
Game library    Cyberpunk 2077  /  Profile v     Tools    Deploy changes (3)
                -----------------------------------------------------------
Mods            Search mods...             Category v   Install from file
Downloads       All   Enabled   Disabled   Uninstalled   Updates   Issues
Profiles        -----------------------------------------------------------
Collections     [ ]  Name        Version   State       | Artwork
Load order      [ ]  Example A   2.0       Enabled     | Example A
History         [ ]  Example B   1.4       Update      | Source and versions
Health          [ ]  Example C   3.2       Disabled    | Files and conflicts
Storage                                                | Available actions
Settings        3 visible   0 selected                 | View history
```

With no game selected, open the game library. With an unavailable game drive, keep the saved selection and explain how to reconnect it. Do not initialize a replacement folder. Show Load order only for supported games. Keep extension-provided pages and actions reachable even if they do not have a dedicated navigation item.

## 3.0 · Capture current behavior and prepare test data

- Inventory both existing layouts, built-in routes, extension pages, keyboard shortcuts, persisted page IDs and actions. Map each current destination to its new location before moving it. Record the rough edges in game and tool discovery separately.
- Review AuraCore and AuraMind side by side. Record the actual surfaces, typography, icon sizes, button placement, hover and focus states to reuse. Make a small reference sheet before selecting any new values.
- Prepare disposable fixtures for an empty library, all-disabled Cyberpunk, mixed Starfield plugins, missing artwork, multiple versions of one mod, collections, manual archives and unavailable storage. Use synthetic large lists of at least 700 and 1,000 entries. Keep private inventories out of source control.
- Establish a comparison baseline for navigation, search, scroll position, selection and time to open a detail card. Record screen size and Windows scaling for each comparison.

**Exit check** — Every existing core destination has a mapped route or an explicit deferral. No fixture points to a live game, Vortex staging or personal profile.

## 3.1 · Shell and navigation

1. Build the shared dark background, sidebar, content frame and persistent game/profile bar. Start with Games, Mods and History. Preserve application controls, keyboard access, notifications and in-progress tasks.
2. Use existing registrations and stable IDs. Follow the [page migration guide](design-system/page-migration.md). Every modern page forwards `active` and `pageId` to `Page`. Hidden pages must release hit testing, focus and layout space. Close temporary menus and tips on navigation.
3. Keep the selected destination highlighted. Separate global pages from game-specific pages. Keep developer tools such as Design System reachable in development without giving them a primary product role.
4. Save the last valid route per context. When a game change invalidates a destination, fall back to that game's Mods page or the library. Explain why an unavailable action is disabled.

**Exit check** — Replay History → Design System → Downloads → Games → Design System → History twice, then repeat with keyboard navigation. At each step verify one visible page, the correct sidebar highlight, clickable controls and no stale overlay. Confirm recovery prompts do not remain actionable behind another page.

## 3.2 · Games, artwork and profile context

- Show managed, detected and unavailable games separately. Prioritize Cyberpunk 2077 and Starfield for the first review. Include manual location selection and clear missing-drive and unsupported-game explanations.
- Give each game a cover and an optional banner. Use a user-selected image first, then cached or extension art, then a readable title placeholder. Copy chosen artwork into portable app storage and store a relative reference. Reset removes the override only. Follow the [existing artwork conventions](game-art-assets.md) for fallbacks.
- Let the profile picker show the game, profile name and enabled count. Preserve existing profile and collection associations. Switching contexts must clear stale selections and cancel outstanding detail loads. Show any pending deployment consequence before switching.
- Keep the selected executable and tool menu near the game name. Separate game launch from deployment. If a tool is unavailable, identify the missing path. Do not start a game inside the guarded test job.

**Exit check** — Switch between an all-disabled game and a mixed profile, restart and relocate the disposable profile. Check counts, images, profile identity and fallback artwork offline. No action targets the previously selected game.

## 3.3 · Unified mod library

Use the current mod table and download data as inputs. Join records by game and stable local identity, using source file IDs or verified hashes when available. Do not merge unrelated archives by title. Show variants and collection membership explicitly.

| Filter | Inclusion rule |
| --- | --- |
| All | Known mod entries for the game, including tracked archives without an installation. |
| Installed | Extracted installation exists, regardless of enabled state. Flag missing staged files separately. |
| Enabled / Disabled | Installed entries according to the active profile. An absent archive does not disable a staged mod. |
| Uninstalled | Known mod without a current installation. Distinguish an available local archive from a required download. |
| Updates | A confirmed newer candidate for the relevant mod or variant. A failed or pending check stays unknown. |
| Issues | Missing requirements, unresolved conflicts, missing staged files or other actionable problems. |

- Keep Installed visible alongside the quick filters, either as a chip or in the state selector on narrow windows. Show counts after search and game scope. Combine text, category and status filters predictably. Provide Clear filters and an empty-result explanation.
- Default columns are selection, mod name, installed version, state, category and actions. Additional columns include source, priority and update status. Distinguish current and available versions without a version dropdown.
- A row click opens the detail card. The checkbox changes selection without enabling the mod. Ctrl-click toggles one item, Shift-click selects a contiguous range in the displayed order, and Ctrl+A selects all filtered rows including offscreen rows. In a text field Ctrl+A still selects text. Reconcile selection after filtering and show the exact affected count before acting.
- Keep row identity stable through sorting and refresh. Use the existing table's large-list capabilities. Avoid reading files, computing hashes or fetching images for every row on each keystroke.

**Exit check** — Test duplicate names, manual files, missing archives, unknown update state, empty profiles and 1,000 rows. Verify exact selected IDs after range selection, sorting and filtering. A bulk action must never silently include hidden entries.

## 3.4 · Detail card and action previews

- Show artwork, name, source, author, description, installed and available versions, category, enabled state, staging and archive availability. Include expandable files, requirements, conflict winners and recent History entries. Make long names and paths readable and copyable.
- Keep the list visible on wide windows. On narrow windows use a dismissible drawer. Escape returns focus to the originating row. Ignore stale asynchronous results after a row or profile switch.
- Show a primary action appropriate to state. Use Install from file for local ZIP, 7z and RAR archives through existing supported installers. Mark the source as manual. For missing archives, show what needs downloading. Open Nexus pages externally.
- Show Revert update only for a compatible recovery record. Recheck eligibility on confirmation. Show current and target versions, affected profiles and the need to deploy afterward. Reuse existing recovery validation rather than deriving eligibility from a version string.
- Preview a bulk action with eligible, skipped and blocked counts, item names and reasons. Cancel leaves state unchanged. Report partial success accurately. Expose one link to the relevant history group.

**Exit check** — Rapidly switch rows while artwork loads, cancel a batch, simulate a changed file and revisit the same mod from History. Verify the correct target, retained scroll position and a clear explanation when undo is unavailable.

## 3.5 · Deployment and priority controls

Use a single status area with an icon, text and optional count. Show the most urgent actionable state. Keep safe actions accessible when deployment is blocked.

| State | Presentation | Click behavior |
| --- | --- | --- |
| Synchronized | Green check, Deployed | Inspect the last successful deployment. |
| Pending | Yellow, Deploy changes (N) | Preview additions, replacements and removals, then explicitly confirm. |
| Blocked | Red, Resolve issues (N) | Show blockers and affected mods before allowing deployment. |
| Busy | Progress and current operation | Show details and prevent duplicate submissions. |
| Purged or unknown | Neutral label and reason | Explain what is present and how to verify or redeploy. |

- Give Deploy and Purge distinct tooltips explaining their effect on game files, staging and archives. Explain any collection phase that requires an intermediate deployment.
- Keep file overwrite priority separate from plugin order. In priority view, label the first row as earliest and explain when a later row wins. Disable drag reordering during unrelated sorts and ambiguous filtered views. Show the specific conflicting files and only allow acknowledgement for safe, ignorable conflicts.
- For supported plugin games, plan explicit Sort with LOOT, import, lock and drag controls. Yellow means preview only. Green means verified applied order. Discard must preserve the prior order.
- Ordinary updates should accumulate pending changes. Audit inherited automatic deployment and sorting separately before exposing those promises. If engine changes are still pending, present the actual behavior and keep unsupported actions out of the active UI.

**Exit check** — Exercise green, pending, blocked, busy, purged and unknown states without relying on color. Test an update batch and a phased collection separately. Record any engine behavior that still requires Phase 4 or 5 work.

## 3.6 · Remaining surfaces and accessibility

- Bring Downloads, Profiles, Collections, Tools, History, Installation Health, Storage and Settings into the shared layout. Preserve working functionality and extension entry points. Keep unsupported future actions out of the interface.
- History keeps its search, filters, recovery size and affected-item confirmation. Show why a change expired or cannot be reversed. Health separates known managed files, modified files and unknown remnants. Storage distinguishes archives, staging and recovery. No deletion from a scan.
- Keep download pause/resume, errors and retries visible where supported. Show account state without exposing credentials. Archive moves, cleanup journals, automatic Premium updates and import comparisons require their later service work.
- Give each icon action a text alternative, hover and keyboard-focus explanation. Review focus order, Escape, disabled reasons, high contrast, long translations and keyboard-only operation. Reuse existing progress areas.

**Exit check** — Review at 1280×720 and 1920×1080 with representative 100%, 125% and 150% scaling. Confirm usable dialogs, readable status labels, no clipped controls, no double scrollbars and no selection leaking between profiles.

## Delivery and handoff

| Review | Demonstration | Evidence to keep |
| --- | --- | --- |
| A · 3.0–3.2 | Navigate Games, Mods and History, switch profiles and reset artwork. | Screenshots at two sizes, route matrix and navigation replay. |
| B · 3.3–3.4 | Find a mod, inspect its details, select a filtered group and cancel an action. | Search and selection results, keyboard checks and large-list comparison. |
| C · 3.5–3.6 | Inspect pending changes, resolve a simulated blocker, revisit recovery and restart. | State matrix, accessibility review, unresolved service gaps and owner feedback. |

Use the [guarded development workflow](auraforge-status.md#running-this-checkout) one stage at a time. Keep a working route to the inherited screens until their replacements pass review. Revert a failed UI change independently of the profile database. Do not use a profile reset as a navigation fix. Mark Phase 3 complete after the three reviews and regression checks, with any remaining engine work explicitly assigned.

## Key Files

- `src/renderer/src/contexts/PagesContext.tsx` and `src/renderer/src/views/layout/Sidebar.tsx` resolve routes and navigation.
- `src/renderer/src/views/MainPageContainer.tsx` and `src/renderer/src/views/components/Page/Page.tsx` define active and hidden page behavior.
- `src/renderer/src/extensions/gamemode_management/views/GamePicker.tsx` provides the game selection surface.
- `src/renderer/src/extensions/mod_management/views/ModList.tsx` and `src/renderer/src/extensions/mod_management/hooks/` own the mod list and table behavior.
- `src/renderer/src/extensions/download_management/views/DownloadView.tsx` owns the download queue view.
- `src/renderer/src/extensions/history_management/HistoryPage.tsx` and `src/renderer/src/extensions/history_management/RecoveryPanel.tsx` provide the history and recovery regression targets.
