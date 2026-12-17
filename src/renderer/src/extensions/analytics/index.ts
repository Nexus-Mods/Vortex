import * as os from "os";

import { getErrorMessageOrDefault } from "@vortex/shared";

import type { IExtensionContext } from "@/types/IExtensionContext";
import { toUpdateChannel } from "@/types/IState";
import { isRelaunching } from "@/util/commandLine";
import { getCPUArch } from "@/util/nativeArch";

import { isHidpiDisplay } from "../../contexts/WindowContext";
import { activeGameId, activeProfileId } from "../../util/selectors";
import { nexusGamesProm } from "../nexus_integration/util";
import { zoomFromState } from "../settings_interface/utils/zoom";
import { setAnalyticsInstallId } from "./actions/analytics.action";
import { initGameFolderCheck, registerGameFolderCheckAction } from "./gameFolderCheck";
import AnalyticsMixpanel from "./mixpanel/MixpanelAnalytics";
import type { MixpanelEvent } from "./mixpanel/MixpanelEvents";
import { AppClosedEvent, AppLaunchedEvent, AppUIModeChangedEvent } from "./mixpanel/MixpanelEvents";
import { numericNexusGameId } from "./mixpanel/numericGameId";
import settingsReducer from "./reducers/settings.reducer";
import telemetryReducer from "./reducers/telemetry.reducer";
import { analyticsLog } from "./utils/analyticsLog";
import { emitStoreGameVersions } from "./utils/storeGameVersionEvent";
import { ConsentBanner } from "./views/ConsentBanner";
import SettingsAnalytics from "./views/SettingsAnalytics";

