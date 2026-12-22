import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type { IStarterInfo } from "@/util/StarterInfo";

import { RemoveToolDialog } from "./RemoveToolDialog";

const skse = { id: "skse64", name: "Skyrim Script Extender 64" } as IStarterInfo;

const renderDialog = (tool: IStarterInfo | undefined) => {
  const onCancel = vi.fn();
  const onConfirm = vi.fn();

  render(<RemoveToolDialog tool={tool} onCancel={onCancel} onConfirm={onConfirm} />);

  return { onCancel, onConfirm };
};

describe("RemoveToolDialog", () => {
  it("stays closed when no tool is being removed", () => {
    renderDialog(undefined);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("removes the tool when the user confirms", async () => {
    const { onCancel, onConfirm } = renderDialog(skse);

    await userEvent.click(await screen.findByTestId("remove-tool-confirm"));

    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("keeps the tool when the user cancels", async () => {
    const { onCancel, onConfirm } = renderDialog(skse);

    await userEvent.click(await screen.findByTestId("remove-tool-cancel"));

    expect(onCancel).toHaveBeenCalledOnce();
    expect(onConfirm).not.toHaveBeenCalled();
  });
});
