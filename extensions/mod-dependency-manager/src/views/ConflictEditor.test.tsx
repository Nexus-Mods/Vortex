import { ModalPanel, ModalWrapper, type types, VortexGameId } from "@nexusmods/vortex-api";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentType } from "react";
import { describe, expect, it, vi } from "vitest";

import ConflictEditor from "./ConflictEditor";

// Render the bare editor: no store to set up. Its props are passed in below.
vi.mock("react-redux", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  connect: () => (component: unknown) => component,
}));

// The info icon loads its font set into an `#icon-sets` element the test document lacks.
vi.mock("../../../../src/renderer/src/controls/Icon", () => ({ default: () => null }));

// Escape on whatever has focus, as Chromium sends it: keyCode included, which user-event leaves
// out. A react-bootstrap dialog reads keyCode.
const pressEscape = () =>
  fireEvent.keyDown(document.activeElement ?? document.body, {
    key: "Escape",
    code: "Escape",
    keyCode: 27,
  });

const mods: { [modId: string]: types.IMod } = {
  a: {
    id: "a",
    state: "installed",
    type: "",
    installationPath: "a",
    attributes: { name: "Mod A" },
  },
};

interface IEditorProps {
  modIds: string[] | undefined;
  onClose: () => void;
}

// The bare class, with the props its store would pass. No mod conflicts with "a", so the editor
// draws its frame and buttons without any rows.
const Editor = ConflictEditor as unknown as ComponentType<
  IEditorProps & {
    gameId: VortexGameId;
    conflicts: object;
    mods: typeof mods;
    modRules: [];
    discovery: object;
    pathTool: object;
    onAddRule: () => void;
    onOverrideDialog: () => void;
    onBatchDispatch: () => void;
  }
>;

const renderEditor = ({ modIds, onClose }: IEditorProps) => (
  <Editor
    gameId={VortexGameId("skyrimse")}
    modIds={modIds}
    conflicts={{ a: [] }}
    mods={mods}
    modRules={[]}
    discovery={{}}
    pathTool={{}}
    onClose={onClose}
    onAddRule={() => undefined}
    onOverrideDialog={() => undefined}
    onBatchDispatch={() => undefined}
  />
);

// A question asked over the editor, as ModalLayer draws one: it ignores Escape and clicks outside.
const Question = () => (
  <ModalWrapper isOpen>
    <ModalPanel showCloseButton={false} title="Remove the rule?">
      <button data-testid="question-yes">Yes</button>
      <button data-testid="question-no">No</button>
    </ModalPanel>
  </ModalWrapper>
);

// `hidden`: while a question is open over the editor, the editor is inert, so it's left out of the
// accessibility tree.
const editorDialog = () => screen.getByRole("dialog", { name: "Mod A", hidden: true });

const hasFocus = (element: HTMLElement) => element.contains(document.activeElement);

// A secondary action, next to the primary one, as docs/frontend.md's "Modal buttons" has it.
const isSecondary = (button: HTMLElement) =>
  button.classList.contains("nxm-button-moderate") &&
  button.classList.contains("nxm-button-neutral");

const isPrimary = (button: HTMLElement) =>
  button.classList.contains("nxm-button-strong") && button.classList.contains("nxm-button-primary");

describe("ConflictEditor", () => {
  it("names the dialog after the mod", async () => {
    render(renderEditor({ modIds: ["a"], onClose: vi.fn<() => void>() }));

    expect((await screen.findByRole("dialog", { name: "Mod A" })).isConnected).toBe(true);
  });

  it("keeps focus in a question opened over it", async () => {
    const user = userEvent.setup();
    render(
      <>
        {renderEditor({ modIds: ["a"], onClose: vi.fn<() => void>() })}
        <Question />
      </>,
    );
    const question = screen.getByRole("dialog", { name: "Remove the rule?" });
    await waitFor(() => expect(hasFocus(question)).toBe(true));

    await user.tab();
    expect(document.activeElement).toBe(screen.getByTestId("question-yes"));
    await user.tab();
    expect(document.activeElement).toBe(screen.getByTestId("question-no"));
  });

  it("leaves both open when Escape is pressed in a question over it", async () => {
    const onClose = vi.fn<() => void>();
    render(
      <>
        {renderEditor({ modIds: ["a"], onClose })}
        <Question />
      </>,
    );
    const question = screen.getByRole("dialog", { name: "Remove the rule?" });
    await waitFor(() => expect(hasFocus(question)).toBe(true));

    pressEscape();

    expect(hasFocus(question)).toBe(true);
    expect(editorDialog().isConnected).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("stays open on Escape", async () => {
    const onClose = vi.fn<() => void>();
    render(renderEditor({ modIds: ["a"], onClose }));
    await waitFor(() => expect(hasFocus(editorDialog())).toBe(true));

    pressEscape();

    expect(editorDialog().isConnected).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("takes focus again when closed and reopened", async () => {
    const onClose = vi.fn<() => void>();
    const { rerender } = render(renderEditor({ modIds: ["a"], onClose }));

    rerender(renderEditor({ modIds: undefined, onClose }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    rerender(renderEditor({ modIds: ["a"], onClose }));
    await waitFor(() => expect(hasFocus(editorDialog())).toBe(true));
  });

  it("makes Save the primary action and every other button secondary", async () => {
    render(renderEditor({ modIds: ["a"], onClose: vi.fn<() => void>() }));
    await screen.findByRole("dialog", { name: "Mod A" });

    expect(isPrimary(screen.getByTestId("conflict-editor-save"))).toBe(true);
    for (const id of ["cancel", "clear-rules", "use-suggestions", "hide-resolved"]) {
      expect(isSecondary(screen.getByTestId(`conflict-editor-${id}`))).toBe(true);
    }
  });

  it("turns off Clear Rules and Use Suggestions, saying why, while resolved rules are hidden", async () => {
    const user = userEvent.setup();
    render(renderEditor({ modIds: ["a"], onClose: vi.fn<() => void>() }));
    await screen.findByRole("dialog", { name: "Mod A" });

    await user.click(screen.getByTestId("conflict-editor-hide-resolved"));
    const clearRules = screen.getByTestId("conflict-editor-clear-rules");
    expect(clearRules.getAttribute("aria-disabled")).toBe("true");
    expect(
      screen.getByTestId("conflict-editor-use-suggestions").getAttribute("aria-disabled"),
    ).toBe("true");

    // Off, but still hoverable, so it can say why. A click would ask a question through the api,
    // which this bare editor doesn't have, so it would throw.
    await user.hover(clearRules);
    expect((await screen.findByRole("tooltip")).isConnected).toBe(true);
    await user.click(clearRules);
  });
});
