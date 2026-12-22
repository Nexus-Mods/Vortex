import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import type { IDialogContent, IDialogResult } from "../../types/IDialog";
import type { IExtensionApi } from "../../types/IExtensionContext";
import {
  addCollectionAction,
  removeCollectionAction,
  removeCollectionCondition,
} from "./collectionCreate";

const GAME = VortexGameId("game");

// "alpha" is named, "nameless" has no attributes; "mine" is a workshop collection holding "alpha"
// and "gone", which has no mod entry.
const MODS = {
  alpha: { id: "alpha", type: "", attributes: { name: "Alpha", version: "1.0" } },
  nameless: { id: "nameless", type: "" },
  mine: {
    id: "mine",
    type: "collection",
    attributes: { name: "Mine", editable: true },
    rules: [
      { type: "requires", reference: { id: "alpha" } },
      { type: "requires", reference: { id: "gone" } },
    ],
  },
};

const makeApi = () => {
  const state = {
    settings: { profiles: { activeProfileId: "profile" } },
    persistent: {
      profiles: { profile: { id: "profile", gameId: GAME } },
      mods: { [GAME]: MODS },
    },
  };
  const showDialog = vi
    .fn<(type: string, title: string, content: IDialogContent) => Promise<IDialogResult>>()
    .mockResolvedValue({ action: "Cancel", input: {} });
  const api = { getState: () => state, store: { dispatch: vi.fn<() => void>() }, showDialog };
  return { api: api as unknown as IExtensionApi, showDialog };
};

describe("addCollectionAction", () => {
  it("lists a mod without attributes by its id", async () => {
    const { api, showDialog } = makeApi();

    await addCollectionAction(api, ["nameless", "alpha"]);

    expect(showDialog.mock.calls[0][2].message).toBe("Alpha (v1.0)\nnameless");
  });
});

describe("removeCollectionAction", () => {
  it("leaves out a row that is only a download", async () => {
    const { api, showDialog } = makeApi();

    await removeCollectionAction(api, ["alpha", "download-only"]);

    expect(showDialog.mock.calls[0][2].message).toBe("Alpha");
  });

  it("does nothing when Remove is pressed with no collection chosen", async () => {
    const { api, showDialog } = makeApi();
    showDialog.mockResolvedValueOnce({ action: "Remove", input: {} });

    await removeCollectionAction(api, ["alpha"]);

    expect(api.store.dispatch).not.toHaveBeenCalled();
  });
});

describe("removeCollectionCondition", () => {
  it("is offered for a mod in a workshop collection", () => {
    const { api } = makeApi();

    expect(removeCollectionCondition(api, ["alpha", "gone"])).toBe(true);
  });

  it("isn't offered for a row that has no mod entry", () => {
    const { api } = makeApi();

    expect(removeCollectionCondition(api, ["gone"])).toBe(false);
  });
});
