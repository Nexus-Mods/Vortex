import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TFunction } from "i18next";
import React from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi, IMod } from "@/types/api";

import { genEndorsedAttribute, genGameAttribute } from "./attributes";

const t = ((key: string) => key) as unknown as TFunction;

/** Skyrim SE is the managed game; Stardew Valley is another known game. */
const state = {
  confidential: { account: { nexus: { APIKey: "key" } } },
  settings: { profiles: { activeProfileId: "profile" } },
  persistent: {
    profiles: { profile: { gameId: "skyrimse" } },
    mods: {},
    nexus: {},
    gameMode: { tier0: {}, gameUidHistory: [] },
  },
  session: {
    gameMode: {
      known: [
        { id: "skyrimse", nexus: { gameDomain: "skyrimspecialedition" } },
        { id: "stardewvalley", nexus: { gameDomain: "stardewvalley" } },
        { id: "baldursgate3" },
      ],
    },
  },
};

const store = {
  getState: () => state,
  subscribe: () => () => undefined,
  dispatch: vi.fn(),
};

const api = { store, laterT: (text: string) => text } as unknown as IExtensionApi;

const mod = (downloadGame: unknown): IMod =>
  ({
    id: "mod-1",
    state: "installed",
    attributes: { source: "nexus", modId: 1, version: "1.0", author: "Author", downloadGame },
  }) as unknown as IMod;

const renderEndorsed = (downloadGame: unknown) => {
  const onEndorseMod = vi.fn();
  const cell = genEndorsedAttribute(api, onEndorseMod).customRenderer(mod(downloadGame), false, t, {
    onHighlight: vi.fn(),
  });
  render(<Provider store={store as never}>{cell}</Provider>);
  return { onEndorseMod };
};

const gameSection = (downloadGame: unknown) => genGameAttribute(api).calc(mod(downloadGame), t);

describe("Endorsed column", () => {
  it("endorses a mod with a legacy array download game for its first game", async () => {
    const { onEndorseMod } = renderEndorsed(["stardewvalley"]);

    await userEvent.click(screen.getByTestId("endorse-button"));

    expect(onEndorseMod).toHaveBeenCalledWith("stardewvalley", "mod-1", "Undecided");
  });

  it("endorses a mod with an empty download game for the managed game", async () => {
    const { onEndorseMod } = renderEndorsed("");

    await userEvent.click(screen.getByTestId("endorse-button"));

    expect(onEndorseMod).toHaveBeenCalledWith("skyrimse", "mod-1", "Undecided");
  });
});

describe("Game Section column", () => {
  it("shows a legacy array download game's first game", () => {
    expect(gameSection(["stardewvalley"])).toBe("stardewvalley");
  });

  it("shows the managed game for an empty download game", () => {
    expect(gameSection("")).toBe("skyrimspecialedition");
  });

  it("shows a bundled game that stores no Nexus Mods game", () => {
    expect(gameSection("baldursgate3")).toBe("baldursgate3");
  });
});
