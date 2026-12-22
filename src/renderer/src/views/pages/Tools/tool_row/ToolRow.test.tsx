import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IStarterInfo } from "@/util/StarterInfo";

import { ToolRow } from "./ToolRow";

const skse = { id: "skse64", name: "Skyrim Script Extender 64", isGame: false } as IStarterInfo;

const renderRow = (isBuiltIn: boolean) => {
  const onRemove = vi.fn();

  render(
    <ToolRow
      counter={1}
      isBuiltIn={isBuiltIn}
      isPinned={false}
      isPrimary={false}
      isRunning={false}
      isValid={true}
      starter={skse}
      onEdit={vi.fn()}
      onRemove={onRemove}
      onRun={vi.fn()}
      onSetPrimary={vi.fn()}
      onTogglePin={vi.fn()}
    />,
  );

  return { onRemove };
};

describe("ToolRow", () => {
  it("offers to remove a built-in tool rather than delete it", async () => {
    const { onRemove } = renderRow(true);

    await userEvent.click(screen.getByTestId("tool-row-menu"));

    expect(screen.queryByTestId("tool-row-delete")).not.toBeInTheDocument();
    await userEvent.click(await screen.findByTestId("tool-row-remove"));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(skse);
  });

  it("offers to delete a tool the user added", async () => {
    const { onRemove } = renderRow(false);

    await userEvent.click(screen.getByTestId("tool-row-menu"));

    expect(screen.queryByTestId("tool-row-remove")).not.toBeInTheDocument();
    await userEvent.click(await screen.findByTestId("tool-row-delete"));
    expect(onRemove).toHaveBeenCalledExactlyOnceWith(skse);
  });
});
