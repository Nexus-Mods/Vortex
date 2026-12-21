import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH } from "@vortex/shared";
import { UserCanceled } from "@vortex/shared/errors";
import type { ISupportBundleSendInput, ISupportBundleSendResult } from "@vortex/shared/ipc";
import React from "react";
import { Provider } from "react-redux";
import type { Store } from "redux";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { settleTransitions } from "@/test-utils/transitions";

import type { IState } from "../../../types/IState";
import type { ISupportBundle } from "../util/prepareSupportBundle";
import { SUPPORT_DISCORD_URL, SUPPORT_FORUM_URL, SupportBundleDialog } from "./SupportBundleDialog";

const { prepareMock } = vi.hoisted(() => ({ prepareMock: vi.fn() }));

vi.mock("../util/prepareSupportBundle", () => ({ prepareSupportBundle: prepareMock }));

const ARCHIVE_PATH = "C:\\temp\\support_bundles\\vortex-support-2026-09-21.zip";

interface IDeferred {
  resolve: (bundle: ISupportBundle) => void;
  reject: (err: unknown) => void;
}

let deferred: IDeferred;
let capturedSignal: AbortSignal | undefined;
let cleanupMock: Mock<() => Promise<void>>;

const fakeStore = {
  getState: () => ({ persistent: {} }),
  subscribe: () => () => {},
  dispatch: vi.fn(),
} as unknown as Store<IState>;

const shell = () =>
  (
    window as unknown as {
      api: {
        shell: { showItemInFolder: ReturnType<typeof vi.fn>; openUrl: ReturnType<typeof vi.fn> };
      };
    }
  ).api.shell;

const renderDialog = (onHide: () => void, visible = true) =>
  render(
    <Provider store={fakeStore}>
      <SupportBundleDialog visible={visible} onHide={onHide} />
    </Provider>,
  );

/** Hands the pending build its result and lets the resulting state update settle. */
const resolveBuild = async () => {
  await act(async () => {
    deferred.resolve({ archivePath: ARCHIVE_PATH, cleanup: cleanupMock });
  });
};

const rejectBuild = async (err: unknown) => {
  await act(async () => {
    deferred.reject(err);
  });
};

beforeEach(() => {
  vi.clearAllMocks();
  capturedSignal = undefined;
  cleanupMock = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);

  prepareMock.mockImplementation(
    (_store: unknown, options?: { signal?: AbortSignal }) =>
      new Promise<ISupportBundle>((resolve, reject) => {
        capturedSignal = options?.signal;
        deferred = { resolve, reject };
      }),
  );

  (window as unknown as { api: Record<string, unknown> }).api.shell = {
    showItemInFolder: vi.fn(),
    openUrl: vi.fn(),
    openFile: vi.fn(),
  };

  // Upload off, as in a stable build, so the dialog is the one these tests were written for.
  (window as unknown as { api: Record<string, unknown> }).api.supportBundle = {
    isUploadAvailable: vi.fn<() => Promise<boolean>>().mockResolvedValue(false),
    send: vi.fn<(input: ISupportBundleSendInput) => Promise<ISupportBundleSendResult>>(),
  };
});

