import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { TFunction } from "i18next";
import React from "react";
import { Provider } from "react-redux";
import { describe, expect, it, vi } from "vitest";

import type { IExtensionApi, IMod } from "@/types/api";

import type { IModWithState } from "../mod_management/types/IModProps";
import { genEndorsedAttribute, genGameAttribute, genModIdAttribute } from "./attributes";
import { checkModVersion } from "./util/checkModsVersion";
import { queryResetSource } from "./util/guessModID";

// The Nexus Mods IDs icons load their font set into an `#icon-sets` element the test document lacks.
vi.mock("@/controls/Icon", () => ({ default: () => null }));
vi.mock("./util/checkModsVersion", () => ({ checkModVersion: vi.fn() }));
vi.mock("./util/guessModID", () => ({ fillNexusIdByMD5: vi.fn(), queryResetSource: vi.fn() }));

const t = ((key: string) => key) as unknown as TFunction;

/**
 * Skyrim SE is the managed game; Stardew Valley is another known game. Its stored mod is endorsed,
 * where a table row may still say otherwise.
 */
const state = {
  confidential: { account: { nexus: { APIKey: "key" } } },
  settings: { profiles: { activeProfileId: "profile" }, downloads: { path: "downloads" } },
  persistent: {
    profiles: { profile: { gameId: "skyrimse" } },
    mods: { skyrimse: { "mod-1": { attributes: { endorsed: "Endorsed" } } } },
    downloads: { files: {} },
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

const queryServer = async (downloadGame: unknown) => {
  const cell = genModIdAttribute(api, () => ({}) as never).customRenderer(
    mod(downloadGame) as IModWithState,
    false,
    t,
    { onHighlight: vi.fn() },
  );
  render(<Provider store={store as never}>{cell}</Provider>);
  await userEvent.click(screen.getByRole("button", { name: "Edit" }));
  await userEvent.click(screen.getByRole("button", { name: "Query Server" }));
};

const gameSection = (downloadGame: unknown) => genGameAttribute(api).calc(mod(downloadGame), t);

describe("Endorsed column", () => {
  it("endorses a mod with a legacy array download game under the managed game", async () => {
    const { onEndorseMod } = renderEndorsed(["stardewvalley"]);

    await userEvent.click(screen.getByTestId("endorse-button"));

    expect(onEndorseMod).toHaveBeenCalledWith("skyrimse", "mod-1", "Undecided");
  });

  it("shows the stored endorsement of a mod downloaded for another game", () => {
    renderEndorsed("stardewvalley");

    expect(screen.getByTestId("endorse-button")).toHaveAttribute("aria-pressed", "true");
  });

  it("endorses a mod with an empty download game for the managed game", async () => {
    const { onEndorseMod } = renderEndorsed("");

    await userEvent.click(screen.getByTestId("endorse-button"));

    expect(onEndorseMod).toHaveBeenCalledWith("skyrimse", "mod-1", "Undecided");
  });
});

describe("Nexus Mods IDs", () => {
  it("checks a mod with a legacy array download game under the managed game", async () => {
    const forbidden = Object.assign(new Error("forbidden"), { statusCode: 403 });
    vi.mocked(checkModVersion).mockImplementation(() => Promise.reject(forbidden) as never);

    await queryServer(["stardewvalley"]);

    expect(checkModVersion).toHaveBeenCalledWith(
      store,
      expect.anything(),
      "skyrimse",
      expect.anything(),
    );
    await vi.waitFor(() =>
      expect(queryResetSource).toHaveBeenCalledWith(api, "skyrimse", expect.anything()),
    );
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
