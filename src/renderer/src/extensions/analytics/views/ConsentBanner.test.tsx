import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { setAnalytics } from "../actions/analytics.action";
import { HELP_ARTICLE, PRIVACY_POLICY } from "../constants";
import { ConsentBanner } from "./ConsentBanner";

/** Only what the banner reads and writes: the install's answer, and somewhere to dispatch. */
const renderBanner = (enabled: boolean | undefined) => {
  const store = {
    getState: () => ({ settings: { analytics: { enabled } } }),
    subscribe: () => () => undefined,
    dispatch: vi.fn(),
  };

  render(
    <Provider store={store as never}>
      <ConsentBanner />
    </Provider>,
  );

  return store;
};

const queryBanner = () => screen.queryByTestId("analytics-consent-banner");

describe("ConsentBanner", () => {
  it("asks an install that hasn't answered yet", () => {
    renderBanner(undefined);
    expect(queryBanner()).toBeInTheDocument();
  });

  it.each([true, false])("stays away once the install has answered %s", (answer) => {
    renderBanner(answer);
    expect(queryBanner()).not.toBeInTheDocument();
  });

  it("records Yes", async () => {
    const store = renderBanner(undefined);
    await userEvent.click(screen.getByTestId("analytics-consent-yes"));
    expect(store.dispatch).toHaveBeenCalledWith(setAnalytics(true));
  });

  it("records No", async () => {
    const store = renderBanner(undefined);
    await userEvent.click(screen.getByTestId("analytics-consent-no"));
    expect(store.dispatch).toHaveBeenCalledWith(setAnalytics(false));
  });

  it("gives Yes and No the same weight", () => {
    renderBanner(undefined);
    expect(screen.getByTestId("analytics-consent-yes").className).toBe(
      screen.getByTestId("analytics-consent-no").className,
    );
  });

  it("opens the page about what is collected, without answering", async () => {
    const openUrl = vi.fn();
    window.api = { ...window.api, shell: { ...window.api?.shell, openUrl } } as typeof window.api;
    const store = renderBanner(undefined);

    await userEvent.click(screen.getByTestId("analytics-consent-more"));

    expect(openUrl).toHaveBeenCalledWith(HELP_ARTICLE);
    expect(store.dispatch).not.toHaveBeenCalled();
  });

  it("opens the privacy policy, without answering", async () => {
    const openUrl = vi.fn();
    window.api = { ...window.api, shell: { ...window.api?.shell, openUrl } } as typeof window.api;
    const store = renderBanner(undefined);

    await userEvent.click(screen.getByTestId("analytics-consent-privacy"));

    expect(openUrl).toHaveBeenCalledWith(PRIVACY_POLICY);
    expect(store.dispatch).not.toHaveBeenCalled();
  });
});