describe("SupportBundleDialog", () => {
  it("renders nothing and builds nothing while hidden", () => {
    renderDialog(vi.fn(), false);

    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(prepareMock).not.toHaveBeenCalled();
  });

  it("shows the status line and disables Open while preparing", async () => {
    renderDialog(vi.fn());

    expect(prepareMock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("support-bundle-status")).toBeInTheDocument();
    expect(screen.getByTestId("support-bundle-open")).toBeDisabled();

    await settleTransitions();
  });

  it("opens the forum and Discord links in the system browser", async () => {
    renderDialog(vi.fn());

    await userEvent.click(screen.getByTestId("support-bundle-link-forums"));
    await userEvent.click(screen.getByTestId("support-bundle-link-discord"));

    expect(shell().openUrl).toHaveBeenNthCalledWith(1, SUPPORT_FORUM_URL);
    expect(shell().openUrl).toHaveBeenNthCalledWith(2, SUPPORT_DISCORD_URL);
  });

  it("reveals the archive without deleting it when Open is clicked", async () => {
    renderDialog(vi.fn());
    await resolveBuild();

    const open = screen.getByTestId("support-bundle-open");
    expect(open).toBeEnabled();
    expect(screen.queryByTestId("support-bundle-status")).not.toBeInTheDocument();

    await userEvent.click(open);

    expect(shell().showItemInFolder).toHaveBeenCalledWith(ARCHIVE_PATH);
    expect(cleanupMock).not.toHaveBeenCalled();
  });

  it("keeps the archive when the dialog is closed after Open", async () => {
    const onHide = vi.fn();
    renderDialog(onHide);
    await resolveBuild();

    await userEvent.click(screen.getByTestId("support-bundle-open"));
    await userEvent.click(screen.getByTestId("support-bundle-cancel"));

    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));
    expect(cleanupMock).not.toHaveBeenCalled();
  });

  it("keeps a second bundle after Open just like the first", async () => {
    const onHide = vi.fn();
    const { rerender } = renderDialog(onHide);
    await resolveBuild();
    await userEvent.click(screen.getByTestId("support-bundle-open"));
    await userEvent.click(screen.getByTestId("support-bundle-cancel"));
    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));

    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={false} onHide={onHide} />
      </Provider>,
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={true} onHide={onHide} />
      </Provider>,
    );
    expect(prepareMock).toHaveBeenCalledTimes(2);
    expect(await screen.findByTestId("support-bundle-open")).toBeDisabled();

    await resolveBuild();
    await userEvent.click(screen.getByTestId("support-bundle-open"));
    expect(shell().showItemInFolder).toHaveBeenCalledTimes(2);

    await userEvent.click(screen.getByTestId("support-bundle-cancel"));
    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(2));

    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={false} onHide={onHide} />
      </Provider>,
    );
    expect(cleanupMock).not.toHaveBeenCalled();

    await settleTransitions();
  });

  it("keeps the archive when closed after it is ready without opening it", async () => {
    const onHide = vi.fn();
    const { rerender } = renderDialog(onHide);
    await resolveBuild();

    await userEvent.click(screen.getByTestId("support-bundle-cancel"));
    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));

    // the effect cleanup runs once the parent actually hides the dialog
    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={false} onHide={onHide} />
      </Provider>,
    );

    expect(cleanupMock).not.toHaveBeenCalled();
    expect(shell().showItemInFolder).not.toHaveBeenCalled();

    await settleTransitions();
  });

  it("keeps the archive when dismissed by Escape after it is ready", async () => {
    const onHide = vi.fn();
    const { rerender } = renderDialog(onHide);
    await resolveBuild();

    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));

    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={false} onHide={onHide} />
      </Provider>,
    );

    expect(cleanupMock).not.toHaveBeenCalled();

    await settleTransitions();
  });

  it("aborts the build when cancelled while preparing", async () => {
    const onHide = vi.fn();
    const { rerender } = renderDialog(onHide);

    await userEvent.click(screen.getByTestId("support-bundle-cancel"));
    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));

    // Cancel only asks the parent to hide; the abort happens once it does
    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={false} onHide={onHide} />
      </Provider>,
    );

    expect(capturedSignal?.aborted).toBe(true);

    await settleTransitions();
  });

  it("hides on Escape", async () => {
    const onHide = vi.fn();
    renderDialog(onHide);

    await userEvent.keyboard("{Escape}");

    await waitFor(() => expect(onHide).toHaveBeenCalledTimes(1));
  });

  it("aborts the build when it is hidden mid-build", async () => {
    const { rerender } = renderDialog(vi.fn());

    rerender(
      <Provider store={fakeStore}>
        <SupportBundleDialog visible={false} onHide={vi.fn()} />
      </Provider>,
    );

    expect(capturedSignal?.aborted).toBe(true);

    await settleTransitions();
  });

  it("reports a failure and rebuilds on Try again", async () => {
    renderDialog(vi.fn());
    await rejectBuild(new Error("7z exited with code 2"));

    expect(screen.getByTestId("support-bundle-error")).toBeInTheDocument();
    expect(screen.queryByTestId("support-bundle-open")).not.toBeInTheDocument();

    await userEvent.click(screen.getByTestId("support-bundle-retry"));

    expect(prepareMock).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("support-bundle-status")).toBeInTheDocument();
  });

  it("stays quiet when the build reports it was cancelled", async () => {
    renderDialog(vi.fn());
    await rejectBuild(new UserCanceled());

    expect(screen.queryByTestId("support-bundle-error")).not.toBeInTheDocument();
  });
});

const USER = { name: "someuser", userId: 12345 };
const REFERENCE = "VTX-7K3Q-9DMP";

