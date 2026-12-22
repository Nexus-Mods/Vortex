import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IStarterInfo } from "@/util/StarterInfo";

import { AddToolMenu } from "./AddToolMenu";

const tool = (id: string, name: string) => ({ id, name }) as IStarterInfo;

const renderMenu = (hiddenTools: IStarterInfo[]) => {
  const onAddNew = vi.fn();
  const onRestore = vi.fn();

  render(<AddToolMenu hiddenTools={hiddenTools} onAddNew={onAddNew} onRestore={onRestore} />);

  return { onAddNew, onRestore };
};

describe("AddToolMenu", () => {
  it("adds a new tool straight away when no built-in tool was removed", async () => {
    const { onAddNew } = renderMenu([]);

    await userEvent.click(screen.getByTestId("add-tool-button"));

    expect(onAddNew).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("add-tool-new")).not.toBeInTheDocument();
  });

  it("restores the removed built-in tool the user picks", async () => {
    const skse = tool("skse64", "Skyrim Script Extender 64");
    const { onAddNew, onRestore } = renderMenu([skse, tool("fnis", "FNIS")]);

    await userEvent.click(screen.getByTestId("add-tool-button"));
    await userEvent.click(await screen.findByTestId("add-tool-restore-skse64"));

    expect(onRestore).toHaveBeenCalledExactlyOnceWith(skse);
    expect(onAddNew).not.toHaveBeenCalled();
  });

  it("still offers a new tool when built-in tools were removed", async () => {
    const { onAddNew, onRestore } = renderMenu([tool("fnis", "FNIS")]);

    await userEvent.click(screen.getByTestId("add-tool-button"));
    await userEvent.click(await screen.findByTestId("add-tool-new"));

    expect(onAddNew).toHaveBeenCalledOnce();
    expect(onRestore).not.toHaveBeenCalled();
  });
});
