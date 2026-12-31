import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ModalPanel, ModalWrapper } from "@/ui/components/modal/Modal";

import { BootstrapModal } from "./BootstrapModal";

let overlays: HTMLElement;

beforeEach(() => {
  // As in the app, the legacy modal mounts into its own host. react-bootstrap hides the other
  // children of that host from screen readers, which would hide the new modal if it were the body.
  overlays = document.createElement("div");
  document.body.appendChild(overlays);
});

afterEach(() => {
  // This hook runs before testing-library's own cleanup (after-hooks run last-registered first),
  // so unmount here, while the host is still attached.
  cleanup();
  overlays.remove();
});

// react-bootstrap reads keyCode, which user-event leaves out, so Escape is sent as Chromium sends it.
const pressEscape = (element: Element) =>
  fireEvent.keyDown(element, { key: "Escape", code: "Escape", keyCode: 27 });

// A dialog asking for input is drawn by the new modal, so it can open over a legacy one, as
// "Add Group" opens over the plugin group editor. Each traps focus, so they must not fight.
describe("BootstrapModal", () => {
  const NameModal = ({ onClose = () => undefined }: { onClose?: () => void }) => {
    const inputRef = React.useRef<HTMLInputElement>(null);
    const [name, setName] = React.useState("");

    return (
      <ModalWrapper initialFocusRef={inputRef} isOpen onClose={onClose}>
        <ModalPanel title="Add Group">
          <input ref={inputRef} value={name} onChange={(event) => setName(event.target.value)} />
        </ModalPanel>
      </ModalWrapper>
    );
  };

  // The legacy modal, with "Add Group" open over it or not.
  const GroupEditor = ({
    isAddingGroup,
    onHide,
  }: {
    isAddingGroup: boolean;
    onHide: () => void;
  }) => (
    <>
      <BootstrapModal container={overlays} show={true} onHide={onHide}>
        <button data-testid="inside" />
      </BootstrapModal>
      {isAddingGroup && <NameModal />}
    </>
  );

  it("keeps focus inside itself while nothing is open over it", () => {
    render(
      <>
        <button data-testid="outside" />
        <BootstrapModal container={overlays} show={true} onHide={() => undefined}>
          <button data-testid="inside" />
        </BootstrapModal>
      </>,
    );

    screen.getByTestId("outside").focus();

    expect(overlays).toContainElement(document.activeElement as HTMLElement);
  });

  it("closes on Escape while nothing is open over it", () => {
    const onHide = vi.fn();
    render(<GroupEditor isAddingGroup={false} onHide={onHide} />);

    pressEscape(screen.getByTestId("inside"));

    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it("lets the user type into a new modal opened over it", async () => {
    const user = userEvent.setup();
    render(<GroupEditor isAddingGroup onHide={() => undefined} />);

    const input = await screen.findByRole("textbox");
    await waitFor(() => expect(input).toHaveFocus());
    await user.type(input, "Weapons");

    expect(input).toHaveValue("Weapons");
  });

  it("stays open when Escape is pressed in a new modal opened over it", async () => {
    const onHide = vi.fn();
    const { rerender } = render(<GroupEditor isAddingGroup={false} onHide={onHide} />);

    // Opened afterwards, as "Add Group" is opened from the group editor.
    rerender(<GroupEditor isAddingGroup onHide={onHide} />);

    const input = await screen.findByRole("textbox");
    await waitFor(() => expect(input).toHaveFocus());
    pressEscape(input);

    expect(onHide).not.toHaveBeenCalled();
  });

  it("closes on Escape, leaving the new modal under it open, when opened over a new modal", async () => {
    const onHide = vi.fn();
    const onNameClose = vi.fn();
    const { rerender } = render(<NameModal onClose={onNameClose} />);
    await waitFor(() => expect(screen.getByRole("textbox")).toHaveFocus());

    // Opened afterwards, as a legacy dialog can be opened from a new one.
    rerender(
      <>
        <NameModal onClose={onNameClose} />
        <BootstrapModal container={overlays} show={true} onHide={onHide}>
          <button data-testid="inside" />
        </BootstrapModal>
      </>,
    );

    pressEscape(screen.getByTestId("inside"));

    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onNameClose).not.toHaveBeenCalled();
  });

  it("stays open while Escape is held down to close a new modal over it", async () => {
    const onHide = vi.fn();

    const GroupEditorWithAddGroup = () => {
      const [isAddingGroup, setIsAddingGroup] = React.useState(false);

      return (
        <>
          <BootstrapModal container={overlays} show={true} onHide={onHide}>
            <button data-testid="add-group" onClick={() => setIsAddingGroup(true)} />
          </BootstrapModal>
          {isAddingGroup && <NameModal onClose={() => setIsAddingGroup(false)} />}
        </>
      );
    };

    render(<GroupEditorWithAddGroup />);
    fireEvent.click(screen.getByTestId("add-group"));

    const input = await screen.findByRole("textbox");
    await waitFor(() => expect(input).toHaveFocus());

    pressEscape(input);
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());

    // The auto-repeat keydowns of the same press.
    fireEvent.keyDown(document.body, { key: "Escape", code: "Escape", keyCode: 27, repeat: true });

    expect(onHide).not.toHaveBeenCalled();

    // A fresh press closes it as before.
    pressEscape(document.body);

    expect(onHide).toHaveBeenCalledTimes(1);
  });
});
