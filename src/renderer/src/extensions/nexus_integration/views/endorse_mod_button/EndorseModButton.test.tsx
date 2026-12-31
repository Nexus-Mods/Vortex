import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import type { TFunction } from "i18next";
import React, { act, type ReactNode } from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import { EndorseModButton } from "./EndorseModButton";

const t = ((key: string) => key) as unknown as TFunction;

const GAME_ID = VortexGameId("skyrimse");

/** Only what the button reads from the store: whether the user is logged in to Nexus. */
const withLogin =
  (isUserLoggedIn: boolean) =>
  ({ children }: { children: ReactNode }) => {
    const store = {
      getState: () => ({
        confidential: { account: isUserLoggedIn ? { nexus: { APIKey: "key" } } : {} },
      }),
      subscribe: () => () => undefined,
      dispatch: vi.fn(),
    };
    return <Provider store={store as never}>{children}</Provider>;
  };

/** A store holding the mod's endorsement, which can change it without the table passing it on. */
const makeModStore = (endorsed: string) => {
  let state = {
    confidential: { account: { nexus: { APIKey: "key" } } },
    persistent: { mods: { [GAME_ID]: { "mod-1": { attributes: { endorsed } } } } },
  };
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    dispatch: vi.fn(),
    setEndorsed: (value: string) => {
      state = {
        ...state,
        persistent: { mods: { [GAME_ID]: { "mod-1": { attributes: { endorsed: value } } } } },
      };
      listeners.forEach((listener) => listener());
    },
  };
};

const LoggedIn = withLogin(true);
const LoggedOut = withLogin(false);

const renderButton = (endorsedStatus: string, onEndorseMod = vi.fn()) => {
  const button = (status: string) => (
    <EndorseModButton
      endorsedStatus={status}
      gameId={GAME_ID}
      modId="mod-1"
      t={t}
      onEndorseMod={onEndorseMod}
    />
  );
  const { rerender } = render(button(endorsedStatus), { wrapper: LoggedIn });
  return { onEndorseMod, setStatus: (status: string) => rerender(button(status)) };
};

const getButton = () => screen.getByTestId("endorse-button");

const isThumbFilled = () =>
  screen.getByTestId("endorse-thumb").style.fontVariationSettings === '"FILL" 1';

const hasBurst = () => screen.queryByTestId("endorse-burst") !== null;

describe("EndorseModButton", () => {
  it("endorses with the status it shows", async () => {
    const { onEndorseMod } = renderButton("Undecided");

    await userEvent.click(getButton());

    expect(onEndorseMod).toHaveBeenCalledWith(GAME_ID, "mod-1", "Undecided");
  });

  it("fills the thumb and bursts as soon as Nexus is asked to endorse", () => {
    const { setStatus } = renderButton("Undecided");

    setStatus("pending");
    expect(isThumbFilled()).toBe(true);
    expect(hasBurst()).toBe(true);
    expect(getButton()).toHaveAttribute("aria-busy", "true");

    setStatus("Endorsed");
    expect(isThumbFilled()).toBe(true);
  });

  it("bursts as soon as the store has the request, before the table passes it on", () => {
    const store = makeModStore("Undecided");
    render(
      <Provider store={store as never}>
        <EndorseModButton
          endorsedStatus="Undecided"
          gameId={GAME_ID}
          modId="mod-1"
          t={t}
          onEndorseMod={vi.fn()}
        />
      </Provider>,
    );

    act(() => store.setEndorsed("pending"));

    expect(hasBurst()).toBe(true);
    expect(getButton()).toHaveAttribute("aria-busy", "true");
  });

  it("empties the thumb if Nexus turns the endorsement down", () => {
    const { setStatus } = renderButton("Undecided");

    setStatus("pending");
    setStatus("Undecided");

    expect(isThumbFilled()).toBe(false);
    expect(hasBurst()).toBe(false);
  });

  it("empties the thumb without a burst while a withdrawal is asked", () => {
    const { setStatus } = renderButton("Endorsed");

    setStatus("pending");

    expect(isThumbFilled()).toBe(false);
    expect(hasBurst()).toBe(false);
  });

  it("fills the thumb without a burst when a refresh from Nexus endorses it", () => {
    const { setStatus } = renderButton("Undecided");

    setStatus("Endorsed");

    expect(isThumbFilled()).toBe(true);
    expect(hasBurst()).toBe(false);
  });

  it("shows a spinner, not a side, when it's drawn while Nexus is asked", () => {
    renderButton("pending");

    expect(getButton()).toBeDisabled();
    expect(getButton()).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByTestId("endorse-thumb")).toBeNull();
  });

  it.each(["disabled", "blocked"] as const)(
    "can't be pressed, and says why, when %s, whatever the store holds",
    async (restriction) => {
      const onEndorseMod = vi.fn();
      render(
        <Provider store={makeModStore("Undecided") as never}>
          <EndorseModButton
            endorsedStatus="Undecided"
            gameId={GAME_ID}
            modId="mod-1"
            restriction={restriction}
            t={t}
            onEndorseMod={onEndorseMod}
          />
        </Provider>,
      );

      await userEvent.click(getButton());

      expect(getButton()).toHaveAttribute("aria-disabled", "true");
      expect(getButton()).toHaveAttribute("aria-description");
      expect(onEndorseMod).not.toHaveBeenCalled();
    },
  );

  it("only shows the answer, with a reason, without a handler", async () => {
    render(<EndorseModButton endorsedStatus="Endorsed" gameId={GAME_ID} modId="mod-1" t={t} />, {
      wrapper: LoggedIn,
    });

    await userEvent.click(getButton());

    expect(getButton()).toHaveAttribute("aria-disabled", "true");
    expect(getButton()).toHaveAttribute("aria-description");
    expect(isThumbFilled()).toBe(true);
  });

  it("can't be pressed while logged out, and says why", async () => {
    const onEndorseMod = vi.fn();
    render(
      <EndorseModButton
        endorsedStatus="Undecided"
        gameId={GAME_ID}
        modId="mod-1"
        t={t}
        onEndorseMod={onEndorseMod}
      />,
      { wrapper: LoggedOut },
    );

    await userEvent.click(getButton());

    expect(getButton()).toHaveAttribute("aria-disabled", "true");
    expect(getButton()).toHaveAttribute("aria-description");
    expect(onEndorseMod).not.toHaveBeenCalled();
  });
});
