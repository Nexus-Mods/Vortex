import { getErrorMessageOrDefault } from "@vortex/shared";
import mixpanel from "mixpanel-browser";

import { getApplication } from "../../../util/application";
import type { IValidateKeyDataV2 } from "../../nexus_integration/types/IValidateKeyData";
import { MIXPANEL_PROD_TOKEN, MIXPANEL_DEV_TOKEN } from "../constants";
import { analyticsServiceLog } from "../utils/analyticsLog";
import type { MixpanelEvent } from "./MixpanelEvents";

/**
 * Events fired with consent but before start() has run are held here and sent
 * when it does. The auto-updater fires that early in startup, so without this
 * its events would be lost, not merely late. The queue only covers that
 * startup window: it closes on the first start() or stop(), so nothing from
 * one consent period is ever sent in the next. Events fired without consent
 * are never queued. Bounded; oldest dropped first.
 */
const MAX_PENDING_EVENTS = 50;

export class MixpanelAnalytics {
  private installId: string | undefined;
  private isInitialized: boolean = false;
  private pending: MixpanelEvent[] = [];
  private queueOpen: boolean = true;
  private getConsent: (() => boolean | undefined) | undefined;

  /**
   * Sets where the tracker reads analytics consent from. Until this is set,
   * every event is dropped.
   */
  public setConsentGetter(getConsent: () => boolean | undefined) {
    this.getConsent = getConsent;
  }

  private hasConsent(): boolean {
    try {
      return this.getConsent?.() === true;
    } catch {
      return false;
    }
  }

  /** Whether tracking is running: consent was given and start() has run since. */
  public isStarted(): boolean {
    return !!this.installId && this.isInitialized;
  }

  /**
   * Starts tracking under the install's analytics id, which becomes mixpanel's
   * device id and the install_id property. The id is minted when the user
   * consents and thrown away when they withdraw, so events from before consent
   * or from an earlier consent period can't be linked to it. While someone is
   * logged in they're identified by their Nexus user id, the same identity the
   * website uses, so reports can follow one person across both.
   */
  public start(installId: string, userInfo: IValidateKeyDataV2 | undefined, isProduction: boolean) {
    if (this.isInitialized) {
      analyticsServiceLog("mixpanel", "warn", "start() called but already initialized");
      return;
    }

    this.queueOpen = false;
    this.installId = installId;
    const token = isProduction ? MIXPANEL_PROD_TOKEN : MIXPANEL_DEV_TOKEN;
    const environment = isProduction ? "production" : "development";

    // Initialize mixpanel-browser with config
    mixpanel.init(token, {
      debug: false, // Disable internal Mixpanel logging (we use our own analyticsServiceLog)
      track_pageview: false, // We're not a web page
      persistence: "localStorage",
      api_host: "https://api.nexusmods.com/events",
      // IP and geolocation are automatically tracked by mixpanel-browser
    });

    this.isInitialized = true;

    // Drop whatever identity mixpanel persisted, such as the device id from an
    // earlier consent period, so nothing from before this consent is merged in.
    mixpanel.reset();
    this.useInstallIdentity();

    // Build and register super properties
    const superProperties = { ...this.buildSuperProperties(userInfo), install_id: installId };
    mixpanel.register(superProperties);
    this.setUser(userInfo);

    analyticsServiceLog("mixpanel", "debug", `Started for ${environment}`, {
      isProduction,
      environment,
      superProperties,
    });

    this.flushPending();
  }

  private flushPending() {
    if (this.pending.length === 0) {
      return;
    }
    const queued = this.pending;
    this.pending = [];
    analyticsServiceLog("mixpanel", "debug", "Sending events queued before start", {
      count: queued.length,
    });
    for (const event of queued) {
      this.trackEvent(event);
    }
  }

  /**
   * Build super properties according to data team specs
   */
  private buildSuperProperties(userInfo: IValidateKeyDataV2 | undefined) {
    // Identity & Session
    const userType = this.getUserType(userInfo);
    // isModAuthor unavailable
    // isStaff unavailable

    // Subscription
    // premiumStatus unavailable
    // planType unavailable

    // Platform
    const platformType = "app"; // Always 'app' for Vortex
    const appName = "Vortex";
    const appVersion = getApplication().version;

    const superProps: Record<string, any> = {
      // Identity & Session
      user_type: userType,
      // isModAuthor unavailable
      // isStaff unavailable

      // Subscription
      // premiumStatus unavailable
      // planType unavailable

      // Platform
      platform_type: platformType,
      app_name: appName,
      app_version: appVersion,
    };

    return superProps;
  }

  /**
   * Determine user type from user info
   */
  private getUserType(userInfo: IValidateKeyDataV2 | undefined): string {
    if (!userInfo) return "anonymous";
    if (userInfo.isPremium) return "premium";
    if (userInfo.isSupporter) return "supporter";
    return "registered"; // free
  }

  /**
   * Follows login: identified by the Nexus user id while logged in, anonymous
   * under the install id otherwise. Does nothing while tracking is off, so a
   * user id is never sent without consent.
   */
  public setUser(userInfo: IValidateKeyDataV2 | undefined) {
    if (!this.isStarted()) return;
    mixpanel.register({ user_type: this.getUserType(userInfo) });
    if (userInfo === undefined) {
      this.useInstallIdentity();
    } else {
      mixpanel.identify(userInfo.userId.toString());
    }
  }

