import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VortexGameId, VortexModId } from "@vortex/shared";
import React from "react";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  emit: vi.fn<(channel: string, event?: { eventName: string; properties: object }) => void>(),
  installMods: vi.fn(),
  removeMods: vi.fn(),
  registeredColumns: [] as unknown[],
}));

// The table's analytics send through the api's events; the tests read them off this spy.
vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { events: { emit: mocks.emit } } }),
}));

// The columns extensions register on the legacy table, which the new one shows too.
vi.mock("@/ExtensionProvider", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useExtensionObjects: () => mocks.registeredColumns,
}));

// The failure alert's legacy icon loads its set from disk into the page, which isn't there.
vi.mock("@/controls/Icon", () => ({ default: () => null }));

vi.mock("../../hooks/use_install_mods/useInstallMods.hook", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useInstallMods: () => mocks.installMods,
}));

vi.mock("../../hooks/use_remove_mods/useRemoveMods.hook", () => ({
  useRemoveMods: () => mocks.removeMods,
}));

// Spied on, still working them out, to see which mods the panel's properties are worked out for.
vi.mock("../../hooks/use_mod_properties/useModProperties.hook", async (importOriginal) => {
  const original = await importOriginal<typeof ModProperties>();
  return { ...original, useModProperties: vi.fn(original.useModProperties) };
});

import type { ITableRowAction } from "@/controls/Table";
import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { makeMod } from "@/test-utils/builders";
import { MODS_TABLE_TEST_GAME, makeModsTableStore } from "@/test-utils/modsTableStore";

import { addMod } from "../../actions/mods";
import type * as ModProperties from "../../hooks/use_mod_properties/useModProperties.hook";
import { useModProperties } from "../../hooks/use_mod_properties/useModProperties.hook";
import type { IModWithState } from "../../types/IModProps";
import { NO_COLLECTION } from "../../util/mods_table_filters/modsTableFilters";
import { MODS_TABLE_FEEDBACK_URL } from "../mods_table_toolbar/ModsTableToolbar";
import { ModsTableSwitch } from "./ModsTableSwitch";

const mod = (id: string, name: string, enabled: boolean, extra: object = {}) =>
  ({ id, enabled, attributes: { name }, ...extra }) as unknown as IModWithState;

const collection = (id: string, name: string, memberIds: string[]) =>
  mod(id, name, true, {
    type: "collection",
    rules: memberIds.map((memberId) => ({ type: "requires", reference: { id: memberId } })),
  });

const renderSwitch = (
  mods: { [id: string]: IModWithState },
  rowActions?: ITableRowAction[],
  store: Parameters<typeof makeModsTableStore>[0] = {},
) => {
  const onSetModsEnabled = vi.fn();
  render(
    <Provider store={makeModsTableStore(store)}>
      <ModsTableSwitch
        legacy={<div data-testid="legacy-table" />}
        mods={mods}
        rowActions={rowActions}
        onSetModsEnabled={onSetModsEnabled}
      />
    </Provider>,
  );
  return onSetModsEnabled;
};

const showView = (name: string) => userEvent.click(screen.getByRole("button", { name }));

// The views, by whether each is open; the Add view button beside them isn't one.
const viewButtons = () =>
  within(screen.getByRole("group", { name: "modsTable::toolbar::views" }))
    .getAllByRole("button")
    .filter((button) => button.hasAttribute("aria-pressed"));

const pressedViews = () => viewButtons().map((view) => view.getAttribute("aria-pressed"));

const groupBy = async (option: string) => {
  await userEvent.click(screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }));
  await userEvent.click(screen.getByRole("button", { name: /modsTable::displayOptions::groupBy/ }));
  await userEvent.click(screen.getByRole("option", { name: option }));
};

// A row's actions mount once it's pointed at, as a person would before using them.
const hoverRow = (row: HTMLElement) => userEvent.hover(row);

// The table's own rows, not those in its sticky head.
const bodyRows = (table: HTMLElement) =>
  within(table)
    .getAllByRole("row")
    .filter((row) => row.closest(".nxm-table-head") === null);

const cellText = (row: HTMLElement) => within(row).getAllByRole("gridcell")[0].textContent;

