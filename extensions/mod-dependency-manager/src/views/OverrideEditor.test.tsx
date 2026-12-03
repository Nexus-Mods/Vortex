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
) => (
  <BareOverrideEditor
    gameId={VortexGameId("skyrimse")}
    modId="a"
    conflicts={[conflict]}
    mods={mods}
    profile={{ modState: {} }}
    installPath="/mods"
    discovery={{ path: "/game" }}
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
      {renderOverrideEditor(onCloseOverrides)}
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

    // Past the link, Cancel and the disabled Save, and round again.
    await user.keyboard("{Tab}{Tab}{Tab}{Tab}");
    expect(hasFocus(dialog)).toBe(true);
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

  it("closes itself before opening the conflict editor", async () => {
    const user = userEvent.setup();
    const calls: string[] = [];
    render(
      renderOverrideEditor(
        () => calls.push("close"),
        () => calls.push("conflicts"),
      ),
    );
    await screen.findByRole("dialog", { name: "Mod A" });

    await user.click(screen.getByText("create mod rules"));

    expect(calls).toEqual(["close", "conflicts"]);
  });

  it("uses a smaller dialog for the unresolved conflicts message", async () => {
    render(renderOverrideEditor(vi.fn<() => void>()));

    const dialog = await screen.findByRole("dialog", { name: "Mod A" });

    expect(dialog.classList.contains("nxm-modal-md")).toBe(true);
  });
});