  /**
   * Anonymous identity: the install id as the device id, and no $user_id. Set
   * directly rather than through identify(), which would make the install id a
   * user id and so a separate person from the Nexus account.
   */
  private useInstallIdentity() {
    mixpanel.unregister("$user_id");
    mixpanel.register({ distinct_id: `$device:${this.installId}`, $device_id: this.installId });
  }

  /**
   * Update super properties (e.g., when game changes)
   */
  public updateSuperProperties(properties: Record<string, any>) {
    if (!this.isStarted()) return;
    mixpanel.register(properties);
  }

  /**
   * Register (or clear) the active-game super properties so every subsequent event
   * carries game/profile scope without each event having to pass it. Pass `null` when
   * no game is active (e.g. the games dashboard) so stale scope can't leak onto
   * game-agnostic events. `game_id` is the numeric Nexus id; `profile_id` is the active
   * profile's id.
   */
  public setGameContext(context: { gameId: number | null; profileId: string } | null) {
    if (!this.isStarted()) return;
    if (context === null) {
      mixpanel.unregister("game_id");
      mixpanel.unregister("profile_id");
      analyticsServiceLog("mixpanel", "debug", "Game context cleared");
      return;
    }
    if (context.gameId === null) {
      // Unresolved id (games cache still loading): keep the persisted game_id; the caller retries.
      mixpanel.register({ profile_id: context.profileId });
      analyticsServiceLog("mixpanel", "debug", "Game context deferred (games cache not loaded)", {
        kept_game_id: this.registeredGameId(),
        profile_id: context.profileId,
      });
      return;
    }
    mixpanel.register({
      game_id: context.gameId,
      profile_id: context.profileId,
    });
    analyticsServiceLog("mixpanel", "debug", "Game context registered", {
      game_id: context.gameId,
      profile_id: context.profileId,
    });
  }

  /** The game_id super property as mixpanel will send it — including a value persisted from a previous session. */
  private registeredGameId(): number | null {
    return (mixpanel.get_property("game_id") as number | undefined) ?? null;
  }

  /**
   * Disable tracking
   */
  public stop() {
    if (this.isInitialized) {
      try {
        mixpanel.reset(); // Clears user identity and super properties
      } catch (err) {
        analyticsServiceLog("mixpanel", "warn", "Failed to reset mixpanel", {
          error: getErrorMessageOrDefault(err),
        });
      }
    }
    this.installId = undefined;
    this.isInitialized = false;
    this.pending = [];
    this.queueOpen = false;
  }

  /**
   * Track an event using event instance
   */
  public trackEvent(event: MixpanelEvent) {
    if (!this.hasConsent()) {
      // Opted out, not asked yet, or consent not readable yet: never queued, so
      // a later Yes can't send it.
      analyticsServiceLog("mixpanel", "debug", "Event dropped (no analytics consent)", {
        eventName: event.eventName,
      });
      return;
    }

    if (!this.isStarted()) {
      if (!this.queueOpen) {
        // Stopped after the startup window; holding it would send it in the
        // next consent period.
        analyticsServiceLog("mixpanel", "debug", "Event dropped (analytics not started)", {
          eventName: event.eventName,
        });
        return;
      }
      // Consent given but start() hasn't run yet. start() sends the queue,
      // stop() drops it.
      this.pending.push(event);
      if (this.pending.length > MAX_PENDING_EVENTS) {
        this.pending.shift();
      }
      analyticsServiceLog("mixpanel", "debug", "Event queued (waiting for start)", {
        eventName: event.eventName,
        queued: this.pending.length,
      });
      return;
    }

    // Track event with mixpanel-browser
    // Super properties are automatically included
    // IP address and geolocation are automatically tracked
    mixpanel.track(event.eventName, event.properties);

    analyticsServiceLog("mixpanel", "debug", "Event tracked", {
      eventName: event.eventName,
      game_id: this.registeredGameId(),
      properties: event.properties,
    });
  }

  /**
   * Track an event while the window is unloading. trackEvent's batch queue writes to
   * localStorage behind a timer-driven lock that never runs once the page is going, so
   * the event would be lost. This sends by beacon instead, which the browser finishes
   * after the page has gone. Nothing is queued: with no consent, or before start(), it's dropped.
   */
  public trackEventOnExit(event: MixpanelEvent) {
    if (!this.hasConsent() || !this.isStarted()) {
      analyticsServiceLog("mixpanel", "debug", "Exit event dropped (analytics not running)", {
        eventName: event.eventName,
      });
      return;
    }

    // Falsy when navigator.sendBeacon refused the request, so nothing went out. The typings
    // say void, but the library documents the return as the sent payload or false.
    const sent: unknown = mixpanel.track(event.eventName, event.properties, {
      transport: "sendBeacon",
      send_immediately: true,
    });
    if (!sent) {
      analyticsServiceLog("mixpanel", "warn", "Exit event not sent (beacon refused)", {
        eventName: event.eventName,
      });
      return;
    }

    analyticsServiceLog("mixpanel", "debug", "Event tracked", {
      eventName: event.eventName,
      game_id: this.registeredGameId(),
      properties: event.properties,
    });
  }
}

const analyticsMixpanel = new MixpanelAnalytics();

export default analyticsMixpanel;