describe("ModsTableSwitch", () => {
  it("shows the classic table while the beta view is off", () => {
    renderSwitch({ a: mod("a", "Alpha", true) }, undefined, { betaTable: false });

    expect(screen.getByTestId("legacy-table")).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();
  });

  it("shows the classic table even when the open view's grouping can't name a mod", () => {
    const nameless = { id: "x", enabled: true, type: "collection", rules: [] };
    const throwingName = mod("a", "Alpha", true, {
      attributes: {
        get name(): string {
          throw new Error("grouped for the classic table");
        },
      },
    });

    renderSwitch({ a: throwingName, x: nameless as unknown as IModWithState }, undefined, {
      betaTable: false,
      views: { selected: "collections", changes: {}, custom: [] },
    });

    expect(screen.getByTestId("legacy-table")).toBeInTheDocument();
  });

  it("lists the mods by name, ungrouped, when no collection is installed", () => {
    renderSwitch({ b: mod("b", "Beta", false), a: mod("a", "Alpha", true) });

    const [first, second] = bodyRows(screen.getByRole("grid"));
    expect(cellText(first)).toContain("Alpha");
    expect(cellText(second)).toContain("Beta");
    expect(
      within(first).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
    ).toHaveAttribute("aria-checked", "true");
  });

  // Some conditions scan every mod, so asking them for every mod on each change is quadratic.
  it("asks a row action's condition only about the mods whose rows it draws", () => {
    // jsdom has no layout: give the page's scroller a height, so only some rows are drawn.
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(
      function (this: HTMLElement) {
        return this.dataset.testid === "page" ? 400 : 0;
      },
    );
    const condition = vi.fn<(ids: string[]) => boolean>(() => true);
    const mods = Object.fromEntries(
      Array.from({ length: 200 }, (_, index) => [
        `m${index}`,
        mod(`m${index}`, `Mod ${index}`, true),
      ]),
    );
    render(
      <Provider store={makeModsTableStore()}>
        <div data-testid="page" style={{ overflowY: "auto" }}>
          <ModsTableSwitch
            legacy={null}
            mods={mods}
            rowActions={[{ title: "Reinstall", icon: "refresh", condition }]}
            onSetModsEnabled={vi.fn<(modIds: string[], enabled: boolean) => void>()}
          />
        </div>
      </Provider>,
    );

    const drawn = new Set(bodyRows(screen.getByRole("grid")).map((row) => row.dataset.testid));
    vi.restoreAllMocks();
    // A row's actions are asked about its one mod; the selection's about none.
    const asked = condition.mock.calls
      .filter(([ids]) => ids.length === 1)
      .map(([[id]]) => `table-row-${id}`);
    expect(drawn.size).toBeLessThan(200);
    expect(asked.filter((id) => !drawn.has(id))).toEqual([]);
  });

  // Its conditions read the store, so a shown row's actions follow it, though its mod is the same.
  it("asks a shown row's actions again once the store changes", async () => {
    const condition = vi.fn<(ids: string[]) => boolean>(() => true);
    const store = makeModsTableStore({ mods: { a: mod("a", "Alpha", true) } });
    render(
      <Provider store={store}>
        <ModsTableSwitch
          legacy={null}
          mods={{ a: mod("a", "Alpha", true) }}
          rowActions={[{ title: "Reinstall", icon: "refresh", condition }]}
          onSetModsEnabled={vi.fn<(modIds: string[], enabled: boolean) => void>()}
        />
      </Provider>,
    );
    await hoverRow(bodyRows(screen.getByRole("grid"))[0]);
    const asked = () => condition.mock.calls.filter(([ids]) => ids.length === 1).length;
    const before = asked();

    act(() => {
      store.dispatch(addMod(VortexGameId("other"), makeMod({ id: "z" })));
    });

    expect(before).toBeGreaterThan(0);
    expect(asked()).toBeGreaterThan(before);
  });

  it("stops asking a row's actions once the pointer has left it", async () => {
    const condition = vi.fn<(ids: string[]) => boolean>(() => true);
    const store = makeModsTableStore({ mods: { a: mod("a", "Alpha", true) } });
    render(
      <Provider store={store}>
        <ModsTableSwitch
          legacy={null}
          mods={{ a: mod("a", "Alpha", true) }}
          rowActions={[{ title: "Reinstall", icon: "refresh", condition }]}
          onSetModsEnabled={vi.fn<(modIds: string[], enabled: boolean) => void>()}
        />
      </Provider>,
    );
    const row = bodyRows(screen.getByRole("grid"))[0];
    await hoverRow(row);
    await userEvent.unhover(row);
    const asked = () => condition.mock.calls.filter(([ids]) => ids.length === 1).length;
    const before = asked();

    act(() => {
      store.dispatch(addMod(VortexGameId("other"), makeMod({ id: "z" })));
    });

    expect(asked()).toBe(before);
  });

  it("asks a row's actions again once it's pointed at again", async () => {
    const condition = vi.fn<(ids: string[]) => boolean>(() => true);
    const store = makeModsTableStore({ mods: { a: mod("a", "Alpha", true) } });
    render(
      <Provider store={store}>
        <ModsTableSwitch
          legacy={null}
          mods={{ a: mod("a", "Alpha", true) }}
          rowActions={[{ title: "Reinstall", icon: "refresh", condition }]}
          onSetModsEnabled={vi.fn<(modIds: string[], enabled: boolean) => void>()}
        />
      </Provider>,
    );
    const row = bodyRows(screen.getByRole("grid"))[0];
    await hoverRow(row);
    await userEvent.unhover(row);
    act(() => {
      store.dispatch(addMod(VortexGameId("other"), makeMod({ id: "z" })));
    });
    const asked = () => condition.mock.calls.filter(([ids]) => ids.length === 1).length;
    const before = asked();

    await hoverRow(row);

    expect(asked()).toBeGreaterThan(before);
  });

  it("leaves a collection's own row out of the flat list", () => {
    renderSwitch({ b: mod("b", "Beta", false), x: collection("x", "Xenon", ["b"]) });

    expect(bodyRows(screen.getByRole("grid")).map(cellText)).toEqual(["Beta"]);
  });

  it("leaves a collection's own row out of a column's groups", async () => {
    renderSwitch({ b: mod("b", "Beta", false), x: collection("x", "Xenon", ["b"]) });

    await showView("modsTable::views::status");

    expect(bodyRows(screen.getByRole("treegrid")).map(cellText)).toEqual([
      "modsTable::groups::disabled1",
      "Beta",
    ]);
  });

  // ModList rebuilds the mods only after a debounce, so a switch would lag behind its click.
  it("shows a mod's enabled state from the profile, ahead of the mods it was given", () => {
    render(
      <Provider store={makeModsTableStore({ modState: { a: { enabled: true } } })}>
        <ModsTableSwitch
          legacy={<div />}
          mods={{ a: mod("a", "Alpha", false) }}
          onSetModsEnabled={vi.fn()}
        />
      </Provider>,
    );

    const [row] = bodyRows(screen.getByRole("grid"));
    expect(
      within(row).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
    ).toHaveAttribute("aria-checked", "true");
  });

  describe("while a switch's change is under way", () => {
    // Settles the change the switch asked for: resolves, or fails, when the test says.
    const renderPending = (modState?: { [id: string]: { enabled: boolean } }) => {
      let settle: (ok: boolean) => void = () => {};
      const onSetModsEnabled = vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            settle = (ok) => (ok ? resolve() : reject(new Error("refused")));
          }),
      );
      const store = makeModsTableStore({ modState });
      render(
        <Provider store={store}>
          <ModsTableSwitch
            legacy={<div />}
            mods={{ a: mod("a", "Alpha", false) }}
            onSetModsEnabled={onSetModsEnabled}
          />
        </Provider>,
      );
      return { settle: (ok: boolean) => act(async () => settle(ok)) };
    };

    const modSwitch = () =>
      within(bodyRows(screen.getByRole("grid"))[0]).getByRole("checkbox", {
        name: "modsTable::rowActions::enabled",
      });

    const clickSwitch = async () => {
      await hoverRow(bodyRows(screen.getByRole("grid"))[0]);
      await userEvent.click(modSwitch());
    };

    it("shows the change at once, busy, and undoes it if it fails", async () => {
      const { settle } = renderPending();

      await clickSwitch();
      expect(modSwitch()).toHaveAttribute("aria-checked", "true");
      expect(modSwitch()).toHaveAttribute("aria-busy", "true");

      await settle(false);
      expect(modSwitch()).toHaveAttribute("aria-checked", "false");
      expect(modSwitch()).not.toHaveAttribute("aria-busy");
    });

    // The profile is the truth once the change is done, whatever the switch showed meanwhile.
    it("follows the profile again once the change settles", async () => {
      const { settle } = renderPending({ a: { enabled: true } });

      await clickSwitch();
      expect(modSwitch()).toHaveAttribute("aria-checked", "false");

      await settle(true);
      expect(modSwitch()).toHaveAttribute("aria-checked", "true");
      expect(modSwitch()).not.toHaveAttribute("aria-busy");
    });
  });

  it("offers the built-in views, showing all the mods to begin with", () => {
    renderSwitch({ a: mod("a", "Alpha", true) });

    expect(viewButtons().map((view) => view.textContent)).toEqual([
      "modsTable::views::all",
      "modsTable::views::status",
      "modsTable::views::categories",
    ]);
    expect(pressedViews()).toEqual(["true", "false", "false"]);
  });

  it("offers Updates and Collections only while there's an update or a collection", () => {
    renderSwitch({
      a: mod("a", "Alpha", true, {
        state: "installed",
        attributes: { name: "Alpha", source: "nexus", version: "1.0", newestVersion: "1.1" },
      }),
      pack: collection("pack", "Starter Pack", ["a"]),
    });

    expect(viewButtons().map((view) => view.textContent)).toEqual([
      "modsTable::views::all",
      "modsTable::views::status",
      "modsTable::views::updates",
      "modsTable::views::categories",
      "modsTable::views::collections",
    ]);
  });

  describe("a view of the user's own", () => {
    const createView = async (name: string) => {
      await userEvent.click(screen.getByRole("button", { name: "Add view" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Name view" }), name);
      await userEvent.click(screen.getByRole("button", { name: "Create view" }));
    };

    it("is made from Add view, after the built-in ones, and opens", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await createView("Recently installed");

      expect(viewButtons().map((view) => view.textContent)).toEqual([
        "modsTable::views::all",
        "modsTable::views::status",
        "modsTable::views::categories",
        "Recently installed",
      ]);
      expect(pressedViews()).toEqual(["false", "false", "false", "true"]);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("starts each new view's name afresh, after one was cancelled", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await userEvent.click(screen.getByRole("button", { name: "Add view" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Name view" }), "Half-typed");
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
      await userEvent.click(screen.getByRole("button", { name: "Add view" }));

      expect(screen.getByRole("textbox", { name: "Name view" })).toHaveValue("");
    });

    it("starts ungrouped, with the version and installation time columns", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await createView("Mine");

      expect(screen.getByRole("grid")).toBeInTheDocument();
      expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual([
        "modsTable::columns::name",
        "modsTable::columns::version",
        "modsTable::columns::installTime",
        "modsTable::columns::actions",
      ]);
    });

    // Named for its view, which the identity translation leaves as the key.
    const openViewMenu = () =>
      userEvent.click(screen.getByRole("button", { name: "{{name}} view actions" }));

    it("opens its menu from the keyboard, handing focus back to its button on closing", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      await createView("Mine");
      const tab = screen.getByRole("button", { name: "Mine" });
      act(() => tab.focus());

      fireEvent.contextMenu(tab, { button: -1 });
      expect(await screen.findByRole("menuitem", { name: "Rename view" })).toHaveFocus();
      await userEvent.keyboard("{Escape}");

      await waitFor(() => expect(tab).toHaveFocus());
    });

    it("opens its menu on a right-click on its button, and a built-in view opens none", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      await createView("Mine");

      fireEvent.contextMenu(screen.getByRole("button", { name: "Mine" }));
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "Rename view",
        "modsTable::toolbar::editViewOptions",
        "Delete view",
      ]);
      await userEvent.keyboard("{Escape}");

      expect(
        fireEvent.contextMenu(screen.getByRole("button", { name: "modsTable::views::all" })),
      ).toBe(false);
    });

    it("opens its menu from the … inside its button, without opening the view", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      await createView("Mine");
      await showView("modsTable::views::all");

      await openViewMenu();

      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "Rename view",
        "modsTable::toolbar::editViewOptions",
        "Delete view",
      ]);
      expect(pressedViews()).toEqual(["true", "false", "false", "false"]);
    });

    it("is kept if the delete isn't confirmed", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      await createView("Mine");

      await openViewMenu();
      await userEvent.click(screen.getByRole("menuitem", { name: "Delete view" }));
      await userEvent.click(screen.getByRole("button", { name: "Cancel" }));

      expect(viewButtons().map((view) => view.textContent)).toContain("Mine");
    });

    describe.each([
      ["its …", openViewMenu],
      [
        "a right-click on it",
        () => fireEvent.contextMenu(screen.getByRole("button", { name: "Mine" })),
      ],
    ])("from %s", (_, openMenu) => {
      it("is renamed from its menu, in the name modal", async () => {
        renderSwitch({ a: mod("a", "Alpha", true) });
        await createView("Mine");

        await openMenu();
        await userEvent.click(screen.getByRole("menuitem", { name: "Rename view" }));
        const field = screen.getByRole("textbox", { name: "Name view" });
        expect(field).toHaveValue("Mine");
        await userEvent.clear(field);
        await userEvent.type(field, "Theirs{Enter}");

        expect(viewButtons().map((view) => view.textContent)).toContain("Theirs");
      });

      it("is deleted from its menu once confirmed, back to All mods", async () => {
        renderSwitch({ a: mod("a", "Alpha", true) });
        await createView("Mine");

        await openMenu();
        await userEvent.click(screen.getByRole("menuitem", { name: "Delete view" }));
        expect(screen.getByRole("dialog", { name: "Delete view" })).toHaveTextContent(
          "modsTable::deleteView::body",
        );
        await userEvent.click(screen.getByRole("button", { name: "Delete view" }));

        expect(viewButtons().map((view) => view.textContent)).toEqual([
          "modsTable::views::all",
          "modsTable::views::status",
          "modsTable::views::categories",
        ]);
        expect(pressedViews()).toEqual(["true", "false", "false"]);
      });

      it("opens the view and its view options from its menu", async () => {
        renderSwitch({ a: mod("a", "Alpha", true) });
        await createView("Mine");
        await showView("modsTable::views::all");

        await openMenu();
        await userEvent.click(
          screen.getByRole("menuitem", { name: "modsTable::toolbar::editViewOptions" }),
        );

        expect(pressedViews()).toEqual(["false", "false", "false", "true"]);
        expect(
          await screen.findByRole("button", { name: /modsTable::displayOptions::groupBy/ }),
        ).toBeInTheDocument();
      });
    });

    it("hands focus back to its button once renamed from a right-click", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      await createView("Mine");
      const tab = screen.getByRole("button", { name: "Mine" });
      act(() => tab.focus());

      fireEvent.contextMenu(tab);
      await userEvent.click(screen.getByRole("menuitem", { name: "Rename view" }));
      await userEvent.type(screen.getByRole("textbox", { name: "Name view" }), "s{Enter}");

      await waitFor(() => expect(screen.getByRole("button", { name: "Mines" })).toHaveFocus());
    });

    it("keeps what's changed about it, with no default to reset to", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await createView("Mine");
      await groupBy("modsTable::columns::author");

      expect(screen.getByRole("treegrid")).toBeInTheDocument();
      expect(screen.queryByText("Reset to default")).toBeNull();
    });
  });

  it("opens the view the user left open", () => {
    renderSwitch({ a: mod("a", "Alpha", true) }, [], {
      views: { selected: "status", changes: {}, custom: [] },
    });

    expect(pressedViews()).toEqual(["false", "true", "false"]);
  });

  it("opens the first view while the one left open isn't offered", () => {
    renderSwitch({ a: mod("a", "Alpha", true) }, [], {
      views: { selected: "updates", changes: {}, custom: [] },
    });

    expect(pressedViews()).toEqual(["true", "false", "false"]);
  });

  it("groups the mods from no collection first, then each collection's", async () => {
    renderSwitch({
      a: mod("a", "Alpha", true),
      b: mod("b", "Beta", false),
      c: mod("c", "Gamma", true),
      x: collection("x", "Xenon", ["b", "c"]),
    });

    await showView("modsTable::views::collections");

    const rows = bodyRows(screen.getByRole("treegrid"));
    expect(rows.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2", "1", "2", "2"]);
    expect(rows[2]).toHaveTextContent("Xenon");
    expect(rows.map((row) => row.dataset.testid)).toEqual([
      undefined,
      "table-row-a",
      undefined,
      "table-row-b",
      "table-row-c",
    ]);
  });

  it("leaves out the groups a filter empties, as a search does", async () => {
    renderSwitch(
      {
        a: mod("a", "Alpha", true),
        b: mod("b", "Beta", false),
        c: mod("c", "Gamma", true),
        x: collection("x", "Xenon", ["b"]),
        y: collection("y", "Yttrium", ["c"]),
      },
      undefined,
      {
        views: {
          selected: "collections",
          changes: { collections: { filters: { collection: { [MODS_TABLE_TEST_GAME]: ["x"] } } } },
          custom: [],
        },
      },
    );

    const rows = bodyRows(screen.getByRole("treegrid"));
    expect(rows.map(cellText)).toEqual(["Xenon1", "Beta"]);
  });

  it("shows only the ticked collections' groups, not others sharing their mods", async () => {
    renderSwitch(
      {
        a: mod("a", "Alpha", true),
        b: mod("b", "Beta", false),
        c: mod("c", "Gamma", true),
        x: collection("x", "Xenon", ["b", "c"]),
        y: collection("y", "Yttrium", ["c"]),
      },
      undefined,
      {
        views: {
          selected: "collections",
          changes: { collections: { filters: { collection: { [MODS_TABLE_TEST_GAME]: ["x"] } } } },
          custom: [],
        },
      },
    );

    const rows = bodyRows(screen.getByRole("treegrid"));
    expect(rows.map(cellText)).toEqual(["Xenon2", "Beta", "Gamma"]);
  });

  it("shows the group of mods in no collection while Not in a collection is ticked", async () => {
    renderSwitch(
      {
        a: mod("a", "Alpha", true),
        b: mod("b", "Beta", false),
        x: collection("x", "Xenon", ["b"]),
      },
      undefined,
      {
        views: {
          selected: "collections",
          changes: {
            collections: { filters: { collection: { [MODS_TABLE_TEST_GAME]: [NO_COLLECTION] } } },
          },
          custom: [],
        },
      },
    );

    const rows = bodyRows(screen.getByRole("treegrid"));
    expect(rows.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2"]);
    expect(rows[1]).toHaveAttribute("data-testid", "table-row-a");
  });

  it("shows a collection's switch as part on while only some of its mods are", async () => {
    renderSwitch({
      b: mod("b", "Beta", false),
      c: mod("c", "Gamma", true),
      x: collection("x", "Xenon", ["b", "c"]),
    });

    await showView("modsTable::views::collections");

    const group = screen
      .getByRole("button", { name: "Xenon" })
      .closest('[role="row"]') as HTMLElement;
    expect(within(group).getByRole("checkbox")).toHaveAttribute("aria-checked", "mixed");
  });

  it("groups the mods with no author first, then each author's, by name", async () => {
    renderSwitch({
      a: mod("a", "Alpha", true, { attributes: { name: "Alpha", author: "Zed" } }),
      b: mod("b", "Beta", true, { attributes: { name: "Beta", author: "Ann" } }),
      c: mod("c", "Gamma", true, { attributes: { name: "Gamma", author: "Zed" } }),
      d: mod("d", "Delta", true),
    });

    await groupBy("modsTable::columns::author");

    const rows = bodyRows(screen.getByRole("treegrid"));
    expect(rows.map(cellText)).toEqual([
      "modsTable::groups::noAuthor1",
      "Delta",
      "Ann1",
      "Beta",
      "Zed2",
      "Alpha",
      "Gamma",
    ]);
  });

  it("shows an author's avatar on their group, only from a mod they uploaded", async () => {
    const byAuthor = (name: string, author: string, uploader: string, uploaderAvatar: string) => ({
      attributes: { name, author, uploader, uploaderAvatar },
    });

    renderSwitch({
      a: mod("a", "Alpha", true, byAuthor("Alpha", "Ann", "Ann", "ann.png")),
      b: mod("b", "Beta", true, byAuthor("Beta", "Bo", "Someone", "someone.png")),
    });

    await groupBy("modsTable::columns::author");

    const groupRow = (name: string) =>
      screen.getByRole("button", { name }).closest('[role="row"]') as HTMLElement;
    expect(groupRow("Ann").querySelector("img")).toHaveAttribute("src", "ann.png");
    // Not knowing whose face, a person icon stands in.
    expect(groupRow("Bo").querySelector("img")).toBeNull();
    expect(groupRow("Bo").querySelector(".nxm-image-avatar [data-symbol]")).toHaveAttribute(
      "data-symbol",
      "person",
    );
  });

  it("builds an author's avatar from their member id when the mod doesn't carry one", async () => {
    renderSwitch({
      a: mod("a", "Alpha", true, {
        attributes: { name: "Alpha", author: "Ann", uploader: "Ann", uploaderId: 42 },
      }),
    });

    await groupBy("modsTable::columns::author");

    const group = screen
      .getByRole("button", { name: "Ann" })
      .closest('[role="row"]') as HTMLElement;
    expect(group.querySelector("img")).toHaveAttribute(
      "src",
      "https://avatars.nexusmods.com/42/100",
    );
  });

  describe("enabling and disabling", () => {
    // Beta and Gamma are in Xenon; Gamma is in Yttrium too.
    const sharedMods = () => ({
      a: mod("a", "Alpha", true),
      b: mod("b", "Beta", true),
      c: mod("c", "Gamma", true),
      x: collection("x", "Xenon", ["b", "c"]),
      y: collection("y", "Yttrium", ["c"]),
    });

    const groupSwitch = (name: string) =>
      within(screen.getByRole("button", { name }).closest('[role="row"]') as HTMLElement).getByRole(
        "checkbox",
      );

    it("sets one mod from its own switch", async () => {
      const onSetModsEnabled = renderSwitch({ a: mod("a", "Alpha", true) });

      const [row] = bodyRows(screen.getByRole("grid"));
      await hoverRow(row);
      await userEvent.click(
        within(row).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      );

      expect(onSetModsEnabled).toHaveBeenCalledWith(["a"], false);
    });

    // The change never settles, so each switch keeps the state it was pressed to.
    const renderUnsettled = (mods: { [id: string]: IModWithState }) =>
      render(
        <Provider store={makeModsTableStore()}>
          <ModsTableSwitch
            legacy={<div />}
            mods={mods}
            onSetModsEnabled={vi.fn(() => new Promise<void>(() => {}))}
          />
        </Provider>,
      );

    it("says what a mod's switch will do, and updates once it's pressed", async () => {
      renderUnsettled({ a: mod("a", "Alpha", true) });

      const [row] = bodyRows(screen.getByRole("grid"));
      await hoverRow(row);
      const modSwitch = within(row).getByRole("checkbox", {
        name: "modsTable::rowActions::enabled",
      });
      await userEvent.hover(modSwitch);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::disableMod",
      );

      await userEvent.click(modSwitch);
      expect(screen.getByRole("tooltip")).toHaveTextContent("modsTable::rowActions::enableMod");
    });

    // Pointing at the row first swaps its resting switch for the toolbar's, under the pointer.
    it("says what a mod's switch will do when pointed at before its row", async () => {
      renderUnsettled({ a: mod("a", "Alpha", true) });

      const [row] = bodyRows(screen.getByRole("grid"));
      const name = { name: "modsTable::rowActions::enabled" };
      await userEvent.hover(within(row).getByRole("checkbox", name));
      fireEvent.mouseMove(within(row).getByRole("checkbox", name));

      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::disableMod",
      );
    });

    it("says what a group's switch will do, and updates once it's pressed", async () => {
      renderUnsettled({
        b: mod("b", "Beta", true),
        c: mod("c", "Gamma", true),
        x: collection("x", "Xenon", ["b", "c"]),
      });
      await showView("modsTable::views::collections");

      await userEvent.hover(groupSwitch("Xenon"));
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::disableGroup",
      );

      await userEvent.click(groupSwitch("Xenon"));
      expect(screen.getByRole("tooltip")).toHaveTextContent("modsTable::rowActions::enableGroup");
    });

    it("offers to enable all of a group whose mods are only part on", async () => {
      renderSwitch({
        b: mod("b", "Beta", false),
        c: mod("c", "Gamma", true),
        x: collection("x", "Xenon", ["b", "c"]),
      });
      await showView("modsTable::views::collections");

      await userEvent.hover(groupSwitch("Xenon"));
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::enableGroup",
      );
    });

    it("installs a mod only downloaded from the button in its switch's place", async () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "downloaded" }) }, [], {
        downloads: { a: { state: "finished" } },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(
        within(row).queryByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      ).toBeNull();

      await hoverRow(row);
      await userEvent.click(
        within(row).getByRole("button", { name: "modsTable::rowActions::installMod" }),
      );

      expect(mocks.installMods).toHaveBeenCalledWith(["a"]);
    });

    it("says what installing does, under its title", async () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "downloaded" }) }, [], {
        downloads: { a: { state: "finished" } },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      await hoverRow(row);
      const button = within(row).getByRole("button", { name: "modsTable::rowActions::installMod" });
      expect(button).toHaveAttribute("aria-description");
      await userEvent.hover(button.parentElement!);

      expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    });

    // Pressing Install closes its tooltip; the switch that replaces it once installed still opens.
    it("says what a mod's switch will do once it's installed under the pointer", async () => {
      const store = makeModsTableStore({
        downloads: { a: { state: "finished" } },
        mods: { a: {} },
      });
      const view = (mods: { [id: string]: IModWithState }) => (
        <Provider store={store}>
          <ModsTableSwitch legacy={<div />} mods={mods} onSetModsEnabled={vi.fn()} />
        </Provider>
      );
      const { rerender } = render(view({ a: mod("a", "Alpha", false, { state: "downloaded" }) }));

      const [row] = bodyRows(screen.getByRole("grid"));
      await hoverRow(row);
      // A bare press, as a mouse's: a click's focus would reopen the tooltip, which a mouse's doesn't.
      fireEvent.pointerDown(
        within(row).getByRole("button", { name: "modsTable::rowActions::installMod" }),
      );

      rerender(view({ a: mod("a", "Alpha", false, { state: "installed" }) }));
      fireEvent.mouseMove(
        within(row).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      );

      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::enableMod",
      );
    });

    const installButton = (row: HTMLElement) =>
      within(row).getByRole("button", { name: "modsTable::rowActions::installMod" });

    it("shows a mod being uninstalled with the install button, loading, for its switch", async () => {
      renderSwitch({ a: mod("a", "Alpha", true, { state: "installed" }) }, [], {
        activity: { "mods-uninstalling": ["a"] },
        mods: { a: {} },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(
        within(row).queryByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      ).toBeNull();
      expect(installButton(row)).toBeDisabled();
      // A step lighter while loading, without the border.
      expect(installButton(row)).toHaveClass("nxm-button-weak");

      await hoverRow(row);
      await userEvent.hover(installButton(row).parentElement!);
      expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    });

    it("shows a mod being removed with the install button, loading, saying it's removing", async () => {
      renderSwitch({ a: mod("a", "Alpha", true, { state: "installed" }) }, [], {
        activity: { "mods-removing": ["a"] },
        mods: { a: {} },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(
        within(row).queryByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      ).toBeNull();
      expect(installButton(row)).toBeDisabled();
      expect(installButton(row)).toHaveClass("nxm-button-weak");

      await hoverRow(row);
      await userEvent.hover(installButton(row).parentElement!);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::removing",
      );
    });

    it("shows an archive being removed as removing, not as one to install", async () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "downloaded" }) }, [], {
        activity: { "mods-removing": ["a"] },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(installButton(row)).toBeDisabled();

      await hoverRow(row);
      await userEvent.hover(installButton(row).parentElement!);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::removing",
      );
    });

    // The list catches up after a debounce, so the row outlives the mod for a moment.
    it("keeps it loading once uninstalled, until the list drops its row", () => {
      renderSwitch({ a: mod("a", "Alpha", true, { state: "installed" }) }, [], { mods: {} });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(installButton(row)).toBeDisabled();
    });

    // The store no longer says whether a gone mod was removed or uninstalled, so the row
    // keeps saying what it was doing.
    it.each([
      ["mods-removing", "modsTable::rowActions::removing"],
      ["mods-uninstalling", "modsTable::rowActions::uninstalling"],
    ])(
      "keeps saying what it was doing once %s is done, until the list drops its row",
      async (group, label) => {
        const props = {
          legacy: <div />,
          mods: { a: mod("a", "Alpha", true, { state: "installed" }) },
          onSetModsEnabled: vi.fn(),
        };
        const { rerender } = render(
          <Provider store={makeModsTableStore({ activity: { [group]: ["a"] }, mods: { a: {} } })}>
            <ModsTableSwitch {...props} />
          </Provider>,
        );

        rerender(
          <Provider store={makeModsTableStore({ mods: {} })}>
            <ModsTableSwitch {...props} />
          </Provider>,
        );

        const [row] = bodyRows(screen.getByRole("grid"));
        expect(installButton(row)).toBeDisabled();
        await hoverRow(row);
        await userEvent.hover(installButton(row).parentElement!);
        expect(await screen.findByRole("tooltip")).toHaveTextContent(label);
      },
    );

    it("keeps an archive removing once deleted, until the list drops its row", async () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "downloaded" }) }, [], {
        downloads: {},
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(installButton(row)).toBeDisabled();

      await hoverRow(row);
      await userEvent.hover(installButton(row).parentElement!);
      expect(await screen.findByRole("tooltip")).toHaveTextContent(
        "modsTable::rowActions::removing",
      );
    });

    it("keeps the switch for an installed mod nothing is happening to", () => {
      renderSwitch({ a: mod("a", "Alpha", true, { state: "installed" }) }, [], {
        mods: { a: {} },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(
        within(row).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      ).toBeInTheDocument();
    });

    it("shows an archive being installed with the install button, loading, from the click on", () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "downloaded" }) }, [], {
        activity: { "mods-installing": ["a"] },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(installButton(row)).toBeDisabled();
    });

    it("keeps it loading once installed, until the list swaps its row for the mod's", () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "downloaded" }) }, [], {
        mods: { m: { id: "m", archiveId: "a" } },
      });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(installButton(row)).toBeDisabled();
    });

    it("shows a mod being installed with the install button, loading", async () => {
      renderSwitch({ a: mod("a", "Alpha", false, { state: "installing" }) });

      const [row] = bodyRows(screen.getByRole("grid"));
      expect(installButton(row)).toBeDisabled();

      await hoverRow(row);
      await userEvent.hover(installButton(row).parentElement!);
      expect(await screen.findByRole("tooltip")).toBeInTheDocument();
    });

    it("disables a group with no shared mods without asking", async () => {
      const onSetModsEnabled = renderSwitch(sharedMods());
      await showView("modsTable::views::collections");

      await userEvent.click(groupSwitch("modsTable::groups::noCollection"));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onSetModsEnabled).toHaveBeenCalledWith(["a"], false);
    });

    it("asks before disabling mods another collection shares", async () => {
      renderSwitch(sharedMods());
      await showView("modsTable::views::collections");

      await userEvent.click(groupSwitch("Xenon"));

      // The test t() doesn't interpolate, so this reads the source string; the names are
      // sharedMods's to work out, and tested there.
      expect(
        within(screen.getByRole("dialog")).getByText("modsTable::disableShared::shared"),
      ).toBeInTheDocument();
    });

    it("closes a group switch's tooltip once it asks about shared mods", async () => {
      renderSwitch(sharedMods());
      await showView("modsTable::views::collections");

      await userEvent.hover(groupSwitch("Xenon"));
      expect(await screen.findByRole("tooltip")).toBeInTheDocument();

      await userEvent.click(groupSwitch("Xenon"));

      expect(screen.getByRole("dialog")).toBeInTheDocument();
      await waitFor(() => expect(screen.queryByRole("tooltip")).toBeNull());
    });

    it("keeps the shared mods on, if asked to", async () => {
      const onSetModsEnabled = renderSwitch(sharedMods());
      await showView("modsTable::views::collections");
      await userEvent.click(groupSwitch("Xenon"));

      await userEvent.click(
        screen.getByRole("button", { name: "modsTable::disableShared::keepShared" }),
      );

      expect(onSetModsEnabled).toHaveBeenCalledWith(["x", "b"], false);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("disables them all, shared ones too, if asked to", async () => {
      const onSetModsEnabled = renderSwitch(sharedMods());
      await showView("modsTable::views::collections");
      await userEvent.click(groupSwitch("Xenon"));

      await userEvent.click(
        screen.getByRole("button", { name: "modsTable::disableShared::disableAll" }),
      );

      expect(onSetModsEnabled).toHaveBeenCalledWith(["x", "b", "c"], false);
    });

    it("changes nothing on cancel", async () => {
      const onSetModsEnabled = renderSwitch(sharedMods());
      await showView("modsTable::views::collections");
      await userEvent.click(groupSwitch("Xenon"));

      await userEvent.click(screen.getByRole("button", { name: "modsTable::cancel" }));

      expect(onSetModsEnabled).not.toHaveBeenCalled();
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("enables a part-on group's mods all at once, without asking", async () => {
      const onSetModsEnabled = renderSwitch({
        b: mod("b", "Beta", false),
        c: mod("c", "Gamma", true),
        x: collection("x", "Xenon", ["b", "c"]),
        y: collection("y", "Yttrium", ["c"]),
      });
      await showView("modsTable::views::collections");

      await userEvent.click(groupSwitch("Xenon"));

      expect(screen.queryByRole("dialog")).toBeNull();
      expect(onSetModsEnabled).toHaveBeenCalledWith(["x", "b", "c"], true);
    });

    it("turns a collection off with its mods, when none are shared", async () => {
      const onSetModsEnabled = renderSwitch({
        b: mod("b", "Beta", true),
        x: collection("x", "Xenon", ["b"]),
      });
      await showView("modsTable::views::collections");

      await userEvent.click(groupSwitch("Xenon"));

      expect(onSetModsEnabled).toHaveBeenCalledWith(["x", "b"], false);
    });

    it("turns a collection on with its mods", async () => {
      const onSetModsEnabled = renderSwitch({
        b: mod("b", "Beta", false),
        x: collection("x", "Xenon", ["b"]),
      });
      await showView("modsTable::views::collections");

      await userEvent.click(groupSwitch("Xenon"));

      expect(onSetModsEnabled).toHaveBeenCalledWith(["x", "b"], true);
    });
  });

  describe("display options", () => {
    const headers = () => screen.getAllByRole("columnheader").map((header) => header.textContent);

    it("shows the version and installation time columns by default", () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      expect(headers()).toEqual([
        "modsTable::columns::name",
        "modsTable::columns::version",
        "modsTable::columns::installTime",
        "modsTable::columns::actions",
      ]);
    });

    it("shows the collection column too in the Collections view", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), pack: collection("pack", "Pack", ["a"]) });

      await showView("modsTable::views::collections");

      expect(headers()).toEqual([
        "modsTable::columns::name",
        "modsTable::columns::version",
        "modsTable::columns::collection",
        "modsTable::columns::installTime",
        "modsTable::columns::actions",
      ]);
    });

    it("keeps the columns shown to the view they were shown in", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await userEvent.click(
        screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
      );
      await userEvent.click(screen.getByRole("button", { name: "modsTable::columns::author" }));
      expect(headers()).toContain("modsTable::columns::author");

      await showView("modsTable::views::status");
      expect(headers()).not.toContain("modsTable::columns::author");

      await showView("modsTable::views::all");
      expect(headers()).toContain("modsTable::columns::author");
    });

    describe("an extension's column", () => {
      afterEach(() => {
        mocks.registeredColumns = [];
      });

      it("is shown in its place when it asks to be, unless the table has its own", () => {
        mocks.registeredColumns = [
          {
            id: "endorsed",
            name: "Endorsed",
            placement: "table",
            isToggleable: true,
            isDefaultVisible: true,
            position: 45,
            calc: () => "Undecided",
            edit: {},
          },
          { id: "category", name: "Category", placement: "table", edit: {} },
          {
            id: "tracked",
            name: "Tracked",
            placement: "table",
            isToggleable: true,
            isDefaultVisible: false,
            edit: {},
          },
        ];

        renderSwitch({ a: mod("a", "Alpha", true) });

        expect(headers()).toEqual([
          "modsTable::columns::name",
          "modsTable::columns::version",
          "Endorsed",
          "modsTable::columns::installTime",
          "modsTable::columns::actions",
        ]);
        expect(screen.getByRole("gridcell", { name: "Undecided" })).toBeInTheDocument();
      });

      // Extensions' legacy controls name themselves with a title, which the browser would show.
      it("shows its controls' titles in the table's own tooltip", async () => {
        mocks.registeredColumns = [
          {
            id: "endorsed",
            name: "Endorsed",
            placement: "table",
            isToggleable: true,
            isDefaultVisible: true,
            customRenderer: () => (
              <button title="Undecided" type="button">
                <svg />
              </button>
            ),
            edit: {},
          },
        ];
        renderSwitch({ a: mod("a", "Alpha", true) });
        const endorse = screen.getByRole("button", { name: "Undecided" });

        await userEvent.hover(endorse);

        expect(await screen.findByRole("tooltip")).toHaveTextContent("Undecided");
        expect(endorse).not.toHaveAttribute("title");
      });

      it("adds its classes to a mod's row, told whether it's shown", () => {
        mocks.registeredColumns = [
          {
            id: "modType",
            placement: "both",
            cssClass: (row: IModWithState, shown: boolean) =>
              `mod-modtype-${row.type}${shown ? "-shown" : ""}`,
            edit: {},
          },
        ];

        renderSwitch({ a: mod("a", "Alpha", true, { type: "dinput" }) });

        const [row] = bodyRows(screen.getByRole("grid"));
        expect(row).toHaveClass("mod-modtype-dinput");
      });

      describe("sorting and grouping", () => {
        const DEPLOY_ORDER = {
          id: "loadOrder",
          name: "Deploy Order",
          placement: "table",
          isToggleable: true,
          isDefaultVisible: true,
          isSortable: true,
          calc: (row: IModWithState) => row.attributes?.order,
          edit: {},
        };

        const ORDERED = {
          a: mod("a", "Alpha", true, { attributes: { name: "Alpha", order: 2 } }),
          b: mod("b", "Beta", true),
          c: mod("c", "Gamma", true, { attributes: { name: "Gamma", order: 1 } }),
        };

        const header = (name: string) =>
          screen.getAllByRole("columnheader").find((cell) => cell.textContent === name)!;
        const names = () => bodyRows(screen.getByRole("grid")).map(cellText);

        it("sorts by it from its header, mods without a value last either way", async () => {
          mocks.registeredColumns = [DEPLOY_ORDER];
          renderSwitch(ORDERED);

          await userEvent.click(within(header("Deploy Order")).getByRole("button"));
          expect(names()).toEqual(["Gamma", "Alpha", "Beta"]);

          await userEvent.click(within(header("Deploy Order")).getByRole("button"));
          expect(names()).toEqual(["Alpha", "Gamma", "Beta"]);
        });

        it("sorts by name while its sorted column is hidden, keeping its sort for after", async () => {
          mocks.registeredColumns = [DEPLOY_ORDER];
          renderSwitch(ORDERED);
          const toggle = async () => {
            await userEvent.click(
              screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
            );
            const toggles = screen.getByRole("group", {
              name: "modsTable::displayOptions::toggleColumns",
            });
            await userEvent.click(within(toggles).getByRole("button", { name: "Deploy Order" }));
            await userEvent.keyboard("{Escape}");
          };

          await userEvent.click(within(header("Deploy Order")).getByRole("button"));
          await toggle();

          expect(screen.getAllByRole("columnheader")[0]).toHaveAttribute("aria-sort", "ascending");
          expect(names()).toEqual(["Alpha", "Beta", "Gamma"]);

          await toggle();

          expect(header("Deploy Order")).toHaveAttribute("aria-sort", "ascending");
          expect(names()).toEqual(["Gamma", "Alpha", "Beta"]);
        });

        const CONTENT = {
          id: "content",
          name: "Content",
          placement: "table",
          isToggleable: true,
          isGroupable: true,
          calc: (row: IModWithState) => row.attributes?.content,
          edit: {},
        };

        // Alpha is in Meshes and Textures, Beta only in Textures.
        const BY_CONTENT = {
          a: mod("a", "Alpha", true, {
            attributes: { name: "Alpha", content: ["Meshes", "Textures"] },
          }),
          b: mod("b", "Beta", true, { attributes: { name: "Beta", content: ["Textures"] } }),
        };

        it("groups by it, a mod with several values in each of their groups", async () => {
          mocks.registeredColumns = [CONTENT];
          renderSwitch(BY_CONTENT);

          await groupBy("Content");

          expect(bodyRows(screen.getByRole("treegrid")).map(cellText)).toEqual([
            "Meshes1",
            "Alpha",
            "Textures2",
            "Alpha",
            "Beta",
          ]);
        });

        it("asks before a group's switch disables mods its other groups have, keeping them if asked", async () => {
          mocks.registeredColumns = [CONTENT];
          const onSetModsEnabled = renderSwitch(BY_CONTENT);
          await groupBy("Content");

          await userEvent.click(
            within(
              screen
                .getByRole("button", { name: "Textures" })
                .closest('[role="row"]') as HTMLElement,
            ).getByRole("checkbox"),
          );

          expect(onSetModsEnabled).not.toHaveBeenCalled();
          await userEvent.click(
            screen.getByRole("button", { name: "modsTable::disableShared::keepShared" }),
          );

          expect(onSetModsEnabled).toHaveBeenCalledWith(["b"], false);
        });
      });
    });

    it("adds a column chosen from the display options", async () => {
      renderSwitch({
        a: mod("a", "Alpha", true, { attributes: { name: "Alpha", author: "Ada" } }),
      });

      await userEvent.click(
        screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
      );
      const toggles = screen.getByRole("group", {
        name: "modsTable::displayOptions::toggleColumns",
      });
      await userEvent.click(
        within(toggles).getByRole("button", { name: "modsTable::columns::author" }),
      );

      expect(headers()).toContain("modsTable::columns::author");
      expect(screen.getByRole("gridcell", { name: "Ada" })).toBeInTheDocument();
    });

    it("keeps a header's sort to the view, without showing the edited bar", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      const nameHeader = () => screen.getAllByRole("columnheader")[0];
      expect(screen.queryByTestId("edited-view-reset")).toBeNull();

      await userEvent.click(within(nameHeader()).getByRole("button"));

      expect(nameHeader()).toHaveAttribute("aria-sort", "descending");
      expect(screen.queryByTestId("edited-view-reset")).toBeNull();

      await userEvent.click(viewButtons()[1]);
      expect(nameHeader()).toHaveAttribute("aria-sort", "ascending");

      await userEvent.click(viewButtons()[0]);
      expect(nameHeader()).toHaveAttribute("aria-sort", "descending");
    });

    it("lets Name and Version shrink only as far as their content needs, others to 60px", () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      const handleOf = (columnId: string) => {
        const header = screen
          .getAllByRole("columnheader")
          .find((candidate) => candidate.dataset.columnId === columnId);
        if (!header) {
          throw new Error(`no ${columnId} header`);
        }
        return within(header).getByRole("separator");
      };

      expect(handleOf("name")).toHaveAttribute("aria-valuemin", "280");
      expect(handleOf("version")).toHaveAttribute("aria-valuemin", "110");
      expect(handleOf("installTime")).toHaveAttribute("aria-valuemin", "60");
    });

    describe("group by", () => {
      const CATEGORISED = {
        a: mod("a", "Alpha", true, { attributes: { name: "Alpha", author: "Ada" } }),
        b: mod("b", "Beta", false),
      };

      it("offers none, then each column that can group, in the table's order", async () => {
        renderSwitch(CATEGORISED);

        await userEvent.click(
          screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
        );
        await userEvent.click(
          screen.getByRole("button", { name: /modsTable::displayOptions::groupBy/ }),
        );

        expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
          "modsTable::displayOptions::noGrouping",
          "modsTable::columns::version",
          "modsTable::columns::author",
          "modsTable::columns::archiveName",
          "modsTable::columns::category",
          "modsTable::columns::modType",
          "modsTable::columns::source",
          "modsTable::columns::collection",
          "modsTable::columns::status",
        ]);
      });

      it("groups the open view by a column's values, which stays open", async () => {
        renderSwitch(CATEGORISED);

        await groupBy("modsTable::columns::category");

        const rows = bodyRows(screen.getByRole("treegrid"));
        expect(rows.map((row) => row.getAttribute("aria-level"))).toEqual(["1", "2", "2"]);
        expect(rows.map((row) => row.dataset.testid)).toEqual([
          undefined,
          "table-row-a",
          "table-row-b",
        ]);
        expect(pressedViews()).toEqual(["true", "false", "false"]);
      });

      it("groups the Status view uninstalled, installing, enabled, then disabled", async () => {
        renderSwitch({
          ...CATEGORISED,
          i: mod("i", "Iota", false, { state: "installing" }),
          u: mod("u", "Upsilon", false, {
            state: "downloaded",
            attributes: { name: "Upsilon", wasInstalled: true },
          }),
        });

        await showView("modsTable::views::status");

        const rows = bodyRows(screen.getByRole("treegrid"));
        expect(rows.map(cellText)).toEqual([
          "modsTable::groups::uninstalled1",
          "Upsilon",
          "modsTable::groups::installing1",
          "Iota",
          "modsTable::groups::enabled1",
          "Alpha",
          "modsTable::groups::disabled1",
          "Beta",
        ]);
      });

      it("groups by version, updates first, as the classic table named them", async () => {
        renderSwitch({
          a: mod("a", "Alpha", true, {
            attributes: { name: "Alpha", source: "nexus", version: "1.0", newestVersion: "1.1" },
          }),
          b: mod("b", "Beta", true),
        });

        await groupBy("modsTable::columns::version");

        const rows = bodyRows(screen.getByRole("treegrid"));
        expect(rows.map(cellText)).toEqual([
          "modsTable::groups::updateAvailable1",
          "Alpha",
          "modsTable::groups::upToDate1",
          "Beta",
        ]);
      });

      it("keeps a view's grouping to it, and back on returning to it", async () => {
        renderSwitch(CATEGORISED);

        await groupBy("modsTable::columns::author");
        await showView("modsTable::views::status");
        expect(screen.queryByRole("button", { name: "Ada" })).toBeNull();

        await showView("modsTable::views::all");
        expect(screen.getByRole("button", { name: "Ada" })).toBeInTheDocument();
      });

      it("keeps a built-in view that groups to its grouping, leaving All mods free", async () => {
        renderSwitch(CATEGORISED);
        const picker = () =>
          screen.getByRole("button", { name: /modsTable::displayOptions::groupBy/ });

        await showView("modsTable::views::status");
        await userEvent.click(
          screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
        );
        expect(picker()).toBeDisabled();
        await userEvent.click(
          screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
        );

        await showView("modsTable::views::all");
        await userEvent.click(
          screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" }),
        );
        expect(picker()).toBeEnabled();
      });

      it("shows what a view groups by, as the picker names that column", async () => {
        renderSwitch(CATEGORISED);
        const viewOptions = () =>
          screen.getByRole("button", { name: "modsTable::toolbar::viewOptions" });
        const picker = () =>
          screen.getByRole("button", { name: /modsTable::displayOptions::groupBy/ });

        await groupBy("modsTable::columns::category");
        const category = picker().textContent;
        await userEvent.click(viewOptions());

        await showView("modsTable::views::categories");
        await userEvent.click(viewOptions());

        expect(picker().textContent).toBe(category);
      });

      it("doesn't show the edited bar for a change of grouping", async () => {
        renderSwitch(CATEGORISED);

        await groupBy("modsTable::columns::author");

        expect(screen.queryByTestId("edited-view-reset")).toBeNull();
      });
    });
  });
  describe("row actions", () => {
    const rowOf = (name: string) =>
      screen.getAllByRole("row").find((row) => within(row).queryByText(name) !== null)!;

    const openMenu = async (name: string) => {
      await hoverRow(rowOf(name));
      await userEvent.click(within(rowOf(name)).getByRole("button", { name: "More actions" }));
    };

    it("mounts a row's actions only once it's pointed at", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Remove", action: vi.fn() }]);

      expect(within(rowOf("Alpha")).queryByRole("button", { name: "More actions" })).toBeNull();
      expect(
        within(rowOf("Alpha")).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      ).toBeInTheDocument();

      await hoverRow(rowOf("Alpha"));

      expect(
        within(rowOf("Alpha")).getByRole("button", { name: "More actions" }),
      ).toBeInTheDocument();
    });

    it("keeps focus on the switch as focusing it mounts the row's actions", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Remove", action: vi.fn() }]);

      act(() => {
        within(rowOf("Alpha"))
          .getByRole("checkbox", { name: "modsTable::rowActions::enabled" })
          .focus();
      });

      expect(
        within(rowOf("Alpha")).getByRole("button", { name: "More actions" }),
      ).toBeInTheDocument();
      expect(document.activeElement).toBe(
        within(rowOf("Alpha")).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      );
    });

    it("opens a row's menu of its actions, run against that mod", async () => {
      const reinstall = vi.fn();
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Reinstall", action: reinstall },
      ]);

      await openMenu("Beta");
      await userEvent.click(
        screen.getByRole("menuitem", { name: "modsTable::actions::reinstall" }),
      );

      expect(reinstall).toHaveBeenCalledWith(["b"]);
    });

    it("puts an action pinned from one row's menu on every row", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Reinstall", action: vi.fn() },
      ]);

      await openMenu("Alpha");
      // reached through its menu row, as the test `t` leaves every pin's label alike
      await userEvent.click(
        within(
          screen.getByRole("menuitem", { name: /^modsTable::actions::reinstall\b/ }),
        ).getByRole("button"),
      );
      await userEvent.keyboard("{Escape}");

      expect(
        within(rowOf("Alpha")).getByRole("button", { name: "modsTable::actions::reinstall" }),
      ).toBeInTheDocument();

      await hoverRow(rowOf("Beta"));
      expect(
        within(rowOf("Beta")).getByRole("button", { name: "modsTable::actions::reinstall" }),
      ).toBeInTheDocument();
    });

    it("shows a pinned action before the switch, and the menu after it", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Reinstall", action: vi.fn() }]);

      await openMenu("Alpha");
      await userEvent.click(
        within(
          screen.getByRole("menuitem", { name: /^modsTable::actions::reinstall\b/ }),
        ).getByRole("button"),
      );
      await userEvent.keyboard("{Escape}");

      const actionsCell = within(rowOf("Alpha")).getAllByRole("gridcell").at(-1) as HTMLElement;
      const controls = Array.from(
        actionsCell.querySelectorAll<HTMLElement>('button, [role="checkbox"]'),
      ).map((control) => control.getAttribute("aria-label"));
      // the switch by its untranslated label, which `t` leaves uninterpolated here
      expect(controls).toEqual([
        "modsTable::actions::reinstall",
        "modsTable::rowActions::enabled",
        "More actions",
      ]);
    });
  });

  describe("status filter", () => {
    const tickStatus = async (index: number) => {
      await userEvent.click(screen.getByTestId("mods-table-filter"));
      await userEvent.click(within(await screen.findByRole("menu")).getAllByRole("menuitem")[0]);
      const [, submenu] = await screen.findAllByRole("menu");
      await userEvent.click(within(submenu).getAllByRole("menuitemcheckbox")[index]);
      await userEvent.keyboard("{Escape}{Escape}");
    };

    /** The mods the table shows, by id, in order. */
    const shownIds = () =>
      bodyRows(screen.getByRole("grid")).map((row) =>
        row.getAttribute("data-testid")?.replace("table-row-", ""),
      );

    const lastView = () => userEvent.click(viewButtons().at(-1)!);

    const search = async (text: string) => {
      await userEvent.click(screen.getByTestId("mods-table-search"));
      await userEvent.type(screen.getByTestId("mods-table-search-input"), text);
    };

    it("shows only the ticked statuses, editing the view until reset from the bar", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });

      await tickStatus(0);

      expect(shownIds()).toEqual(["a"]);
      expect(screen.getByTestId("filter-chip-status")).toBeInTheDocument();

      await userEvent.click(screen.getByTestId("edited-view-reset"));

      expect(shownIds()).toEqual(["a", "b"]);
      expect(screen.queryByTestId("filter-chip-status")).toBeNull();
    });

    it("deselects a selected mod the filter hides", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });
      await userEvent.click(screen.getByTestId("table-row-b"));

      await tickStatus(0);
      await userEvent.click(screen.getByTestId("edited-view-reset"));

      expect(screen.getByTestId("table-row-b")).toHaveAttribute("aria-selected", "false");
    });
    /** A view of the user's own showing only disabled mods, opened or not. */
    const filteredView = (selected?: string) => ({
      views: {
        selected,
        changes: { "custom-1": { filters: { status: ["disabled" as const] } } },
        custom: [{ id: "custom-1", name: "Mine" }],
      },
    });

    it("doesn't count a selected mod the open view's filter hides", async () => {
      const user = userEvent.setup();
      renderSwitch(
        { a: mod("a", "Alpha", true), b: mod("b", "Beta", false) },
        undefined,
        filteredView(),
      );
      await user.click(screen.getByTestId("table-row-a"));
      await user.keyboard("{Control>}");
      await user.click(screen.getByTestId("table-row-b"));
      await user.keyboard("{/Control}");
      expect(screen.getByRole("region")).toBeInTheDocument();

      await lastView();

      expect(screen.queryByRole("region")).toBeNull();
    });

    it("shows a mod a saved filter hides when asked to with no view selected, until one is picked", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) }, undefined, {
        ...filteredView("custom-1"),
        focusedModId: VortexModId("a"),
      });

      expect(shownIds()).toEqual(["a", "b"]);
      expect(screen.queryByTestId("filter-chip-status")).toBeNull();
      expect(pressedViews()).not.toContain("true");
      expect(screen.queryByTestId("edited-view-reset")).toBeNull();

      await lastView();

      expect(shownIds()).toEqual(["b"]);
    });

    it("blames the filter, not a search, when the filter alone leaves nothing", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      await tickStatus(2);

      await search("zzz");

      expect(document.querySelector(".nxm-table-empty [data-symbol]")).toHaveAttribute(
        "data-symbol",
        "filter_list",
      );
    });

    it("says the search found nothing, not the filter, while searching", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });
      await tickStatus(0);

      await search("zzz");

      expect(document.querySelector(".nxm-table-empty [data-symbol]")).toHaveAttribute(
        "data-symbol",
        "search",
      );
    });

    describe("search chip", () => {
      const chip = () => screen.queryByTestId("mods-table-search-chip");
      const input = () => screen.queryByTestId("mods-table-search-input");

      it("closes the search into a chip on Enter", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });

        await search("Alp{Enter}");

        expect(input()).toBeNull();
        expect(chip()).toBeInTheDocument();
      });

      it("puts focus on the search button once Enter closes the search", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });

        await search("Alp{Enter}");

        expect(screen.getByTestId("mods-table-search")).toHaveFocus();
      });

      it("puts focus on the search button once the chip's × clears it from the keyboard", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });
        await search("Alp{Enter}");
        act(() => screen.getByTestId("mods-table-search-chip-remove").focus());

        await userEvent.keyboard("{Enter}");

        expect(chip()).toBeNull();
        expect(screen.getByTestId("mods-table-search")).toHaveFocus();
      });

      it("shows no chip for a search of only spaces", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });

        await search("  {Enter}");

        expect(chip()).toBeNull();
      });

      it("drops a search of only spaces once it closes", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });
        await search("  {Enter}");

        await userEvent.click(screen.getByTestId("mods-table-search"));

        expect(input()).toHaveValue("");
      });

      it("closes the search into a chip on blur", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });

        await search("Alp");
        await userEvent.tab();
        await userEvent.tab();

        expect(input()).toBeNull();
        expect(chip()).toBeInTheDocument();
      });

      it("keeps the rows filtered once the search closes", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });

        await search("Alp{Enter}");

        expect(shownIds()).toEqual(["a"]);
      });

      it("reopens the search from the chip", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });
        await search("Alp{Enter}");

        await userEvent.click(chip()!);

        expect(input()).toHaveValue("Alp");
        expect(input()).toHaveFocus();
        expect(chip()).toBeNull();
      });

      it("clears the search from the chip's ×", async () => {
        renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", false) });
        await search("Alp{Enter}");

        await userEvent.click(screen.getByTestId("mods-table-search-chip-remove"));

        expect(shownIds()).toEqual(["a", "b"]);
        expect(chip()).toBeNull();
      });
    });
  });

  describe("selected mods", () => {
    const bar = () => screen.queryByRole("region", { name: "{{count}} selected" });

    // Selects the first mod, unless it's the one selected already, as a click would deselect it.
    const selectWithCtrl = async (...names: string[]) => {
      const user = userEvent.setup();
      const first = screen.getByText(names[0]).closest('[role="row"]');
      if (first?.getAttribute("aria-selected") !== "true") {
        await user.click(screen.getByText(names[0]));
      }
      await user.keyboard("{Control>}");
      for (const name of names.slice(1)) {
        await user.click(screen.getByText(name));
      }
      await user.keyboard("{/Control}");
    };

    const barSwitch = () =>
      within(bar()!).getByRole("checkbox", { name: "modsTable::selection::enabled" });

    it("shows the bar while several mods are selected, and hides it once they're deselected", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });

      await userEvent.click(screen.getByText("Alpha"));
      expect(bar()).toBeNull();

      await selectWithCtrl("Alpha", "Beta");
      expect(bar()).toBeInTheDocument();

      await userEvent.click(within(bar()!).getByRole("button", { name: "Deselect all" }));
      expect(bar()).toBeNull();
      expect(bodyRows(screen.getByRole("grid"))[0]).toHaveAttribute("aria-selected", "false");
    });

    it("opens the bar's menu on a right-click on one of the selected mods", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Remove", action: vi.fn() },
        { title: "Combine", action: vi.fn(), multiRowAction: true, singleRowAction: false },
      ]);
      await selectWithCtrl("Alpha", "Beta");

      fireEvent.contextMenu(screen.getByText("Alpha"));

      const menu = screen.getByRole("menu", { name: "modsTable::selection::actions" });
      expect(screen.getByText("modsTable::selection::count")).toBeInTheDocument();
      expect(
        within(menu).getByRole("menuitem", { name: /^modsTable::actions::combine\b/ }),
      ).toBeInTheDocument();
      expect(within(menu).queryAllByRole("button", { name: /Pin|Unpin/ })).toHaveLength(0);
      // Still both selected, the bar hidden behind the menu, which holds focus.
      expect(
        screen.getByRole("region", { name: "{{count}} selected", hidden: true }),
      ).toBeInTheDocument();
    });

    it("pins Reinstall, Uninstall, Check for updates and Remove to the bar, the rest in its menu", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Enable", singleRowAction: false },
        { title: "Remove", action: vi.fn() },
        { title: "Reinstall", action: vi.fn() },
        { title: "Combine", action: vi.fn(), multiRowAction: true, singleRowAction: false },
        { title: "Remove related", action: vi.fn(), multiRowAction: false },
      ]);

      await selectWithCtrl("Alpha", "Beta");
      const toolbar = within(bar()!).getByRole("toolbar");

      // Kept, disabled, for mods that aren't installed, so its button keeps its place.
      expect(
        within(toolbar).getByRole("button", { name: "modsTable::actions::checkForUpdates" }),
      ).toBeDisabled();
      expect(
        within(toolbar).getByRole("button", { name: "modsTable::actions::uninstall" }),
      ).toBeDisabled();
      expect(
        within(toolbar).getByRole("button", { name: "modsTable::actions::reinstall" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).getByRole("button", { name: "modsTable::actions::remove" }),
      ).toBeInTheDocument();
      expect(
        within(toolbar).queryByRole("button", { name: "modsTable::actions::combine" }),
      ).toBeNull();

      await userEvent.click(within(toolbar).getByRole("button", { name: "More actions" }));
      // Enable is the switch's to do, and Remove related is for one mod.
      expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
        "modsTable::actions::checkForUpdates",
        "modsTable::actions::reinstall",
        "modsTable::actions::uninstall",
        "modsTable::actions::remove",
        "modsTable::actions::combine",
      ]);
    });

    it("runs a bar action against every selected mod", async () => {
      const reinstall = vi.fn();
      renderSwitch(
        { a: mod("a", "Alpha", true), b: mod("b", "Beta", true), c: mod("c", "Gamma", true) },
        [{ title: "Reinstall", action: reinstall }],
      );

      await selectWithCtrl("Alpha", "Gamma");
      await userEvent.click(
        within(bar()!).getByRole("button", { name: "modsTable::actions::reinstall" }),
      );

      expect(reinstall).toHaveBeenCalledWith(["a", "c"]);
    });

    it("shows the bar's switch part on for a mix, and disables them all from it", async () => {
      const onSetModsEnabled = renderSwitch({
        a: mod("a", "Alpha", true),
        b: mod("b", "Beta", false),
      });

      await selectWithCtrl("Alpha", "Beta");
      expect(barSwitch()).toHaveAttribute("aria-checked", "mixed");

      await userEvent.click(barSwitch());
      expect(onSetModsEnabled).toHaveBeenCalledWith(["a", "b"], true);
    });

    it("shows only the rows' switches while several mods are selected", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Reinstall", action: vi.fn() },
      ]);
      const rowOf = (name: string) =>
        bodyRows(screen.getByRole("grid")).find((row) => within(row).queryByText(name))!;

      await hoverRow(rowOf("Alpha"));
      await userEvent.click(within(rowOf("Alpha")).getByRole("button", { name: "More actions" }));
      await userEvent.click(
        within(
          screen.getByRole("menuitem", { name: /^modsTable::actions::reinstall\b/ }),
        ).getByRole("button"),
      );
      await userEvent.keyboard("{Escape}");

      await userEvent.click(screen.getByText("Alpha"));
      expect(
        within(rowOf("Alpha")).getByRole("button", { name: "modsTable::actions::reinstall" }),
      ).toBeInTheDocument();

      await selectWithCtrl("Alpha", "Beta");
      expect(
        within(rowOf("Alpha")).queryByRole("button", { name: "modsTable::actions::reinstall" }),
      ).toBeNull();
      expect(within(rowOf("Alpha")).queryByRole("button", { name: "More actions" })).toBeNull();
      expect(
        within(rowOf("Alpha")).getByRole("checkbox", { name: "modsTable::rowActions::enabled" }),
      ).toBeInTheDocument();
    });
  });

  describe("search", () => {
    const searchFor = async (text: string) => {
      await userEvent.click(screen.getByRole("button", { name: "modsTable::toolbar::search" }));
      await userEvent.keyboard(text);
    };

    const names = () => bodyRows(screen.getByRole("grid")).map(cellText);

    afterEach(() => {
      mocks.registeredColumns = [];
    });

    it("lists only the mods whose cells show the text, whatever its case", async () => {
      renderSwitch({
        a: mod("a", "Alpha", true),
        b: mod("b", "Beta", true),
        c: mod("c", "Alphabet", true),
      });

      await searchFor("ALPHA");

      expect(names()).toEqual(["Alpha", "Alphabet"]);
    });

    it("searches the columns shown, not the hidden ones", async () => {
      renderSwitch({
        a: mod("a", "Alpha", true, { attributes: { name: "Alpha", author: "Gervig" } }),
        b: mod("b", "Beta", true),
        pack: collection("pack", "Starter Pack", ["b"]),
      });

      await searchFor("starter");
      expect(screen.getByText("modsTable::noResults")).toBeInTheDocument();

      await userEvent.clear(screen.getByRole("textbox", { name: "modsTable::toolbar::search" }));
      await userEvent.keyboard("gervig");
      expect(screen.getByText("modsTable::noResults")).toBeInTheDocument();
    });

    it("drops a group none of whose mods match", async () => {
      renderSwitch({
        a: mod("a", "Alpha", true),
        b: mod("b", "Beta", true),
        pack: collection("pack", "Starter Pack", ["b"]),
      });

      await showView("modsTable::views::collections");
      await searchFor("alpha");

      const treegrid = screen.getByRole("treegrid");
      expect(within(treegrid).queryByRole("button", { name: "Starter Pack" })).toBeNull();
      expect(
        bodyRows(treegrid)
          .filter((row) => row.getAttribute("aria-level") === "2")
          .map(cellText),
      ).toEqual(["Alpha"]);
    });

    // As a value worked out asynchronously settles with none of the hidden rows drawn.
    it("finds a mod by an extension's value once it's worked out", async () => {
      const resolvers: { [modId: string]: (value: string) => void } = {};
      mocks.registeredColumns = [
        {
          id: "compatibility",
          name: "Compatibility",
          placement: "table",
          isToggleable: true,
          isDefaultVisible: true,
          calc: (row: IModWithState) =>
            new Promise<string>((resolve) => {
              resolvers[row.id] = resolve;
            }),
          edit: {},
        },
      ];
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });

      await searchFor("broken");
      expect(screen.getByText("modsTable::noResults")).toBeInTheDocument();

      await act(async () => {
        resolvers.a("Works");
        resolvers.b("Broken");
      });

      expect(names()).toEqual(["Beta"]);
    });

    it("deselects a selected mod the search hides", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });

      const user = userEvent.setup();
      await user.click(screen.getByText("Alpha"));
      await user.keyboard("{Control>}");
      await user.click(screen.getByText("Beta"));
      await user.keyboard("{/Control}");
      expect(screen.getByRole("region", { name: "{{count}} selected" })).toBeInTheDocument();

      await searchFor("alpha");
      await userEvent.clear(screen.getByRole("textbox", { name: "modsTable::toolbar::search" }));

      expect(screen.queryByRole("region", { name: "{{count}} selected" })).toBeNull();
      const selected = bodyRows(screen.getByRole("grid")).filter(
        (row) => row.getAttribute("aria-selected") === "true",
      );
      expect(selected.map(cellText)).toEqual(["Alpha"]);
    });
  });

  describe("feedback", () => {
    // The test setup's window.api has no shell; this gives it one to watch.
    const openUrl = vi.fn();

    beforeEach(() => {
      openUrl.mockClear();
      (window as unknown as { api: Record<string, unknown> }).api.shell = { openUrl };
    });

    it("sits before the filter, the view options, the search and the Properties toggle", () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      const toolbar = screen.getByTestId("mods-table-view-options").closest('[role="toolbar"]')!;
      expect(
        within(toolbar as HTMLElement)
          .getAllByRole("button")
          .map((button) => button.getAttribute("data-testid")),
      ).toEqual([
        "mods-table-feedback",
        "mods-table-filter",
        "mods-table-view-options",
        "mods-table-search",
        "mod-properties-toggle",
      ]);
    });

    it("opens the feedback form in the browser", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await userEvent.click(
        screen.getByRole("button", { name: "modsTable::toolbar::giveFeedback" }),
      );

      expect(openUrl).toHaveBeenCalledTimes(1);
      expect(openUrl).toHaveBeenCalledWith(MODS_TABLE_FEEDBACK_URL);
    });
  });

  describe("Assign category", () => {
    const CATEGORIES = {
      "1": { name: "Gameplay", parentCategory: undefined, order: 0 },
    } as unknown as ICategoryDictionary;
    const MODS = { a: mod("a", "Alpha", true), b: mod("b", "Beta", true) };
    const ROW_ACTIONS = [
      { title: "Open in File Manager", action: vi.fn() },
      { title: "Refresh Content", action: vi.fn() },
    ];
    const items = () => screen.getAllByRole("menuitem").map((item) => item.textContent);
    const rowNamed = (name: string) => screen.getByText(name).closest<HTMLElement>('[role="row"]')!;

    it("sits with Properties in a row's menu, between its Open items and Refresh content", () => {
      renderSwitch(MODS, ROW_ACTIONS, { categories: CATEGORIES });

      fireEvent.contextMenu(rowNamed("Beta"));

      expect(items()).toEqual([
        "modsTable::actions::openInFileManager",
        "modsTable::actions::assignCategory",
        "modsTable::properties::open",
        "modsTable::actions::refreshContent",
      ]);
    });

    it("isn't offered while the game has no categories", () => {
      renderSwitch(MODS, ROW_ACTIONS);

      fireEvent.contextMenu(rowNamed("Beta"));

      expect(items()).not.toContain("modsTable::actions::assignCategory");
    });

    it("opens the game's categories from a row's menu", async () => {
      renderSwitch(MODS, ROW_ACTIONS, { categories: CATEGORIES });
      fireEvent.contextMenu(rowNamed("Beta"));

      await userEvent.click(
        screen.getByRole("menuitem", { name: "modsTable::actions::assignCategory" }),
      );

      expect(await screen.findByRole("menuitemradio", { name: "Gameplay" })).toBeInTheDocument();
    });

    it("is in the selection bar's menu, off the bar until the user pins it", async () => {
      renderSwitch(MODS, ROW_ACTIONS, { categories: CATEGORIES });
      const user = userEvent.setup();
      await user.click(rowNamed("Alpha"));
      await user.keyboard("{Control>}");
      await user.click(rowNamed("Beta"));
      await user.keyboard("{/Control}");
      const toolbar = within(screen.getByRole("region", { name: "{{count}} selected" })).getByRole(
        "toolbar",
      );

      expect(
        within(toolbar).queryByRole("button", { name: "modsTable::actions::assignCategory" }),
      ).toBeNull();
      await userEvent.click(within(toolbar).getByRole("button", { name: "More actions" }));
      expect(
        screen.getByRole("menuitem", { name: /^modsTable::actions::assignCategory\b/ }),
      ).toBeInTheDocument();
    });

    it("pinned from one row's … menu, is a button on every row that opens the categories", async () => {
      renderSwitch(MODS, ROW_ACTIONS, { categories: CATEGORIES });
      await hoverRow(rowNamed("Alpha"));
      await userEvent.click(
        within(rowNamed("Alpha")).getByRole("button", { name: "More actions" }),
      );
      // reached through its menu row, as the test `t` leaves every pin's label alike
      await userEvent.click(
        within(
          screen.getByRole("menuitem", { name: /^modsTable::actions::assignCategory\b/ }),
        ).getByRole("button"),
      );
      await userEvent.keyboard("{Escape}");

      await hoverRow(rowNamed("Beta"));
      await userEvent.click(
        within(rowNamed("Beta")).getByRole("button", {
          name: "modsTable::actions::assignCategory",
        }),
      );

      expect(await screen.findByRole("menuitemradio", { name: "Gameplay" })).toBeInTheDocument();
    });
  });

  describe("Properties", () => {
    const panel = () => screen.queryByTestId("mod-properties-panel");

    // By place, as the rows are listed by name: Alpha first, then Beta.
    const ALPHA = 0;
    const BETA = 1;
    const rowAt = (index: number) => bodyRows(screen.getByRole("grid"))[index];

    const toggle = () => screen.getByTestId("mod-properties-toggle");
    // A menu's Properties item, by its icon, as a menu's items carry no test ids.
    const openItems = () =>
      screen
        .getAllByRole("menuitem")
        .map((item) => item.querySelector('[data-symbol="dock_to_left"]') !== null);
    const openItem = () => screen.getAllByRole("menuitem")[openItems().indexOf(true)];
    // The panel's content goes once it's slid shut, which jsdom never animates.
    const slideShut = () => fireEvent.transitionEnd(screen.getByTestId("mod-properties-slot"));
    const toggleIcon = () => toggle().querySelector('[data-symbol="dock_to_left"]');

    it("opens on a double-click, showing that mod", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      expect(panel()).toBeNull();

      await userEvent.dblClick(rowAt(BETA));

      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Beta");
      expect(rowAt(BETA)).toHaveAttribute("aria-selected", "true");
    });

    it("opens from a row's menu, after its Open items", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Open in File Manager", action: vi.fn() },
        { title: "Refresh Content", action: vi.fn() },
      ]);

      fireEvent.contextMenu(rowAt(BETA));
      expect(openItems()).toEqual([false, true, false]);
      await userEvent.click(openItem());

      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Beta");
    });

    it("opens for the selection from its menu, counting the mods", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      const user = userEvent.setup();
      await user.click(rowAt(ALPHA));
      await user.keyboard("{Control>}");
      await user.click(rowAt(BETA));
      await user.keyboard("{/Control}");

      fireEvent.contextMenu(rowAt(ALPHA));
      await userEvent.click(openItem());

      expect(within(panel()!).getByTestId("mod-properties-count")).toBeInTheDocument();
    });

    const propertiesOpened = () =>
      mocks.emit.mock.calls.filter(
        ([, event]) => event?.eventName === "app_mods_table_properties_opened",
      );
    const opened = (via: string) => [
      "analytics-track-mixpanel-event",
      { eventName: "app_mods_table_properties_opened", properties: { via } },
    ];

    it("reports opening Properties from the row menu, offering no pin for it", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Open in File Manager", action: vi.fn() },
      ]);
      fireEvent.contextMenu(rowAt(BETA));
      mocks.emit.mockClear();

      await userEvent.click(openItem());

      expect(propertiesOpened()).toEqual([opened("row_menu")]);
    });

    it("doesn't report opening Properties from a menu while it's open", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, undefined, {
        propertiesOpen: true,
      });
      fireEvent.contextMenu(rowAt(BETA));
      mocks.emit.mockClear();

      await userEvent.click(openItem());

      expect(propertiesOpened()).toHaveLength(0);
    });

    it("offers no pin toggle for Properties in a menu, though its other items have one", () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, [
        { title: "Reinstall", action: vi.fn() },
      ]);

      fireEvent.contextMenu(rowAt(BETA));

      const others = screen.getAllByRole("menuitem").filter((item) => item !== openItem());
      expect(within(openItem()).queryByRole("button")).toBeNull();
      expect(others.some((item) => within(item).queryByRole("button") !== null)).toBe(true);
    });

    it("reports opening Properties from the selection menu", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      const user = userEvent.setup();
      await user.click(rowAt(ALPHA));
      await user.keyboard("{Control>}");
      await user.click(rowAt(BETA));
      await user.keyboard("{/Control}");
      fireEvent.contextMenu(rowAt(ALPHA));
      mocks.emit.mockClear();

      await userEvent.click(openItem());

      expect(propertiesOpened()).toEqual([opened("selection_menu")]);
    });

    it("reports opening Properties from the toolbar, but not closing it", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      mocks.emit.mockClear();

      await userEvent.click(toggle());
      await userEvent.click(toggle());

      expect(propertiesOpened()).toEqual([opened("toolbar")]);
    });

    it("reports opening Properties by double-click", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      mocks.emit.mockClear();

      await userEvent.dblClick(rowAt(BETA));

      expect(propertiesOpened()).toEqual([opened("double_click")]);
    });

    it("closes on a second double-click, reporting only the open", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      mocks.emit.mockClear();

      await userEvent.dblClick(rowAt(BETA));
      await userEvent.dblClick(rowAt(BETA));
      slideShut();

      expect(panel()).toBeNull();
      expect(propertiesOpened()).toEqual([opened("double_click")]);
    });

    it("closes on a double-click on another mod, like the classic table", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) });
      await userEvent.dblClick(rowAt(BETA));

      await userEvent.dblClick(rowAt(ALPHA));
      slideShut();

      expect(panel()).toBeNull();
      expect(rowAt(ALPHA)).toHaveAttribute("aria-selected", "true");
    });

    it("toggles from the toolbar, after the search", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      expect(toggleIcon()).toHaveStyle({ fontVariationSettings: '"FILL" 0' });

      await userEvent.click(toggle());
      expect(panel()).toBeInTheDocument();
      expect(within(panel()!).getByTestId("mod-properties-empty")).toBeInTheDocument();
      expect(toggleIcon()).toHaveStyle({ fontVariationSettings: '"FILL" 1' });

      await userEvent.click(toggle());
      // Still there as it slides shut.
      expect(panel()).toBeInTheDocument();
      slideShut();
      expect(panel()).toBeNull();
      expect(toggleIcon()).toHaveStyle({ fontVariationSettings: '"FILL" 0' });
    });

    it("closes from the toolbar's button, and stays closed", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, undefined, { propertiesOpen: true });

      await userEvent.click(toggle());
      slideShut();

      expect(panel()).toBeNull();
      await userEvent.click(rowAt(ALPHA));
      expect(panel()).toBeNull();
    });

    it("doesn't work out properties while the panel is closed", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });
      vi.mocked(useModProperties).mockClear();

      await userEvent.click(rowAt(ALPHA));
      expect(useModProperties).not.toHaveBeenCalled();

      await userEvent.click(toggle());
      expect(vi.mocked(useModProperties).mock.lastCall?.[0]).toHaveLength(1);
    });

    it("keeps the page when working out properties throws, showing a failure in the panel's place", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const broken = mod("a", "Alpha", true, {
          attributes: {
            name: "Alpha",
            get installerChoices(): never {
              throw new Error("unreadable choices");
            },
          },
        });
        renderSwitch({ a: broken });

        await userEvent.click(rowAt(ALPHA));
        await userEvent.click(toggle());

        expect(screen.getByRole("grid")).toBeInTheDocument();
        expect(screen.queryByTestId("mod-properties-panel")).toBeNull();
        expect(
          screen.getByTestId("mod-properties-slot").querySelector(".errorboundary"),
        ).not.toBeNull();
      } finally {
        consoleError.mockRestore();
      }
    });

    it("shows the next mod's properties after one mod's failed", async () => {
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const broken = mod("a", "Alpha", true, {
          attributes: {
            name: "Alpha",
            get installerChoices(): never {
              throw new Error("unreadable choices");
            },
          },
        });
        renderSwitch({ a: broken, b: mod("b", "Beta", true) }, undefined, {
          propertiesOpen: true,
        });
        await userEvent.click(rowAt(ALPHA));
        expect(panel()).toBeNull();

        await userEvent.click(rowAt(BETA));

        expect(within(panel()!).getByRole("heading")).toHaveTextContent("Beta");
      } finally {
        consoleError.mockRestore();
      }
    });

    it("shows no panel with the classic table, though it was left open", () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, undefined, {
        betaTable: false,
        propertiesOpen: true,
      });

      expect(panel()).toBeNull();
    });

    describe("an extension's field", () => {
      afterEach(() => {
        mocks.registeredColumns = [];
      });

      it("isn't drawn again when a mod that isn't selected changes", async () => {
        const renderer = vi.fn(() => <span>drawn</span>);
        mocks.registeredColumns = [
          {
            id: "rules",
            name: "Rules",
            placement: "detail",
            isVolatile: true,
            supportsMultiple: true,
            customRenderer: renderer,
          },
        ];
        const store = makeModsTableStore({ propertiesOpen: true });
        const props = { legacy: <div />, onSetModsEnabled: vi.fn() };
        const a = mod("a", "Alpha", true);
        const b = mod("b", "Beta", true);
        const view = (c: IModWithState) => (
          <Provider store={store}>
            <ModsTableSwitch {...props} mods={{ a, b, c }} />
          </Provider>
        );
        const { rerender } = render(view(mod("c", "Gamma", true)));
        const user = userEvent.setup();
        await user.click(rowAt(ALPHA));
        await user.keyboard("{Control>}");
        await user.click(rowAt(BETA));
        await user.keyboard("{/Control}");
        expect(renderer).toHaveBeenCalled();
        renderer.mockClear();

        rerender(view(mod("c", "Gamma", false)));

        expect(renderer).not.toHaveBeenCalled();
      });

      it("shows its controls' titles in the app's tooltip", async () => {
        mocks.registeredColumns = [
          {
            id: "rules",
            name: "Rules",
            placement: "detail",
            isVolatile: true,
            customRenderer: () => (
              <button title="Undecided" type="button">
                <svg />
              </button>
            ),
          },
        ];
        renderSwitch({ a: mod("a", "Alpha", true) }, undefined, { propertiesOpen: true });
        await userEvent.click(rowAt(ALPHA));
        // Extensions' fields end the Advanced tab.
        await userEvent.click(within(panel()!).getByRole("tab", { name: /advanced/i }));
        const control = within(panel()!).getByRole("button", { name: "Undecided" });

        await userEvent.hover(control);

        expect(await screen.findByRole("tooltip")).toHaveTextContent("Undecided");
        expect(control).not.toHaveAttribute("title");
      });
    });

    it("drops a mod that's removed while it's shown", async () => {
      const store = makeModsTableStore({ propertiesOpen: true });
      const props = { legacy: <div />, onSetModsEnabled: vi.fn() };
      const { rerender } = render(
        <Provider store={store}>
          <ModsTableSwitch
            {...props}
            mods={{ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }}
          />
        </Provider>,
      );
      await userEvent.click(rowAt(BETA));
      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Beta");

      rerender(
        <Provider store={store}>
          <ModsTableSwitch {...props} mods={{ a: mod("a", "Alpha", true) }} />
        </Provider>,
      );

      expect(within(panel()!).getByTestId("mod-properties-empty")).toBeInTheDocument();
    });

    it("shows the new value when a selected mod changes", async () => {
      const store = makeModsTableStore({ propertiesOpen: true });
      const props = { legacy: <div />, onSetModsEnabled: vi.fn() };
      const view = (alpha: IModWithState) => (
        <Provider store={store}>
          <ModsTableSwitch {...props} mods={{ a: alpha, b: mod("b", "Beta", true) }} />
        </Provider>
      );
      const { rerender } = render(view(mod("a", "Alpha", true)));
      await userEvent.click(rowAt(ALPHA));
      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Alpha");

      rerender(view(mod("a", "Alpha renamed", true)));

      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Alpha renamed");
    });

    it("follows the selection to different mods", async () => {
      renderSwitch({ a: mod("a", "Alpha", true), b: mod("b", "Beta", true) }, undefined, {
        propertiesOpen: true,
      });
      await userEvent.click(rowAt(ALPHA));
      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Alpha");

      await userEvent.click(rowAt(BETA));

      expect(within(panel()!).getByRole("heading")).toHaveTextContent("Beta");
    });
  });

  describe("version", () => {
    it("switches a mod to another of its versions from its row", async () => {
      const onSelectVersion = vi.fn();
      const current = mod("a", "Alpha", true, { attributes: { name: "Alpha", version: "2.0" } });
      const older = mod("a1", "Alpha", false, { attributes: { name: "Alpha", version: "1.0" } });
      render(
        <Provider store={makeModsTableStore()}>
          <ModsTableSwitch
            alternatives={{ a: [current, older] }}
            legacy={<div />}
            mods={{ a: current }}
            onSelectVersion={onSelectVersion}
            onSetModsEnabled={vi.fn()}
          />
        </Provider>,
      );

      await userEvent.click(screen.getByTestId("mod-version-picker"));
      await userEvent.click(screen.getByRole("menuitemradio", { name: /^1\.0 / }));

      expect(onSelectVersion).toHaveBeenCalledWith("a", "a1");
    });

    // Through the table's own Remove, so a version already being removed isn't removed again.
    it("removes one of a mod's versions from its row through the table's Remove", async () => {
      mocks.removeMods.mockClear();
      const current = mod("a", "Alpha", true, { attributes: { name: "Alpha", version: "2.0" } });
      const older = mod("a1", "Alpha", false, { attributes: { name: "Alpha", version: "1.0" } });
      render(
        <Provider store={makeModsTableStore()}>
          <ModsTableSwitch
            alternatives={{ a: [current, older] }}
            legacy={<div />}
            mods={{ a: current }}
            onSetModsEnabled={vi.fn()}
          />
        </Provider>,
      );

      await userEvent.click(screen.getByTestId("mod-version-picker"));
      // The row's only button is its remove control.
      await userEvent.click(
        within(screen.getByRole("menuitemradio", { name: /^1\.0 / })).getByRole("button"),
      );

      expect(mocks.removeMods).toHaveBeenCalledWith(["a1"]);
    });
  });

  it("shows a mod's card on hovering its thumbnail", async () => {
    renderSwitch({
      a: mod("a", "Alpha", true, {
        attributes: { name: "Alpha", modName: "Alpha Page", shortDescription: "Does things." },
      }),
    });

    const thumbnail = document.querySelector(".nxm-image-mod")!.parentElement!;
    await userEvent.hover(thumbnail);

    const card = await screen.findByRole("tooltip");
    expect(card).toHaveTextContent("Alpha Page");
    expect(card).toHaveTextContent("Does things.");
  });

  describe("a collection's card", () => {
    const withSummary = () => ({
      b: mod("b", "Beta", false),
      x: mod("x", "Xenon", true, {
        type: "collection",
        attributes: { name: "Xenon", shortDescription: "A starter pack." },
        rules: [{ type: "requires", reference: { id: "b" } }],
      }),
    });

    it("shows on hovering its cover on its group's row", async () => {
      renderSwitch(withSummary());
      await showView("modsTable::views::collections");

      await userEvent.hover(document.querySelector(".nxm-image-collection")!.parentElement!);

      const card = await screen.findByRole("tooltip");
      expect(card.querySelector(".nxm-hover-card-collection")).not.toBeNull();
      expect(card).toHaveTextContent("A starter pack.");
    });
  });

  describe("a collection's group heading", () => {
    const withCollection = () => ({
      a: mod("a", "Alpha", true),
      b: mod("b", "Beta", false),
      x: collection("x", "Xenon", ["b"]),
    });
    const groupRowOf = (name: string) =>
      screen.getByRole("button", { name }).closest('[role="row"]') as HTMLElement;
    const menuItems = () => screen.getAllByRole("menuitem").map((item) => item.textContent);

    const rowActions = (): ITableRowAction[] => [
      { title: "Reinstall", action: vi.fn() },
      { title: "Check for Update", action: vi.fn() },
    ];
    const installed = { mods: { x: {} } };
    const collectionItems = [
      "modsTable::collectionGroup::view",
      "modsTable::actions::checkForUpdates",
      "modsTable::collectionGroup::remove",
    ];

    it("offers only the collection's actions, after folding and selecting", async () => {
      renderSwitch(withCollection(), rowActions(), installed);
      await showView("modsTable::views::collections");

      fireEvent.contextMenu(groupRowOf("Xenon"));

      expect(menuItems()).toEqual([
        "Collapse",
        "Collapse all",
        "Select all in group",
        ...collectionItems,
      ]);
    });

    it("removes the collection as its page does", async () => {
      const reinstall = vi.fn();
      renderSwitch(withCollection(), [{ title: "Reinstall", action: reinstall }]);
      await showView("modsTable::views::collections");

      fireEvent.contextMenu(groupRowOf("Xenon"));
      await userEvent.click(
        screen.getByRole("menuitem", { name: "modsTable::collectionGroup::remove" }),
      );

      expect(mocks.emit).toHaveBeenCalledWith("remove-collection", "x");
      expect(reinstall).not.toHaveBeenCalled();
    });

    it("opens the collection's page from View collection", async () => {
      renderSwitch(withCollection());
      await showView("modsTable::views::collections");

      fireEvent.contextMenu(groupRowOf("Xenon"));
      await userEvent.click(
        screen.getByRole("menuitem", { name: "modsTable::collectionGroup::view" }),
      );

      expect(mocks.emit).toHaveBeenCalledWith("view-collection", "x");
    });

    it("offers exactly the context menu's items from the heading's …", async () => {
      renderSwitch(withCollection(), rowActions(), installed);
      await showView("modsTable::views::collections");

      fireEvent.contextMenu(groupRowOf("Xenon"));
      const contextItems = menuItems();
      await userEvent.keyboard("{Escape}");

      await userEvent.click(
        within(groupRowOf("Xenon")).getByRole("button", { name: "More actions" }),
      );

      expect(menuItems()).toEqual(contextItems);
      expect(contextItems).toEqual([
        "Collapse",
        "Collapse all",
        "Select all in group",
        ...collectionItems,
      ]);
    });

    it("collapses the group from the heading's …", async () => {
      renderSwitch(withCollection(), rowActions(), installed);
      await showView("modsTable::views::collections");

      await userEvent.click(
        within(groupRowOf("Xenon")).getByRole("button", { name: "More actions" }),
      );
      await userEvent.click(screen.getByRole("menuitem", { name: "Collapse" }));

      expect(screen.getByRole("button", { name: "Xenon" })).toHaveAttribute(
        "aria-expanded",
        "false",
      );
    });

    describe("reports to the group toolbar", () => {
      const sent = () =>
        mocks.emit.mock.calls
          .filter(
            ([channel, event]) =>
              channel === "analytics-track-mixpanel-event" &&
              event.eventName === "app_toolbar_action_clicked",
          )
          .map(([, event]) => event.properties);

      beforeEach(() => {
        mocks.emit.mockReset();
      });

      it("an action from the heading's …, as overflow", async () => {
        renderSwitch(withCollection());
        await showView("modsTable::views::collections");

        await userEvent.click(
          within(groupRowOf("Xenon")).getByRole("button", { name: "More actions" }),
        );
        await userEvent.click(
          screen.getByRole("menuitem", { name: "modsTable::collectionGroup::remove" }),
        );

        expect(sent()).toEqual([
          expect.objectContaining({
            toolbar: "mods-table-group-collection",
            surface: "overflow",
            action: "remove-collection",
          }),
        ]);
      });

      it("an action from the heading's context menu, as menu", async () => {
        renderSwitch(withCollection());
        await showView("modsTable::views::collections");

        fireEvent.contextMenu(groupRowOf("Xenon"));
        await userEvent.click(
          screen.getByRole("menuitem", { name: "modsTable::collectionGroup::remove" }),
        );

        expect(sent()).toEqual([
          expect.objectContaining({
            toolbar: "mods-table-group-collection",
            surface: "menu",
            action: "remove-collection",
          }),
        ]);
      });

      it("a built-in item from either, with the state it moves to", async () => {
        renderSwitch(withCollection());
        await showView("modsTable::views::collections");

        await userEvent.click(
          within(groupRowOf("Xenon")).getByRole("button", { name: "More actions" }),
        );
        await userEvent.click(screen.getByRole("menuitem", { name: "Collapse" }));
        fireEvent.contextMenu(groupRowOf("Xenon"));
        await userEvent.click(screen.getByRole("menuitem", { name: "Expand" }));

        expect(sent()).toEqual([
          {
            toolbar: "mods-table-group-collection",
            surface: "overflow",
            action: "collapse",
            expanded: false,
          },
          {
            toolbar: "mods-table-group-collection",
            surface: "menu",
            action: "collapse",
            expanded: true,
          },
        ]);
      });

      it("View collection, by its id", async () => {
        renderSwitch(withCollection());
        await showView("modsTable::views::collections");

        fireEvent.contextMenu(groupRowOf("Xenon"));
        await userEvent.click(
          screen.getByRole("menuitem", { name: "modsTable::collectionGroup::view" }),
        );

        expect(sent()).toEqual([
          expect.objectContaining({
            toolbar: "mods-table-group-collection",
            surface: "menu",
            action: "view-collection",
          }),
        ]);
      });
    });

    it("gives the no-collection group only the built-in items, from either", async () => {
      renderSwitch(withCollection(), [{ title: "Remove", action: vi.fn() }]);
      await showView("modsTable::views::collections");

      fireEvent.contextMenu(groupRowOf("modsTable::groups::noCollection"));
      expect(menuItems()).toEqual(["Collapse", "Collapse all", "Select all in group"]);
      await userEvent.keyboard("{Escape}");

      await userEvent.click(
        within(groupRowOf("modsTable::groups::noCollection")).getByRole("button", {
          name: "More actions",
        }),
      );
      expect(menuItems()).toEqual(["Collapse", "Collapse all", "Select all in group"]);
    });
  });

  describe("a row's context menu", () => {
    it("changes the row's pins from its pin toggles", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Reinstall", action: vi.fn() }]);
      const pins = () =>
        within(screen.getByRole("menu", { name: "modsTable::rowActions::menu" }))
          .getAllByRole("button", { name: /the row/ })
          .map((pin) => pin.getAttribute("aria-label"));

      fireEvent.contextMenu(screen.getByText("Alpha"));
      const before = pins();
      await userEvent.click(
        within(screen.getByRole("menu", { name: "modsTable::rowActions::menu" })).getAllByRole(
          "button",
          {
            name: /the row/,
          },
        )[0],
      );

      expect(pins()[0]).not.toBe(before[0]);
    });

    it("opens the row's own menu, as its … has it, its pins for the row", () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Reinstall", action: vi.fn() }]);

      fireEvent.contextMenu(screen.getByText("Alpha"));

      const menu = screen.getByRole("menu", { name: "modsTable::rowActions::menu" });
      expect(
        within(menu).getByRole("menuitem", { name: /^modsTable::actions::reinstall\b/ }),
      ).toBeInTheDocument();
      expect(within(menu).getAllByRole("button", { name: /the row/ }).length).toBeGreaterThan(0);
    });
  });

  // End to end through the real toolbars and table, so a component missing its tracking shows.
  describe("tracking", () => {
    /** The properties of each analytics event sent with this name, in order. */
    const sent = (eventName: string) =>
      mocks.emit.mock.calls
        .filter(
          ([channel, event]) =>
            channel === "analytics-track-mixpanel-event" && event.eventName === eventName,
        )
        .map(([, event]) => event.properties);

    const rowOf = (name: string) =>
      screen.getAllByRole("row").find((row) => within(row).queryByText(name) !== null)!;

    beforeEach(() => {
      mocks.emit.mockReset();
      (window as unknown as { api: Record<string, unknown> }).api.shell = { openUrl: vi.fn() };
    });

    it("reports the feedback button from the table's own toolbar", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await userEvent.click(
        screen.getByRole("button", { name: "modsTable::toolbar::giveFeedback" }),
      );

      expect(sent("app_toolbar_action_clicked")).toEqual([
        expect.objectContaining({ action: "feedback", toolbar: "mods-table", surface: "bar" }),
      ]);
    });

    it("reports a row's action from its … menu, as the row toolbar's overflow", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Reinstall", action: vi.fn() }]);

      await hoverRow(rowOf("Alpha"));
      await userEvent.click(within(rowOf("Alpha")).getByRole("button", { name: "More actions" }));
      await userEvent.click(
        screen.getByRole("menuitem", { name: "modsTable::actions::reinstall" }),
      );

      expect(sent("app_toolbar_action_clicked")).toEqual([
        expect.objectContaining({
          action: "Reinstall",
          toolbar: "mods-table-row",
          surface: "overflow",
        }),
      ]);
    });

    it("reports a row's action from its right-click menu", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Reinstall", action: vi.fn() }]);

      fireEvent.contextMenu(rowOf("Alpha"), { clientX: 10, clientY: 10 });
      await userEvent.click(
        screen.getByRole("menuitem", { name: "modsTable::actions::reinstall" }),
      );

      expect(sent("app_toolbar_action_clicked")).toEqual([
        expect.objectContaining({
          action: "Reinstall",
          toolbar: "mods-table-row",
          surface: "menu",
        }),
      ]);
    });

    it("reports a right-click menu opening on a row", () => {
      renderSwitch({ a: mod("a", "Alpha", true) }, [{ title: "Remove", action: vi.fn() }]);

      fireEvent.contextMenu(rowOf("Alpha"), { clientX: 10, clientY: 10 });

      expect(sent("app_mods_table_menu_opened")).toEqual([{ target: "row", via: "pointer" }]);
    });

    it("reports picking another view, and changing its grouping", async () => {
      renderSwitch({ b: mod("b", "Beta", true), pack: collection("pack", "Starter Pack", ["b"]) });

      // Collections keeps to its own grouping, so the grouping changes in All mods first.
      await groupBy("modsTable::columns::author");
      await showView("modsTable::views::collections");

      expect(sent("app_mods_table_view_selected")).toEqual([{ view: "collections" }]);
      expect(sent("app_mods_table_grouping_changed")).toHaveLength(1);
    });

    it("reports a search once as it starts, without the text", async () => {
      renderSwitch({ a: mod("a", "Alpha", true) });

      await userEvent.click(screen.getByRole("button", { name: "modsTable::toolbar::search" }));
      await userEvent.keyboard("alp");

      expect(sent("app_mods_table_searched")).toEqual([{}]);
    });
  });
});
