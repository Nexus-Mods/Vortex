import { type types, VortexGameId } from "@nexusmods/vortex-api";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentType } from "react";
import { describe, expect, it, vi } from "vitest";

import ConflictEditor from "./ConflictEditor";
import OverrideEditor from "./OverrideEditor";

// Render the bare editors: no store to set up. Their props are passed in below.
vi.mock("react-redux", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  connect: () => (component: unknown) => component,
}));

// The conflict editor's info icon loads its font set into an `#icon-sets` element the test
// document lacks.
vi.mock("../../../../src/renderer/src/controls/Icon", () => ({ default: () => null }));

// Escape on whatever has focus, as Chromium sends it: keyCode included, which user-event leaves
// out. A react-bootstrap dialog reads keyCode.
const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
    code: "Escape",
    keyCode: 27,
  });

const mod = (id: string, name: string): types.IMod => ({
  id,
  state: "installed",
  type: "",
  installationPath: id,
  attributes: { name },
});

const mods = { a: mod("a", "Mod A"), b: mod("b", "Mod B") };

// "a" overwrites a file of "b" and there's no rule between them yet, so the override editor asks
// for mod rules first, with a link back to the conflict editor.
const conflict = { otherMod: { id: "b" }, files: ["shared.esp"], suggestion: null };

// The bare classes, with the props their stores would pass.
const BareConflictEditor = ConflictEditor as unknown as ComponentType<{
  gameId: VortexGameId;
  modIds: string[];
  conflicts: object;
  mods: typeof mods;
  modRules: [];
  discovery: object;
  pathTool: object;
  onClose: () => void;
  onAddRule: () => void;
  onOverrideDialog: () => void;
  onBatchDispatch: () => void;
}>;

const BareOverrideEditor = OverrideEditor as unknown as ComponentType<{
  gameId: VortexGameId;
  modId: string;
  conflicts: (typeof conflict)[];
  mods: typeof mods;
  profile: object;
  installPath: string;
  discovery: object;
  conflictEditorOpen: boolean;
  localState: { modRules: [] };
  pathTool: object;
  onSetFileOverrides: () => void;
  toRelPath: () => string;
  onClose: () => void;
  onConflictDialog: () => void;
}>;

const renderOverrideEditor = (
  onClose: () => void,
  onConflictDialog: () => void = () => undefined,
  conflictEditorOpen = false,
) => (
  <BareOverrideEditor
    gameId={VortexGameId("skyrimse")}
    modId="a"
    conflicts={[conflict]}
    mods={mods}
    profile={{ modState: {} }}
    installPath="/mods"
    discovery={{ path: "/game" }}
    conflictEditorOpen={conflictEditorOpen}
    localState={{ modRules: [] }}
    pathTool={{}}
    onSetFileOverrides={() => undefined}
    toRelPath={() => ""}
    onClose={onClose}
    onConflictDialog={onConflictDialog}
  />
);

// The override editor, opened from the conflict editor, which stays open underneath it. The
// conflict editor is open for both mods, so it's named "Multiple" and the override editor is the
// only dialog named "Mod A".
const renderOverConflictEditor = (onCloseConflicts: () => void, onCloseOverrides: () => void) =>
  render(
    <>
      <BareConflictEditor
        gameId={VortexGameId("skyrimse")}
        modIds={["a", "b"]}
        conflicts={{ a: [conflict] }}
        mods={mods}
        modRules={[]}
        discovery={{}}
        pathTool={{}}
        onClose={onCloseConflicts}
        onAddRule={() => undefined}
        onOverrideDialog={() => undefined}
        onBatchDispatch={() => undefined}
      />
      {renderOverrideEditor(onCloseOverrides, () => undefined, true)}
    </>,
  );

// While it's open over the conflict editor, the override editor is the only dialog that isn't inert.
const overrideDialog = () => screen.findByRole("dialog", { name: "Mod A" });

const hasFocus = (element: HTMLElement) => element.contains(document.activeElement);

describe("OverrideEditor", () => {
  it("names the dialog after the mod", async () => {
    render(renderOverrideEditor(vi.fn<() => void>()));

    expect((await screen.findByRole("dialog", { name: "Mod A" })).isConnected).toBe(true);
  });

  it("keeps focus when opened over the conflict editor", async () => {
    const user = userEvent.setup();
    renderOverConflictEditor(vi.fn<() => void>(), vi.fn<() => void>());
    const dialog = await overrideDialog();
    await waitFor(() => expect(hasFocus(dialog)).toBe(true));

    // The link has no href and Save is disabled, so Cancel is the only tab stop.
    const cancel = screen.getByTestId("override-editor-cancel");
    await user.tab();
    expect(document.activeElement).toBe(cancel);
    await user.tab();
    expect(document.activeElement).toBe(cancel);
  });

  it("leaves both editors open on Escape", async () => {
    const onCloseConflicts = vi.fn<() => void>();
    const onCloseOverrides = vi.fn<() => void>();
    renderOverConflictEditor(onCloseConflicts, onCloseOverrides);
    const dialog = await overrideDialog();
    await waitFor(() => expect(hasFocus(dialog)).toBe(true));

    pressEscape();

    expect(hasFocus(dialog)).toBe(true);
    expect(screen.getAllByRole("dialog", { hidden: true })).toHaveLength(2);
    expect(onCloseConflicts).not.toHaveBeenCalled();
    expect(onCloseOverrides).not.toHaveBeenCalled();
  });

  it("makes Save the primary action and Cancel secondary", async () => {
    render(renderOverrideEditor(vi.fn<() => void>()));
    await screen.findByRole("dialog", { name: "Mod A" });

    const save = screen.getByTestId("override-editor-save");
    const cancel = screen.getByTestId("override-editor-cancel");
    expect(save.classList.contains("nxm-button-primary")).toBe(true);
    expect(cancel.classList.contains("nxm-button-neutral")).toBe(true);
    expect(cancel.classList.contains("nxm-button-moderate")).toBe(true);
  });

  it("stays open under the conflict editor it opens", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    const onConflictDialog = vi.fn<() => void>();
    render(renderOverrideEditor(onClose, onConflictDialog));
    await screen.findByRole("dialog", { name: "Mod A" });

    await user.click(screen.getByText("create mod rules"));

    expect(onConflictDialog).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes back to the conflict editor when that's open underneath", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    const onConflictDialog = vi.fn<() => void>();
    render(renderOverrideEditor(onClose, onConflictDialog, true));
    await screen.findByRole("dialog", { name: "Mod A" });

    await user.click(screen.getByText("create mod rules"));

    expect(onClose).toHaveBeenCalledOnce();
    expect(onConflictDialog).not.toHaveBeenCalled();
  });
});