const loggedInStore = {
  getState: () => ({ persistent: { nexus: { userInfo: USER } } }),
  subscribe: () => () => {},
  dispatch: vi.fn<(action: unknown) => unknown>(),
} as unknown as Store<IState>;

/** Renders the dialog open and waits for main to say this build may upload. */
const renderUploadDialog = async (store: Store<IState> = loggedInStore) => {
  render(
    <Provider store={store}>
      <SupportBundleDialog visible={true} onHide={vi.fn<() => void>()} />
    </Provider>,
  );
  return screen.findByTestId("support-bundle-send");
};

/** Builds the bundle, writes a description and presses Send. */
const sendReport = async () => {
  await renderUploadDialog();
  await resolveBuild();
  await userEvent.type(screen.getByTestId("support-bundle-message"), "it broke");
  await userEvent.click(screen.getByTestId("support-bundle-send"));
};

describe("SupportBundleDialog with upload available", () => {
  let sendMock: Mock<(input: ISupportBundleSendInput) => Promise<ISupportBundleSendResult>>;
  let writeTextMock: Mock<(text: string) => Promise<void>>;

  beforeEach(() => {
    sendMock = vi.fn<(input: ISupportBundleSendInput) => Promise<ISupportBundleSendResult>>();
    writeTextMock = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    const api = (window as unknown as { api: Record<string, unknown> }).api;
    api.supportBundle = {
      isUploadAvailable: vi.fn<() => Promise<boolean>>().mockResolvedValue(true),
      send: sendMock,
    };
    api.clipboard = { writeText: writeTextMock };
  });

  it("enables Send only once the bundle is ready and a description is written", async () => {
    sendMock.mockResolvedValue({ reference: REFERENCE, eventId: "event" });
    const send = await renderUploadDialog();
    expect(send).toBeDisabled();

    await resolveBuild();
    expect(send).toBeDisabled();

    const message = screen.getByTestId("support-bundle-message");
    await userEvent.type(message, "   ");
    expect(send).toBeDisabled();

    await userEvent.type(message, "it broke ");
    expect(send).toBeEnabled();

    await userEvent.click(send);

    expect(sendMock).toHaveBeenCalledWith({
      archivePath: ARCHIVE_PATH,
      message: "it broke",
      nexusUsername: USER.name,
      nexusUserId: USER.userId,
    });
    expect(await screen.findByTestId("support-bundle-sent")).toBeInTheDocument();
  });

  it("asks a logged-out user to log in and keeps the description and Send disabled", async () => {
    const send = await renderUploadDialog(fakeStore);
    await resolveBuild();

    const message = screen.getByTestId("support-bundle-message");
    expect(message).toBeDisabled();
    expect(message).toHaveAccessibleDescription();
    expect(send).toBeDisabled();
  });

  it("stops the description at the length limit", async () => {
    await renderUploadDialog();

    const message = screen.getByTestId("support-bundle-message");
    expect(message).toHaveAttribute("maxLength", String(SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH));

    await userEvent.click(message);
    await userEvent.paste("x".repeat(SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH + 20));

    expect(message).toHaveValue("x".repeat(SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH));
  });

  it("gives a logged-in user no login hint", async () => {
    await renderUploadDialog();

    const message = screen.getByTestId("support-bundle-message");
    expect(message).toBeEnabled();
    expect(message).not.toHaveAccessibleDescription();
  });

  it("shows the reference once sent, and Copy puts it on the clipboard", async () => {
    sendMock.mockResolvedValue({ reference: REFERENCE, eventId: "event" });
    await sendReport();

    expect(await screen.findByTestId("support-bundle-reference")).toHaveTextContent(REFERENCE);
    expect(screen.getByTestId("support-bundle-message")).toBeDisabled();
    expect(screen.getByTestId("support-bundle-send")).toBeDisabled();

    await userEvent.click(screen.getByTestId("support-bundle-copy-reference"));

    expect(writeTextMock).toHaveBeenCalledWith(REFERENCE);
  });

  it("shows the error when sending fails and lets the user send again", async () => {
    sendMock.mockRejectedValue(new Error("network down"));
    await sendReport();

    expect(await screen.findByTestId("support-bundle-send-error")).toBeInTheDocument();
    expect(screen.queryByTestId("support-bundle-sent")).not.toBeInTheDocument();
    expect(screen.getByTestId("support-bundle-send")).toBeEnabled();
  });
});
