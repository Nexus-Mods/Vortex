/**
 * Tests for the login prompt tracking factory: each method emits an
 * `analytics-track-mixpanel-event` with its event name and property bag.
 */
import { EventEmitter } from "events";

import { describe, expect, it } from "vitest";

import type { MixpanelEvent } from "@/extensions/analytics/mixpanel/MixpanelEvents";
import type { IExtensionApi } from "@/types/IExtensionContext";

import { createLoginPromptTracker } from "./loginPromptTracker";

function harness() {
  const emitter = new EventEmitter();
  const events: MixpanelEvent[] = [];
  emitter.on("analytics-track-mixpanel-event", (e: MixpanelEvent) => events.push(e));
  const tracker = createLoginPromptTracker({ events: emitter } as unknown as IExtensionApi);
  return { tracker, events };
}

describe("createLoginPromptTracker", () => {
  it("emits app_login_prompt_shown with no properties", () => {
    const { tracker, events } = harness();
    tracker.trackShown();
    expect(events).toEqual([{ eventName: "app_login_prompt_shown", properties: {} }]);
  });

  it.each([
    { answer: "log_in", dont_show_again: false },
    { answer: "no_thanks", dont_show_again: true },
  ] as const)("emits app_login_prompt_answered with $answer", (props) => {
    const { tracker, events } = harness();
    tracker.trackAnswered(props);
    expect(events).toEqual([{ eventName: "app_login_prompt_answered", properties: props }]);
  });
});
