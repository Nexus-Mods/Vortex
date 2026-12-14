import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IMod } from "@/extensions/mod_management/types/IMod";
import type { IModWithState } from "@/extensions/mod_management/types/IModProps";
import {
  type CollectionMemberships,
  NO_COLLECTION,
} from "@/extensions/mod_management/util/mods_table_filters/modsTableFilters";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";

import { ModsTableCollectionMenu } from "./ModsTableCollectionMenu";

const mod = (id: string, overrides: Partial<IModWithState> = {}) =>
  ({ id, state: "installed", attributes: {}, ...overrides }) as IModWithState;

const collection = (id: string, name: string) =>
  mod(id, { type: "collection", attributes: { name } });

const GATE = collection("gate", "Gate to Sovngarde");
const DRAFT = collection("draft", "A draft in the workshop");
const EMPTY = collection("empty", "Nothing in it yet");

const MODS = {
  gate: GATE,
  draft: DRAFT,
  empty: EMPTY,
  both: mod("both"),
  gateOnly: mod("gateOnly"),
  loose: mod("loose"),
};

const MEMBERSHIPS: CollectionMemberships = {
  both: [GATE as IMod, DRAFT as IMod],
  gateOnly: [GATE as IMod],
};

interface IRenderMenuOptions {
  /** The ids ticked. */
  collection?: string[];
  /** The game's mods, its collections among them. */
  mods?: { [id: string]: IModWithState };
  /** The collections each mod belongs to. */
  memberships?: CollectionMemberships;
}

/** Opens the menu in a popover, as the toolbar does. */
const renderMenu = async ({
  collection: ticked = [],
  mods = MODS,
  memberships = MEMBERSHIPS,
}: IRenderMenuOptions = {}) => {
  const onChange = vi.fn<(collection: string[]) => void>();
  render(
    <Popover>
      <PopoverButton>Open</PopoverButton>

      <PopoverPanel>
        {() => (
          <ModsTableCollectionMenu
            collection={ticked}
            memberships={memberships}
            mods={mods}
            onChange={onChange}
            onSelect={vi.fn<() => void>()}
          />
        )}
      </PopoverPanel>
    </Popover>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Open" }));

  return { onChange };
};

const ROW = "mods-table-collection-";

/** The id of the one row for ticked collections no longer there. */
const GONE_ROW = ":gone";

/** The rows' collection ids, in order. */
const rowIds = () =>
  [...document.querySelectorAll(`[role^="menuitem"][data-testid^="${ROW}"]`)].map((row) =>
    row.getAttribute("data-testid")?.slice(ROW.length),
  );

describe("ModsTableCollectionMenu", () => {
  it("lists the game's collections by name, with Not in a collection first", async () => {
    await renderMenu();

    expect(rowIds()).toEqual([NO_COLLECTION, "draft", "gate", "empty"]);
  });

  it("counts the mods in each collection, and those in none", async () => {
    await renderMenu();

    expect(screen.getByTestId(`${ROW}${NO_COLLECTION}`).textContent).toMatch(/1$/);
    expect(screen.getByTestId(`${ROW}gate`).textContent).toMatch(/2$/);
    expect(screen.getByTestId(`${ROW}draft`).textContent).toMatch(/1$/);
    expect(screen.getByTestId(`${ROW}empty`).textContent).toMatch(/0$/);
  });

  it("leaves Not in a collection out while every mod is in one", async () => {
    await renderMenu({ mods: { gate: GATE, gateOnly: MODS.gateOnly } });

    expect(rowIds()).toEqual(["gate"]);
  });

  it("keeps Not in a collection while it's ticked", async () => {
    await renderMenu({
      mods: { gate: GATE, gateOnly: MODS.gateOnly },
      collection: [NO_COLLECTION],
    });

    expect(rowIds()).toContain(NO_COLLECTION);
  });

  it("keeps ticked collections no longer there as one row, which unticks them all", async () => {
    const { onChange } = await renderMenu({ collection: ["gate", "removed", "deleted"] });

    expect(rowIds().filter((id) => id === GONE_ROW)).toHaveLength(1);

    await userEvent.click(screen.getByTestId(`${ROW}${GONE_ROW}`));

    expect(onChange).toHaveBeenLastCalledWith(["gate"]);
  });

  it("says there are no collections when the game has none", async () => {
    await renderMenu({ mods: { loose: MODS.loose }, memberships: {} });

    expect(rowIds()).toEqual([]);
    expect(screen.getByRole("status")).toBeInTheDocument();
  });

  it("ticks a collection", async () => {
    const { onChange } = await renderMenu({ collection: [NO_COLLECTION] });

    await userEvent.click(screen.getByTestId(`${ROW}gate`));

    expect(onChange).toHaveBeenLastCalledWith([NO_COLLECTION, "gate"]);
  });
});
