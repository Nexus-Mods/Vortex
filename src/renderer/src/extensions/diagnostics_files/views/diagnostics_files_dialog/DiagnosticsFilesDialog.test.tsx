import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React, { type ComponentType, useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { loadVortexLogs } from "@/extensions/diagnostics_files/util/loadVortexLogs";
import { ModalPanel, ModalWrapper } from "@/ui/components/modal/Modal";

import DiagnosticsFilesDialog from "./DiagnosticsFilesDialog";

// Render the bare dialog: no store or i18n instance to set up.
vi.mock("@/controls/ComponentEx", async (importOriginal) => {
  const identity = () => (component: unknown) => component;
  return {
    ...(await importOriginal<object>()),
    connect: identity,
    translate: identity,
  };
});

// The spinner's icon set would load after the test is torn down.
vi.mock("@/controls/Spinner", () => ({ default: () => null }));

// Unless a test says otherwise, the logs can't be read, so the dialog shows an error over itself.
vi.mock("@/extensions/diagnostics_files/util/loadVortexLogs", () => ({
  loadVortexLogs: vi.fn(() => Promise.reject(new Error("EACCES"))),
}));

// Escape as Chromium sends it, keyCode included, which user-event leaves out. A react-bootstrap
// dialog reads keyCode, so this would close one sitting behind the error.
const pressEscape = (element: Element) =>
  fireEvent.keyDown(element, { key: "Escape", code: "Escape", keyCode: 27 });

// The bare class, with the props its store and i18n wrappers would pass.
const Dialog = DiagnosticsFilesDialog as unknown as ComponentType<{
  language: string;
  t: (text: string) => string;
  visible: boolean;
  onHide: () => void;
  onShowError: (message: string) => void;
}>;

// The dialog, with the error it reports drawn over it by the new modal, as ModalLayer draws any
// dialog. Like ModalLayer's, the error ignores Escape and clicks outside: only its buttons answer
// it. In the app this error waits behind a notification's "More", but a dialog raised in the
// background while the logs are open stacks the same way.
const DialogWithErrors = ({ visible, onHide }: { visible: boolean; onHide: () => void }) => {
  const [error, setError] = useState<string>();

  return (
    <>
      <Dialog
        language="en"
        t={(text) => text}
        visible={visible}
        onHide={onHide}
        onShowError={setError}
      />
      {error !== undefined && (
        <ModalWrapper isOpen>
          <ModalPanel showCloseButton={false} title={error}>
            <button data-testid="error-report">Report</button>
            <button data-testid="error-close" onClick={() => setError(undefined)}>
              Close
            </button>
          </ModalPanel>
        </ModalWrapper>
      )}
    </>
  );
};

// The error takes focus once it opens: the new modal focuses itself, not a button in it.
const errorOpened = async () => {
  const report = await screen.findByTestId("error-report");
  const error = report.closest("[role=dialog]");
  await waitFor(() => expect(error).toContainElement(document.activeElement as HTMLElement));
  return report;
};

// The dialog loads the logs when it is shown, as when "View Logs" is clicked.
const openDialog = (onHide: () => void = () => undefined) => {
  const { rerender } = render(<DialogWithErrors visible={false} onHide={onHide} />);
  rerender(<DialogWithErrors visible onHide={onHide} />);
};

describe("DiagnosticsFilesDialog", () => {
  it("leaves focus to an error opened over it", async () => {
    const user = userEvent.setup();
    openDialog();

    const report = await errorOpened();

    await user.tab();
    expect(report).toHaveFocus();

    await user.tab();
    expect(screen.getByTestId("error-close")).toHaveFocus();
  });

  it("stays open when Escape is pressed in an error opened over it", async () => {
    const onHide = vi.fn();
    openDialog(onHide);

    const report = await errorOpened();
    pressEscape(document.activeElement as HTMLElement);

    expect(report).toBeInTheDocument();
    expect(onHide).not.toHaveBeenCalled();
  });

  it("shows the load error once the logs fail to load", async () => {
    openDialog();

    expect(await screen.findByText("An error occurred loading Vortex logs.")).toBeInTheDocument();
  });

  it("highlights the session the user picks", async () => {
    const session = (day: number) => ({
      from: new Date(2026, 0, day, 10),
      to: new Date(2026, 0, day, 11),
      logs: [{ lineno: 1, time: "10:00", text: `day ${day}`, type: "info" as const }],
    });
    vi.mocked(loadVortexLogs).mockResolvedValueOnce([session(1), session(2)]);
    const user = userEvent.setup();
    openDialog();

    const sessions = await screen.findAllByText(/^From/, { selector: "span" });
    const picked = sessions[1].closest(".list-group-item") as HTMLElement;
    await user.click(picked);

    expect(picked).toHaveClass("active");
    expect(screen.getByText("day 1")).toBeInTheDocument();
  });
});
