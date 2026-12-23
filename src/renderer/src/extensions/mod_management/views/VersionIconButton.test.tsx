import { render } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId } from "@vortex/shared";
import type { TFunction } from "i18next";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { MainContext } from "@/contexts/main_context/MainContext";

import type { IModWithState } from "../types/IModProps";
import type { UpdateState } from "../util/modUpdateState";
import VersionIconButton from "./VersionIconButton";

vi.mock("@/controls/Icon", () => ({ default: () => null }));
vi.mock("../util/collection_update_warning/collectionUpdateWarning", () => ({
  confirmCollectionModUpdate: () => Promise.resolve(true),
}));

const t = ((key: string) => key) as unknown as TFunction;

const mod = (downloadGame: unknown) =>
  ({
    id: "mod-1",
    state: "installed",
    attributes: { source: "nexus", modId: 12, fileId: 100, newestFileId: 101, downloadGame },
  }) as unknown as IModWithState;

const click = async (downloadGame: unknown, state: UpdateState) => {
  const api = { events: { emit: vi.fn() } };
  const { container } = render(
    <MainContext.Provider value={{ api } as never}>
      <VersionIconButton
        t={t}
        gameMode={VortexGameId("skyrimse")}
        mod={mod(downloadGame)}
        state={state}
        downloads={{}}
        mods={{}}
        downloadPath=""
      />
    </MainContext.Provider>,
  );
  await userEvent.click(container.querySelector("#btn-version-mod-1")!);
  return api.events.emit;
};

describe("VersionIconButton", () => {
  it("updates a mod with a legacy array download game for its first game", async () => {
    const emit = await click(["stardewvalley"], "update");

    expect(emit).toHaveBeenCalledWith("mod-update", "stardewvalley", 12, 101, "nexus");
  });

  it("opens the managed game's page for a mod with an empty download game", async () => {
    const emit = await click("", "update-site");

    expect(emit).toHaveBeenCalledWith("open-mod-page", "skyrimse", 12, "nexus");
  });
});
