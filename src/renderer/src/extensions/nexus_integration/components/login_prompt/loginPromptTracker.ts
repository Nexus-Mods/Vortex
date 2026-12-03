import type { MixpanelEvent } from "@/extensions/analytics/mixpanel/MixpanelEvents";
import type { IExtensionApi } from "@/types/IExtensionContext";

/** The button the user answered the login prompt with. */
export type LoginPromptAnswer = "log_in" | "no_thanks";

/**
 * Login prompt analytics (STA-574). Components say what happened and the tracker owns the
 * event names and property shapes. Consent and queueing are the analytics extension's
 * concern, so nothing here checks either: without consent the events are dropped, and with
 * consent but no login yet they wait until the user logs in.
 */
export const createLoginPromptTracker = (api: IExtensionApi) => {
  const track = (eventName: string, properties: Record<string, unknown> = {}) => {
    const event: MixpanelEvent = { eventName, properties };
    api.events.emit("analytics-track-mixpanel-event", event);
  };

  return {
    /** The prompt opened at startup. */
    trackShown: () => track("app_login_prompt_shown"),

    /** The user answered the prompt, and whether "Don't show this again" was ticked. */
    trackAnswered: (props: { answer: LoginPromptAnswer; dont_show_again: boolean }) =>
      track("app_login_prompt_answered", props),
  };
};

export type LoginPromptTracker = ReturnType<typeof createLoginPromptTracker>;
