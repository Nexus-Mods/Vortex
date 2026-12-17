/**
 * Tests for the analytics extension's consent wiring: the tracker reads consent
 * from the store from init onwards, answering Yes on the consent banner still
 * sends app_launched now that the tracker drops unconsented events, and consent
 * belongs to the install rather than the login.
 */
import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionContext } from "../../types/IExtensionContext";
import type { IValidateKeyDataV2 } from "../nexus_integration/types/IValidateKeyData";
import type * as TrackerModule from "./mixpanel/MixpanelAnalytics";

const mp = vi.hoisted(() => ({
  init: vi.fn(),
  identify: vi.fn(),
  register: vi.fn(),
  unregister: vi.fn(),
  get_property: vi.fn(),
  track: vi.fn(),
  reset: vi.fn(),
}));

vi.mock("mixpanel-browser", () => ({ default: mp }));
vi.mock("../../util/application", () => ({ getApplication: () => ({ version: "1.2.3" }) }));
vi.mock("@/util/nativeArch", () => ({ getCPUArch: () => "x64" }));
vi.mock("../../contexts/WindowContext", () => ({ isHidpiDisplay: () => false }));
vi.mock("../settings_interface/utils/zoom", () => ({ zoomFromState: () => 1 }));
vi.mock("../../util/selectors", () => ({
  activeGameId: () => undefined,
  activeProfileId: () => undefined,
}));
vi.mock("../nexus_integration/util", () => ({ nexusGamesProm: () => Promise.resolve() }));
vi.mock("./utils/storeGameVersionEvent", () => ({ emitStoreGameVersions: vi.fn() }));
vi.mock("./gameFolderCheck", () => ({
  initGameFolderCheck: vi.fn(),
  registerGameFolderCheckAction: vi.fn(),
}));

const relaunching = vi.hoisted(() => ({ value: false }));
vi.mock("@/util/commandLine", () => ({ isRelaunching: () => relaunching.value }));

// The real tracker is a singleton whose startup queue closes for good, so the default export
// forwards to a fresh real instance per test.
const tracker = vi.hoisted((): { current?: TrackerModule.MixpanelAnalytics } => ({}));
vi.mock("./mixpanel/MixpanelAnalytics", async (importOriginal) => {
  const actual = await importOriginal<typeof TrackerModule>();
  const forward = new Proxy(
    {},
    {
      get: (_target, prop): unknown => {
        const value: unknown = Reflect.get(tracker.current, prop);
        return typeof value === "function" ? value.bind(tracker.current) : value;
      },
    },
  );
  return { ...actual, default: forward };
});

import init from "./index";
import AnalyticsMixpanel, { MixpanelAnalytics } from "./mixpanel/MixpanelAnalytics";

const savedUser = {
  userId: 42,
  isPremium: false,
  isSupporter: false,
  isLifetime: false,
} as IValidateKeyDataV2;

function makeContext(
  enabled: boolean | undefined,
  { loggedIn = true, restored = true, installId = undefined as string | undefined } = {},
) {
  const onceCallbacks: Array<() => void> = [];
  const state = {
    settings: {
      analytics: { enabled, installId },
      update: { channel: "stable" },
      window: { useModernLayout: true },
    },
    confidential: {
      account: loggedIn ? { nexus: { OAuthCredentials: { token: "token" } } } : {},
    },
    persistent: { nexus: { userInfo: restored ? savedUser : undefined } },
  };
  const listeners = new Map<string, (previous: unknown, current: unknown) => void>();
  const api = {
    getState: () => state,
    store: {
      getState: () => state,
      // mirror the settings reducer for the install id the extension mints and forgets
      dispatch: vi.fn((action: { type: string; payload: string | undefined }) => {
        if (action.type === "SET_ANALYTICS_INSTALL_ID") {
          state.settings.analytics.installId = action.payload;
        }
      }),
    },
    onStateChange: vi.fn((path: string[], cb: (previous: unknown, current: unknown) => void) => {
      listeners.set(path.join("."), cb);
    }),
    onAsync: vi.fn(),
    events: new EventEmitter(),
    sendNotification: vi.fn(),
    showDialog: vi.fn(),
  };
  const context = {
    registerReducer: vi.fn(),
    registerSettings: vi.fn(),
    registerOverlay: vi.fn(),
    once: (cb: () => void) => onceCallbacks.push(cb),
    api,
  } as unknown as IExtensionContext;
  return {
    context,
    api,
    state,
    runOnce: () => onceCallbacks.forEach((cb) => cb()),
    // What the store does when the banner or the settings toggle dispatches setAnalytics:
    // the reducer writes the value, then onStateChange listeners run.
    answerConsent: (answer: boolean) => {
      state.settings.analytics.enabled = answer;
      listeners.get("settings.analytics.enabled")?.(undefined, answer);
    },
    logOut: () => {
      state.persistent.nexus.userInfo = undefined;
      listeners.get("persistent.nexus.userInfo")?.(savedUser, undefined);
    },
    logIn: () => {
      state.persistent.nexus.userInfo = savedUser;
      listeners.get("persistent.nexus.userInfo")?.(undefined, savedUser);
    },
  };
}

const event = { eventName: "probe", properties: {} };
const sent = () => mp.track.mock.calls.map(([name]) => name);