function init(context: IExtensionContext): boolean {
  context.registerReducer(["settings", "analytics"], settingsReducer);
  context.registerReducer(["persistent", "analyticsTelemetry"], telemetryReducer);
  context.registerSettings("Vortex", SettingsAnalytics, undefined, undefined, 110);
  context.registerOverlay("analytics-consent-banner", ConsentBanner);
  registerGameFolderCheckAction(context);

  // Set in init, not once, so the check is in place before any other
  // extension's startup code tracks an event. The store isn't set until after
  // every init has run, hence the optional chain.
  AnalyticsMixpanel.setConsentGetter(
    () => context.api.store?.getState().settings.analytics?.enabled,
  );

  context.once(() => {
    initGameFolderCheck(context.api);

    const enabled = () => context.api.store.getState().settings.analytics.enabled;
    const getInstallId = () => context.api.store.getState().settings.analytics.installId;
    const getUserInfo = () => context.api.store.getState().persistent.nexus.userInfo;
    // `?? true` because state persisted before the setting existed has no value for it.
    const isLegacyUI = () => !(context.api.getState().settings.window.useModernLayout ?? true);
    const modsTableView = () =>
      context.api.getState().settings.mods?.betaTable === true ? "beta" : "classic";

    // Answering the consent banner or flipping the settings toggle. The store already
    // holds the new value here, so the tracker accepts app_launched.
    const analyticsSettings = ["settings", "analytics", "enabled"];
    context.api.onStateChange(analyticsSettings, (_, newState) => {
      if (newState) {
        startAnalytics();
      } else {
        stopAnalytics();
      }
    });

    // Consent and the install id belong to the install, so logging in or out only
    // adds or removes the user_id and membership tier the events carry.
    context.api.onStateChange(["persistent", "nexus", "userInfo"], (_, current) => {
      AnalyticsMixpanel.setUser(current);
    });

    // EVENTS THAT WE NEED TO HUNT DOWN IN CODEBASE
    // 'analytics-track-navigation'
    // 'analytics-track-event'
    // 'analytics-track-event-with-payload'
    // 'analytics-track-click-event'

    // Extra listener in case I need to set a custom navigation,

    // Mixpanel specific event
    context.api.events.on("analytics-track-mixpanel-event", (event: MixpanelEvent) => {
      AnalyticsMixpanel.trackEvent(event);
    });

    // Emitted by the Settings > Theme toggle. Driven by the user action rather than a
    // state listener, because the 2.0 migration writes the same setting during startup
    // and would otherwise report itself as a switch the user never made.
    context.api.events.on("analytics-track-ui-mode-changed", (isLegacy: boolean) => {
      AnalyticsMixpanel.trackEvent(new AppUIModeChangedEvent({ is_legacy_ui: isLegacy }));
    });

    // app_closed has to go from here: main's window-all-closed fires after the renderer has gone.
    window.addEventListener("beforeunload", () => {
      try {
        AnalyticsMixpanel.trackEventOnExit(
          new AppClosedEvent({
            is_relaunch: isRelaunching(),
            session_duration_ms: Math.round(performance.now()),
          }),
        );
      } catch (err) {
        analyticsLog("warn", "Failed to send app_closed", {
          error: getErrorMessageOrDefault(err),
        });
      }
    });

    // Store install version telemetry; the per-game change gates make it cheap on deploys that changed nothing.
    // Fire and forget: the event must never delay or fail the deployment chain.
    context.api.onAsync("did-deploy", async () => {
      void emitStoreGameVersions(context.api).catch((err) =>
        analyticsLog("warn", "store-game-version emit failed", {
          error: getErrorMessageOrDefault(err),
        }),
      );
    });

    // Keep the active-game super properties in sync so every event carries game scope.
    // Fires on game switch (each game has its own active profile) and profile switch;
    // re-registering the same game is idempotent.
    context.api.onStateChange(["settings", "profiles", "activeProfileId"], () => {
      updateGameContext();
    });

    // Retry once: covers analytics starting before the Nexus games cache has loaded.
    let retriedGameContext = false;

    const updateGameContext = () => {
      const state = context.api.getState();
      const gameId = activeGameId(state);
      const profileId = activeProfileId(state);

      if (!gameId || !profileId) {
        // No active game (e.g. games dashboard) — clear so stale scope can't leak.
        AnalyticsMixpanel.setGameContext(null);
        return;
      }

      const numericGameId = numericNexusGameId(gameId);
      AnalyticsMixpanel.setGameContext({ gameId: numericGameId, profileId });

      if (numericGameId === null && !retriedGameContext) {
        retriedGameContext = true;
        void nexusGamesProm().then(() => updateGameContext());
      }
    };

    // Minted at the moment of consent, never before, so no earlier activity can carry it.
    function ensureInstallId(): string {
      const existing = getInstallId();
      if (existing !== undefined) {
        return existing;
      }
      const installId = crypto.randomUUID();
      context.api.store.dispatch(setAnalyticsInstallId(installId));
      return installId;
    }

    function startAnalytics() {
      if (AnalyticsMixpanel.isStarted()) {
        return;
      }

      try {
        // Determine environment for analytics routing
        // Development environment uses dev token, production uses prod token
        const isProduction = process.env.NODE_ENV !== "development";

        AnalyticsMixpanel.start(ensureInstallId(), getUserInfo(), isProduction);

        // Register game scope before the first event so app_launched carries the
        // current game (and clears any stale value persisted from a previous session).
        updateGameContext();

        // Send app_launched event
        AnalyticsMixpanel.trackEvent(
          new AppLaunchedEvent(
            process.platform, // OS platform (e.g., "win32", "darwin", "linux")
            os.release(), // OS version (e.g., "10.0.22000" for Windows 11)
            getCPUArch(), // Architecture (e.g., "x64", "arm64")
            isLegacyUI(), // UI mode (true when running the legacy/classic UI)
            // normalised so a stale retired channel never reaches Mixpanel
            toUpdateChannel(context.api.getState().settings.update.channel), // population for the update funnel
            Math.round(zoomFromState(context.api.getState()) * 100), // zoom level this session runs at
            isHidpiDisplay(), // whether this session's display is above the HiDPI threshold
            modsTableView(), // which Mods table, classic or the new one in beta, this session opens on
          ),
        );

        analyticsLog("info", "Analytics started");
      } catch (err) {
        // there is no error handling anywhere invoking initializeAnalytics,
        // the results aren't even adviced, so any unhandled exception here would
        // crash the application.
        analyticsLog("warn", "Failed to start analytics", {
          error: getErrorMessageOrDefault(err),
        });
      }
    }

    // Forgets the id too, so a later Yes starts a new, unlinked consent period.
    function stopAnalytics() {
      AnalyticsMixpanel.stop();
      if (getInstallId() !== undefined) {
        context.api.store.dispatch(setAnalyticsInstallId(undefined));
      }
      analyticsLog("info", "Analytics stopped");
    }

    if (enabled()) {
      startAnalytics();
    } else {
      // Not consented (or not asked yet): close the startup queue and make sure no
      // id outlives consent.
      stopAnalytics();
    }
  });

  return true;
}

export default init;
