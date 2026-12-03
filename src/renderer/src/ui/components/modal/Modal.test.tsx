import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { useRef, useState } from "react";
import { OverlayTrigger, Popover } from "react-bootstrap";
import { describe, it, expect, vi } from "vitest";

import { settleTransitions } from "@/test-utils/transitions";

import { Modal, ModalPanel, ModalWrapper } from "./Modal";

// --- Helpers ---

const renderComponent = (props: Partial<React.ComponentProps<typeof Modal>> = {}) => {
  const onClose = vi.fn();

  render(
    <Modal isOpen={true} size="md" onClose={onClose} {...props}>
      {props.children ?? "Body content"}
    </Modal>,
  );

  return { onClose };
};

// --- Tests ---

describe("Modal", () => {
  it("does not render its content when closed", () => {
    renderComponent({ isOpen: false });
    expect(screen.queryByText("Body content")).not.toBeInTheDocument();
  });

  it("renders the title and children when open", async () => {
    renderComponent({ title: "My title" });
    expect(screen.getByText("My title")).toBeInTheDocument();
    expect(screen.getByText("Body content")).toBeInTheDocument();

    await settleTransitions();
  });

  it("applies the size modifier class", async () => {
    renderComponent({ size: "lg" });
    expect(document.querySelector(".nxm-modal")).toHaveClass("nxm-modal-lg");

    await settleTransitions();
  });

  it("renders a close button by default that calls onClose", async () => {
    const { onClose } = renderComponent({ title: "My title" });
    const close = document.querySelector(".nxm-modal-close");
    expect(close).toBeInTheDocument();
    await userEvent.click(close as Element);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("hides the close button when showCloseButton is false", async () => {
    renderComponent({ showCloseButton: false, title: "My title" });
    expect(document.querySelector(".nxm-modal-close")).not.toBeInTheDocument();

    await settleTransitions();
  });

  it("calls onClose when Escape is pressed", async () => {
    const { onClose } = renderComponent();

    await userEvent.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe("ModalWrapper without onClose", () => {
  const AnswerOnly = () => {
    const answerRef = useRef<HTMLButtonElement>(null);

    return (
      <ModalWrapper initialFocusRef={answerRef} isOpen>
        <ModalPanel showCloseButton={false}>
          <button data-testid="answer" ref={answerRef}>
            Answer
          </button>
        </ModalPanel>
      </ModalWrapper>
    );
  };

  it("stays open and keeps focus on its button when Escape is pressed", async () => {
    render(<AnswerOnly />);
    const answer = screen.getByTestId("answer");
    await waitFor(() => expect(answer).toHaveFocus());

    await userEvent.keyboard("{Escape}");

    expect(answer).toBeInTheDocument();
    expect(answer).toHaveFocus();
  });

  // The nested modal is a React child, so its keys bubble through this one's handler, though
  // Headless UI renders it outside this one in the DOM.
  const WithNestedModal = () => {
    const [nestedOpen, setNestedOpen] = useState(false);

    return (
      <ModalWrapper isOpen>
        <ModalPanel showCloseButton={false}>
          <button data-testid="open-nested" onClick={() => setNestedOpen(true)}>
            Open
          </button>

          <Modal isOpen={nestedOpen} title="Nested" onClose={() => setNestedOpen(false)}>
            <button data-testid="nested">Nested</button>
          </Modal>
        </ModalPanel>
      </ModalWrapper>
    );
  };

  it("lets a closable modal opened inside it close on Escape", async () => {
    const user = userEvent.setup();
    render(<WithNestedModal />);
    await user.click(screen.getByTestId("open-nested"));
    const nested = await screen.findByTestId("nested");
    await waitFor(() =>
      expect(nested.closest("[role=dialog]")).toContainElement(
        document.activeElement as HTMLElement,
      ),
    );

    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByTestId("nested")).not.toBeInTheDocument());
    expect(screen.getByTestId("open-nested")).toBeInTheDocument();
  });
});

describe("ModalPanel clicks", () => {
  const WithPopover = () => (
    <ModalWrapper isOpen>
      <ModalPanel passClicksToDocument showCloseButton={false}>
        <OverlayTrigger
          animation={false}
          overlay={<Popover id="files">a.esp</Popover>}
          placement="right"
          rootClose
          trigger="click"
        >
          <button data-testid="files">Files</button>
        </OverlayTrigger>
        <button data-testid="elsewhere">Elsewhere</button>
      </ModalPanel>
    </ModalWrapper>
  );

  it("closes a legacy popover on a click elsewhere in the panel", async () => {
    const user = userEvent.setup();
    render(<WithPopover />);
    await user.click(screen.getByTestId("files"));
    expect(await screen.findByText("a.esp")).toBeInTheDocument();

    await user.click(screen.getByTestId("elsewhere"));

    await waitFor(() => expect(screen.queryByText("a.esp")).not.toBeInTheDocument());
  });

  it("closes a legacy popover when its own link is clicked again", async () => {
    const user = userEvent.setup();
    render(<WithPopover />);
    await user.click(screen.getByTestId("files"));
    expect(await screen.findByText("a.esp")).toBeInTheDocument();

    await user.click(screen.getByTestId("files"));

    await waitFor(() => expect(screen.queryByText("a.esp")).not.toBeInTheDocument());
  });

  it("doesn't pass a click inside up to the React parent the modal is rendered in", async () => {
    const onParentClick = vi.fn<() => void>();
    render(
      <div onClick={onParentClick}>
        <ModalWrapper isOpen>
          <ModalPanel passClicksToDocument showCloseButton={false}>
            <button data-testid="inside">Inside</button>
          </ModalPanel>
        </ModalWrapper>
      </div>,
    );

    await userEvent.click(screen.getByTestId("inside"));

    expect(onParentClick).not.toHaveBeenCalled();
  });

  it("keeps a click that a handler inside stopped from reaching the document", async () => {
    const onDocumentClick = vi.fn<() => void>();
    document.addEventListener("click", onDocumentClick);
    render(
      <ModalWrapper isOpen>
        <ModalPanel passClicksToDocument showCloseButton={false}>
          <button data-testid="stops" onClick={(event) => event.stopPropagation()}>
            Stops
          </button>
        </ModalPanel>
      </ModalWrapper>,
    );

    await userEvent.click(screen.getByTestId("stops"));
    document.removeEventListener("click", onDocumentClick);

    expect(onDocumentClick).not.toHaveBeenCalled();
  });

  it("keeps clicks from the document unless the panel passes them on", async () => {
    const onDocumentClick = vi.fn<() => void>();
    document.addEventListener("click", onDocumentClick);
    render(
      <ModalWrapper isOpen>
        <ModalPanel showCloseButton={false}>
          <button data-testid="inside">Inside</button>
        </ModalPanel>
      </ModalWrapper>,
    );

    await userEvent.click(screen.getByTestId("inside"));
    document.removeEventListener("click", onDocumentClick);

    expect(onDocumentClick).not.toHaveBeenCalled();
  });
});