describe("analytics extension consent wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tracker.current = new MixpanelAnalytics();
  });

  it("sends app_launched when the user answers Yes on the consent banner", () => {
    const harness = makeContext(undefined);
    init(harness.context);
    harness.runOnce();
    expect(AnalyticsMixpanel.isStarted()).toBe(false);

    harness.answerConsent(true);

    expect(sent()).toEqual(["app_launched"]);
  });

  it("asks through the banner overlay, not a notification", () => {
    const harness = makeContext(undefined);
    init(harness.context);
    harness.runOnce();

    expect(harness.context.registerOverlay).toHaveBeenCalledWith(
      "analytics-consent-banner",
      expect.anything(),
    );
    expect(harness.api.sendNotification).not.toHaveBeenCalled();
    expect(harness.api.showDialog).not.toHaveBeenCalled();
  });

  it("sends nothing when the user answers No", () => {
    const harness = makeContext(undefined);
    init(harness.context);
    harness.runOnce();

    harness.answerConsent(false);

    expect(mp.track).not.toHaveBeenCalled();
  });

  it("keeps consent, identity and tracking when the user logs out", () => {
    const harness = makeContext(true, { installId: "kept" });
    init(harness.context);
    harness.runOnce();
    mp.track.mockClear();

    harness.logOut();
    AnalyticsMixpanel.trackEvent(event);

    expect(harness.state.settings.analytics).toEqual({ enabled: true, installId: "kept" });
    expect(sent()).toEqual(["probe"]);
  });

  it("tracks a consented install that has never logged in", () => {
    const harness = makeContext(true, { loggedIn: false, restored: false });
    init(harness.context);
    harness.runOnce();

    expect(sent()).toEqual(["app_launched"]);
  });

  it("identifies by the Nexus user id when the user logs in, keeping the install id", () => {
    const harness = makeContext(true, { loggedIn: false, restored: false, installId: "kept" });
    init(harness.context);
    harness.runOnce();
    expect(mp.identify).not.toHaveBeenCalled();

    harness.logIn();

    expect(mp.identify).toHaveBeenCalledExactlyOnceWith("42");
    expect(harness.state.settings.analytics.installId).toBe("kept");
  });

  it("has no install id until the user says Yes, then tracks under the new one", () => {
    const harness = makeContext(undefined);
    init(harness.context);
    harness.runOnce();
    expect(harness.state.settings.analytics.installId).toBeUndefined();

    harness.answerConsent(true);

    const { installId } = harness.state.settings.analytics;
    expect(installId).toEqual(expect.any(String));
    expect(mp.register).toHaveBeenCalledWith(expect.objectContaining({ install_id: installId }));
  });

  it("forgets the install id when consent is withdrawn, so a later Yes gets a new one", () => {
    const harness = makeContext(true, { installId: "first" });
    init(harness.context);
    harness.runOnce();

    harness.answerConsent(false);
    expect(harness.state.settings.analytics.installId).toBeUndefined();

    harness.answerConsent(true);
    expect(harness.state.settings.analytics.installId).not.toBe("first");
  });

  it("drops an install id left behind without consent", () => {
    const harness = makeContext(false, { installId: "stale" });
    init(harness.context);
    harness.runOnce();

    expect(harness.state.settings.analytics.installId).toBeUndefined();
  });

  it("reads consent from the store before any once callback has run", () => {
    const harness = makeContext(true);
    init(harness.context);

    AnalyticsMixpanel.start("install-id", savedUser, false);
    AnalyticsMixpanel.trackEvent(event);

    expect(sent()).toEqual(["probe"]);
  });

  it("holds consented events fired before startup finishes", () => {
    const harness = makeContext(true, { installId: "kept" });
    init(harness.context);
    AnalyticsMixpanel.trackEvent(event);

    harness.runOnce();

    expect(sent()).toEqual(["probe", "app_launched"]);
  });
});

describe("app_closed on unload", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    tracker.current = new MixpanelAnalytics();
    relaunching.value = false;
    vi.spyOn(performance, "now").mockReturnValue(125_400.6);
  });

  // Starts analytics through the extension and returns the beforeunload handler it
  // registered. Calling it directly skips the handlers earlier tests left on window.
  function startAndGetUnloadHandler(): () => void {
    const addListener = vi.spyOn(window, "addEventListener");
    const harness = makeContext(true);
    init(harness.context);
    harness.runOnce();
    const call = addListener.mock.calls.find(([type]) => type === "beforeunload");
    return call[1] as () => void;
  }

  it("sends app_closed by beacon when the window unloads", () => {
    startAndGetUnloadHandler()();

    expect(mp.track).toHaveBeenCalledWith(
      "app_closed",
      { is_relaunch: false, session_duration_ms: 125_401 },
      { transport: "sendBeacon", send_immediately: true },
    );
  });

  it("marks the close as a relaunch when Vortex asked to restart", () => {
    relaunching.value = true;

    startAndGetUnloadHandler()();

    expect(mp.track).toHaveBeenCalledWith(
      "app_closed",
      expect.objectContaining({ is_relaunch: true }),
      expect.anything(),
    );
  });

  it("reads the restart flag and duration when the window unloads, not at startup", () => {
    vi.spyOn(performance, "now").mockReturnValue(1_000);
    const handler = startAndGetUnloadHandler();
    relaunching.value = true;
    vi.spyOn(performance, "now").mockReturnValue(125_400.6);

    handler();

    expect(mp.track).toHaveBeenCalledWith(
      "app_closed",
      { is_relaunch: true, session_duration_ms: 125_401 },
      expect.anything(),
    );
  });

  it("keeps the unload handler from throwing", () => {
    const handler = startAndGetUnloadHandler();
    vi.spyOn(tracker.current, "trackEventOnExit").mockImplementation(() => {
      throw new Error("boom");
    });

    expect(() => handler()).not.toThrow();
  });
});
