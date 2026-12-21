import { act, renderHook, waitFor } from "@testing-library/react";
import type { ISupportBundleSendInput, ISupportBundleSendResult } from "@vortex/shared/ipc";
import React, { type ReactNode } from "react";
import { Provider } from "react-redux";
import type { Store } from "redux";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import type { IState } from "../../../types/IState";
import { useSendSupportBundle } from "./useSendSupportBundle";

const ARCHIVE_PATH = "C:\\temp\\support_bundles\\vortex-support-2026-12-21.zip";
const USER = { name: "someuser", userId: 12345 };

interface IDeferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

const deferred = <T,>(): IDeferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (err: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

let isUploadAvailable: Mock<() => Promise<boolean>>;
let send: Mock<(input: ISupportBundleSendInput) => Promise<ISupportBundleSendResult>>;

const storeWith = (userInfo: typeof USER | undefined) =>
  ({
    getState: () => ({ persistent: { nexus: { userInfo } } }),
    subscribe: () => () => {},
    dispatch: vi.fn<(action: unknown) => unknown>(),
  }) as unknown as Store<IState>;

const renderSendHook = (userInfo: typeof USER | undefined, visible = true) => {
  const store = storeWith(userInfo);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  return renderHook(({ shown }: { shown: boolean }) => useSendSupportBundle(shown), {
    wrapper,
    initialProps: { shown: visible },
  });
};

/** Renders the hook open, with main having said this build may upload. */
const renderAvailable = async (userInfo: typeof USER | undefined) => {
  const hook = renderSendHook(userInfo);
  await waitFor(() => expect(hook.result.current.available).toBe(true));
  return hook;
};

beforeEach(() => {
  isUploadAvailable = vi.fn<() => Promise<boolean>>().mockResolvedValue(true);
  send = vi.fn<(input: ISupportBundleSendInput) => Promise<ISupportBundleSendResult>>();
  (window as unknown as { api: Record<string, unknown> }).api.supportBundle = {
    isUploadAvailable,
    send,
  };
});

describe("useSendSupportBundle", () => {
  it("asks whether upload is available once per opening", async () => {
    const { result, rerender } = renderSendHook(USER, false);
    expect(isUploadAvailable).not.toHaveBeenCalled();
    expect(result.current.available).toBe(false);

    rerender({ shown: true });
    await waitFor(() => expect(result.current.available).toBe(true));
    rerender({ shown: true });
    expect(isUploadAvailable).toHaveBeenCalledTimes(1);

    rerender({ shown: false });
    rerender({ shown: true });
    await waitFor(() => expect(isUploadAvailable).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.available).toBe(true));
  });

  it("stays unavailable when main says this build may not upload", async () => {
    isUploadAvailable.mockResolvedValue(false);
    const { result } = renderSendHook(USER);

    await waitFor(() => expect(isUploadAvailable).toHaveBeenCalledTimes(1));
    await act(async () => {});

    expect(result.current.available).toBe(false);
  });

  it("has no identity and sends nothing while logged out", async () => {
    const { result } = await renderAvailable(undefined);

    expect(result.current.identity).toBeUndefined();

    act(() => result.current.send(ARCHIVE_PATH, "it broke"));

    expect(send).not.toHaveBeenCalled();
    expect(result.current.state).toEqual({ status: "idle" });
  });

  it("goes from sending to sent with the reference", async () => {
    const pending = deferred<ISupportBundleSendResult>();
    send.mockReturnValue(pending.promise);
    const { result } = await renderAvailable(USER);

    expect(result.current.identity).toEqual({ nexusUsername: "someuser", nexusUserId: 12345 });

    act(() => result.current.send(ARCHIVE_PATH, "it broke"));

    expect(result.current.state).toEqual({ status: "sending" });
    expect(send).toHaveBeenCalledWith({
      archivePath: ARCHIVE_PATH,
      message: "it broke",
      nexusUsername: "someuser",
      nexusUserId: 12345,
    });

    await act(async () => pending.resolve({ reference: "VTX-7K3Q-9DMP", eventId: "event" }));

    expect(result.current.state).toEqual({ status: "sent", reference: "VTX-7K3Q-9DMP" });
  });

  it("reports a failure and can send again", async () => {
    send.mockRejectedValueOnce(new Error("network down"));
    send.mockResolvedValueOnce({ reference: "VTX-7K3Q-9DMP", eventId: "event" });
    const { result } = await renderAvailable(USER);

    await act(async () => result.current.send(ARCHIVE_PATH, "it broke"));

    expect(result.current.state).toEqual({ status: "failed", message: "network down" });

    await act(async () => result.current.send(ARCHIVE_PATH, "it broke"));

    expect(send).toHaveBeenCalledTimes(2);
    expect(result.current.state).toEqual({ status: "sent", reference: "VTX-7K3Q-9DMP" });
  });

  it("drops an answer that arrives after the dialog was closed and reopened", async () => {
    const pending = deferred<ISupportBundleSendResult>();
    send.mockReturnValue(pending.promise);
    const { result, rerender } = await renderAvailable(USER);

    act(() => result.current.send(ARCHIVE_PATH, "it broke"));
    rerender({ shown: false });
    rerender({ shown: true });
    await waitFor(() => expect(result.current.available).toBe(true));

    await act(async () => pending.resolve({ reference: "VTX-7K3Q-9DMP", eventId: "event" }));

    expect(result.current.state).toEqual({ status: "idle" });
  });

  it("drops an availability answer that arrives after the dialog was closed", async () => {
    const answer = deferred<boolean>();
    isUploadAvailable.mockReturnValueOnce(answer.promise);
    const { result, rerender } = renderSendHook(USER);

    rerender({ shown: false });
    await act(async () => answer.resolve(true));

    expect(result.current.available).toBe(false);
  });

  it("sends once when Send is pressed twice while sending", async () => {
    send.mockReturnValue(deferred<ISupportBundleSendResult>().promise);
    const { result } = await renderAvailable(USER);

    act(() => result.current.send(ARCHIVE_PATH, "it broke"));
    act(() => result.current.send(ARCHIVE_PATH, "it broke"));

    expect(send).toHaveBeenCalledTimes(1);
  });
});
