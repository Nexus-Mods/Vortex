# Vortex Documentation

Project and coding documentation. To set up and build Vortex, start with
[CONTRIBUTING.md](../CONTRIBUTING.md). For code style, see
[CODESTYLE.md](../CODESTYLE.md). Agents should also read
[AGENTS.md](../AGENTS.md).

## AuraForge

- [auraforge-status.md](auraforge-status.md) - What works in the fork, how to run guarded development checks and what still needs live acceptance.
- [auraforge-phase-3.md](auraforge-phase-3.md) - How the desktop redesign is sequenced, which interactions to preserve and how to review each milestone.

## Start here

- [repo-layout.md](repo-layout.md) - Where everything lives, and where to start for a given change
- [writing-documentation.md](writing-documentation.md) - Conventions for adding to these docs

## Debugging

- [DEBUGGING-GUIDE.md](DEBUGGING-GUIDE.md) - VS Code debugging, log files, DevTools, Redux DevTools, performance
- [error-reporting/](error-reporting/README.md) - How errors are captured, filtered, fingerprinted and exported
- [investigation/state-store-key-order-corruption.md](investigation/state-store-key-order-corruption.md) - Mod and download records vanishing because of out-of-order leveldb keys (LAZ-978)

## Writing code

- [frontend.md](frontend.md) - Renderer conventions: React, types, props, styling, icons, accessibility
- [state.md](state.md) - Renderer Redux state: the hives, writing and registering a reducer, verifiers, the deprecated `storeHelper` helpers
- [typescript.md](typescript.md) - TS 7 as the default compiler, the pnpmfile hook that gives library users TS 6, and editor setup
- [linting.md](linting.md) - The oxlint configs, why the main app projects have a gating and a strict config, and how to make lint stricter
- [testing.md](testing.md) - Running tests, component-test selectors, keeping React `act()` warnings out, mocking `vortex-api` in extension tests
- [design-system/page-migration.md](design-system/page-migration.md) - Converting a legacy `MainPage` to the new `Page` layout
- [I18N_MIGRATION_GUIDE.md](I18N_MIGRATION_GUIDE.md) - Namespaces, key format, using `t` correctly
- [I18N_STATUS.md](I18N_STATUS.md) - Migration progress by namespace
- [game-art-assets.md](game-art-assets.md) - Where game logos and tiles come from, and what extensions should provide

## Subsystems

- [mod-management/collections.md](mod-management/collections.md) - Collections and phased installation; phase invariants
- [mod-management/EXTERNAL-CHANGES.md](mod-management/EXTERNAL-CHANGES.md) - The External Changes dialog: change types, actions, auto-resolution
- [filesystem.md](filesystem.md) - Node `fs` and OS behavior: which timestamps survive a copy on each platform, what `fs.watch` reports and where it is unreliable, and what can be promised on top
- [analytics.md](analytics.md) - Mixpanel super properties, ID-to-name lookup tables, and how to add tracking to an extension
- [game-folder-check.md](game-folder-check.md) - How Vortex measures whether a Steam game folder was dirty when the game was managed, and what it sends
- [updater.md](updater.md) - How updates are detected, downloaded and applied; install types, the state machine, channels and the analytics funnel
- [updater-testing.md](updater-testing.md) - Exercising the update cycle offline with the mock feed
- [updater-rehearsal.md](updater-rehearsal.md) - Signed end-to-end rehearsal against a real GitHub repo

## Building and shipping

- [packaging/windows.md](packaging/windows.md) - Local unsigned installers, the pipeline, signed CI builds
- [packaging/flatpak.md](packaging/flatpak.md) - Building and installing the Flatpak
- [flatpak/technical.md](flatpak/technical.md) - Flatpak manifest and runtime details
- [flatpak/maintenance.md](flatpak/maintenance.md) - Updating the Flatpak package
- [branching-and-release-strategy.md](branching-and-release-strategy.md) - Master, release branches, what lands where
- [cherry-pick-workflow.md](cherry-pick-workflow.md) - Automated cherry-picks between branches
- [publishing-releases.md](publishing-releases.md) - What happens when a release goes out
- [RELEASES.md](../RELEASES.md) - Which versions are supported, deprecation windows for `vortex-api` and the backend API, and how extension authors are notified

## Installing from source

- [install-instructions/](install-instructions/README.md) - Per-platform prerequisites, then the shared repository bootstrap:
  [Windows](install-instructions/windows.md) ·
  [Arch](install-instructions/archlinux.md) ·
  [Debian](install-instructions/debian-based.md) ·
  [Fedora](install-instructions/fedora.md) ·
  [NixOS](install-instructions/nixos.md) ·
  [generic](install-instructions/generic.md) ·
  [shared setup](install-instructions/shared.md)

## Research

These describe other products, as prior art. They are not documentation of
Vortex itself.

- [investigation/vscode.md](investigation/vscode.md) - How VS Code's extension system works
- [investigation/obsidian.md](investigation/obsidian.md) - How Obsidian's plugin system works
