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

// It draws rows only once they scroll into view, which never happens in the test document.
vi.mock("@nexusmods/vortex-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  VisibilityProxy: ({ content }: { content: () => React.ReactNode }) => content(),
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
    overrideEditorOpen: boolean;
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
    overrideEditorOpen={false}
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

// "a" overwrites a file of "b", so the editor draws a row with a "1 conflicting file" popover.
const renderWithConflict = (
  overrideEditorOpen: boolean,
  onClose: () => void,
  onOverrideDialog: () => void,
) => (
  <Editor
    gameId={VortexGameId("skyrimse")}
    modIds={["a"]}
    conflicts={{ a: [{ otherMod: { id: "b" }, files: ["/game/shared.esp"], suggestion: null }] }}
    mods={{
      ...mods,
      b: {
        id: "b",
        state: "installed",
        type: "",
        installationPath: "b",
        attributes: { name: "Mod B" },
      },
    }}
    modRules={[]}
    discovery={{ path: "/game" }}
    pathTool={{ relative: () => "shared.esp" }}
    overrideEditorOpen={overrideEditorOpen}
    onClose={onClose}
    onAddRule={() => undefined}
    onOverrideDialog={onOverrideDialog}
    onBatchDispatch={() => undefined}
  />
);

const editIndividualFiles = async (user: ReturnType<typeof userEvent.setup>) => {
  await screen.findByRole("dialog", { name: "Mod A" });
  await user.click(screen.getByText(/conflicting file/));
  await user.click(await screen.findByText("Edit individual files"));
};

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

  it("stays open under the override editor it opens", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    const onOverrideDialog = vi.fn<() => void>();
    render(renderWithConflict(false, onClose, onOverrideDialog));

    await editIndividualFiles(user);

    expect(onOverrideDialog).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("goes back to the override editor when that's open underneath", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn<() => void>();
    const onOverrideDialog = vi.fn<() => void>();
    render(renderWithConflict(true, onClose, onOverrideDialog));

    await editIndividualFiles(user);

    expect(onOverrideDialog).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
