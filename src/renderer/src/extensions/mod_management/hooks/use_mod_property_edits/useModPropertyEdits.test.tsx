import { act, renderHook } from "@testing-library/react";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { emit } = vi.hoisted(() => ({ emit: vi.fn() }));

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { events: { emit } } }),
}));

vi.mock("../../util/modSource", () => ({
  getModSources: () => [
    { id: "nexus", name: "Nexus Mods" },
    { id: "website", name: "Website" },
  ],
}));

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { MODS_TABLE_TEST_GAME, makeModsTableStore } from "@/test-utils/modsTableStore";

import type { IModWithState } from "../../types/IModProps";
import type { ModProperty } from "../use_mod_properties/useModProperties.hook";
import { useModPropertyEdits } from "./useModPropertyEdits.hook";

const mod = (id: string, attributes: object = {}, state = "installed") =>
  ({ id, type: "", state, attributes }) as unknown as IModWithState;

const CATEGORIES: ICategoryDictionary = {
  "1": { name: "Armour", parentCategory: undefined, order: 1 },
  "2": { name: "Audio", parentCategory: undefined, order: 2 },
};

const renderEdits = (mods: IModWithState[], categories = CATEGORIES) => {
  const store = makeModsTableStore({ categories });
  const dispatch = vi.spyOn(store, "dispatch");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const { result } = renderHook(() => useModPropertyEdits(mods), { wrapper });
  return { edits: result.current, dispatch };
};

const byId = (properties: ModProperty[], id: string) =>
  properties.find((property) => property.id === id)!;

describe("useModPropertyEdits", () => {
  beforeEach(() => {
    emit.mockReset();
  });

  it("offers the game's categories to pick from, with the mod's own picked", () => {
    const category = byId(renderEdits([mod("a", { category: "2" })]).edits.organise, "category");

    expect(category).toMatchObject({
      kind: "category",
      value: "2",
      valueLabel: "Audio",
      isVarious: false,
      hideTopLevel: false,
    });
    expect(category.kind === "category" && Object.keys(category.categories)).toEqual(["1", "2"]);
  });

  it("leaves the top level out of the label and the picker while it's the game's only one", () => {
    const category = byId(
      renderEdits([mod("a", { category: "3" })], {
        "1": { name: "Skyrim", parentCategory: undefined, order: 1 },
        "3": { name: "Heavy", parentCategory: "1", order: 3 },
      }).edits.organise,
      "category",
    );

    expect(category).toMatchObject({ valueLabel: "Heavy", hideTopLevel: true });
  });

  it("names the mod's category by its whole path once there are top levels of the user's own", () => {
    const category = byId(
      renderEdits([mod("a", { category: "3" })], {
        ...CATEGORIES,
        "3": { name: "Heavy", parentCategory: "1", order: 3 },
      }).edits.organise,
      "category",
    );

    expect(category).toMatchObject({ valueLabel: "Armour --> Heavy" });
  });

  it("names no category for a mod without one", () => {
    const category = byId(renderEdits([mod("a")]).edits.organise, "category");

    expect(category).toMatchObject({ value: "", valueLabel: undefined });
  });

  it("reads a category kept as a number, or as several ids, by its first", () => {
    const { edits } = renderEdits([mod("a", { category: 2 })]);
    expect(byId(edits.organise, "category")).toMatchObject({ value: "2" });

    const several = renderEdits([mod("a", { category: "1,2" })]).edits;
    expect(byId(several.organise, "category")).toMatchObject({ value: "1" });
  });

  it("is Various where the selected mods' categories differ", () => {
    const { edits } = renderEdits([mod("a", { category: "1" }), mod("b", { category: "2" })]);

    expect(byId(edits.organise, "category")).toMatchObject({ value: "", isVarious: true });
  });

  it("sets the category of every selected mod, a downloaded one's on its download", () => {
    const { edits, dispatch } = renderEdits([mod("a"), mod("b", {}, "downloaded")]);
    const category = byId(edits.organise, "category");

    act(() => {
      if (category.kind === "category") {
        category.onChange("2");
      }
    });

    expect(dispatch.mock.calls.map(([action]) => action)).toMatchObject([
      {
        type: "SET_MOD_ATTRIBUTE",
        payload: { gameId: MODS_TABLE_TEST_GAME, modId: "a", attribute: "category", value: "2" },
      },
      { type: "SET_DOWNLOAD_MODINFO", payload: { id: "b", key: "custom.category", value: "2" } },
    ]);
    expect(emit).toHaveBeenCalledExactlyOnceWith("analytics-track-mixpanel-event", {
      eventName: "app_mods_table_category_assigned",
      properties: { via: "properties", mod_count: 2 },
    });
  });

  it("manages the categories from beside the category, in the categories dialog", () => {
    const { edits, dispatch } = renderEdits([mod("a")]);
    const category = byId(edits.organise, "category");

    act(() => {
      if (category.kind === "category") {
        category.action?.onClick();
      }
    });

    expect(category).toMatchObject({ action: { icon: "sell" } });
    expect(dispatch.mock.calls.map(([action]) => action)).toMatchObject([
      { type: "SET_DIALOG_VISIBLE", payload: { dialogId: "categories" } },
    ]);
  });

  it("saves a note to the mods it's given, not whichever are selected", () => {
    const { edits, dispatch } = renderEdits([mod("a", { notes: "old" })]);
    const notes = byId(edits.organise, "notes");
    expect(notes).toMatchObject({ kind: "notes", value: "old" });

    act(() => {
      if (notes.kind === "notes") {
        notes.onSave(["b", "c"], "new");
      }
    });

    expect(dispatch.mock.calls.map(([action]) => action)).toMatchObject([
      { payload: { modId: "b", attribute: "notes", value: "new" } },
      { payload: { modId: "c", attribute: "notes", value: "new" } },
    ]);
  });

  it("offers notes only while every selected mod is installed, as only those keep notes", () => {
    expect(renderEdits([mod("a", {}, "downloaded")]).edits.organise.map(({ id }) => id)).toEqual([
      "category",
    ]);
    expect(
      renderEdits([mod("a"), mod("b", {}, "downloaded")]).edits.organise.map(({ id }) => id),
    ).toEqual(["category"]);
  });

  it("offers the sources there are, and Website's address only for one installed website mod", () => {
    const website = renderEdits([mod("a", { source: "website", url: "https://example.com" })]);
    expect(byId(website.edits.source, "source")).toMatchObject({ value: "website" });
    expect(byId(website.edits.source, "website")).toMatchObject({
      kind: "url",
      value: "https://example.com",
      modId: "a",
    });

    const nexus = renderEdits([mod("a", { source: "nexus" })]).edits;
    expect(nexus.source.map(({ id }) => id)).toEqual(["source"]);

    const downloaded = renderEdits([mod("a", { source: "website" }, "downloaded")]).edits;
    expect(downloaded.source.map(({ id }) => id)).toEqual(["source"]);

    const several = renderEdits([
      mod("a", { source: "website" }),
      mod("b", { source: "website" }),
    ]).edits;
    expect(several.source.map(({ id }) => id)).toEqual(["source"]);
  });

  it("saves a website mod's address", () => {
    const { edits, dispatch } = renderEdits([mod("a", { source: "website" })]);
    const website = byId(edits.source, "website");

    act(() => {
      if (website.kind === "url") {
        website.onSave("https://example.com/mod");
      }
    });

    expect(dispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: expect.objectContaining({ attribute: "url", value: "https://example.com/mod" }),
      }),
    );
  });
});
