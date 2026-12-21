import path from "node:path";

import { SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH, VortexError } from "@vortex/shared";
import type { ISupportBundleSendInput } from "@vortex/shared/ipc";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { handlers, gateMock, sendMock } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  gateMock: vi.fn<() => boolean>(),
  sendMock: vi.fn<(input: ISupportBundleSendInput) => Promise<unknown>>(),
}));

vi.mock("../ipc", () => ({
  betterIpcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
  },
}));
vi.mock("../getVortexPath", () => ({
  getVortexPath: vi.fn<(id: string) => string>(() => path.resolve("/vortex-user-data")),
}));
vi.mock("./gate", () => ({ isSupportBundleUploadEnabled: gateMock }));
vi.mock("./send", () => ({ sendSupportBundle: sendMock }));

import { initSupportBundleUploadIpc } from "./ipc";

const BUNDLES_DIR = path.join(path.resolve("/vortex-user-data"), "temp", "support_bundles");
const ARCHIVE_PATH = path.join(BUNDLES_DIR, "vortex-support-2026-12-21.zip");

const validInput = (): ISupportBundleSendInput => ({
  archivePath: ARCHIVE_PATH,
  message: "Deployment fails after the update",
  nexusUsername: "someuser",
  nexusUserId: 12345,
});

const send = (input: ISupportBundleSendInput): Promise<unknown> => {
  const fn = handlers.get("support-bundle:send");
  if (fn === undefined) throw new Error("support-bundle:send is not registered");
  return Promise.resolve().then(() => fn({}, input));
};

/** The rejection's error, so a test can check what kind of failure it was. */
const rejectionOf = async (promise: Promise<unknown>): Promise<VortexError> => {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(VortexError);
  return err as VortexError;
};

/** What a refused send says about why, once checking nothing was sent. */
const refusal = async (input: ISupportBundleSendInput) => {
  const err = await rejectionOf(send(input));
  expect(sendMock).not.toHaveBeenCalled();
  return err.data;
};

beforeEach(() => {
  vi.clearAllMocks();
  handlers.clear();
  gateMock.mockReturnValue(true);
  sendMock.mockResolvedValue({ reference: "VTX-AAAA-BBBB", eventId: "event" });
  initSupportBundleUploadIpc();
});

describe("support-bundle:upload-available", () => {
  it("answers with the gate", async () => {
    const fn = handlers.get("support-bundle:upload-available");

    gateMock.mockReturnValue(false);
    await expect(fn?.({})).resolves.toBe(false);

    gateMock.mockReturnValue(true);
    await expect(fn?.({})).resolves.toBe(true);
  });
});

describe("support-bundle:send", () => {
  it("refuses in a build that may not upload", async () => {
    gateMock.mockReturnValue(false);

    const err = await rejectionOf(send(validInput()));

    expect(err.data.kind).toBe("not-supported");
    expect(sendMock).not.toHaveBeenCalled();
  });

  it.each(["", "   \n\t "])("refuses an empty description %j", async (message) => {
    expect(await refusal({ ...validInput(), message })).toMatchObject({
      kind: "data-invalid",
      field: "message",
    });
  });

  it("refuses a description over the length limit", async () => {
    const message = "x".repeat(SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH + 1);
    expect(await refusal({ ...validInput(), message })).toMatchObject({
      kind: "data-invalid",
      field: "message",
    });
  });

  it("sends a description exactly at the length limit", async () => {
    const message = "x".repeat(SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH);
    await send({ ...validInput(), message });

    expect(sendMock).toHaveBeenCalledWith({ ...validInput(), message, archivePath: ARCHIVE_PATH });
  });

  it("refuses an empty username", async () => {
    expect(await refusal({ ...validInput(), nexusUsername: "" })).toMatchObject({
      kind: "data-invalid",
      field: "nexusUserId",
    });
  });

  it.each([0, -1, 1.5, Number.NaN])("refuses the user id %d", async (nexusUserId) => {
    expect(await refusal({ ...validInput(), nexusUserId })).toMatchObject({
      kind: "data-invalid",
      field: "nexusUserId",
    });
  });

  it.each([
    ["outside the bundles folder", path.join(path.resolve("/vortex-user-data"), "secret.zip")],
    ["elsewhere on disk", path.resolve("/somewhere/else/bundle.zip")],
    ["escaping by ..", path.join(BUNDLES_DIR, "..", "..", "secret.zip")],
    ["the bundles folder itself", BUNDLES_DIR],
    ["not a zip", path.join(BUNDLES_DIR, "vortex.log")],
  ])("refuses an archive %s", async (_case, archivePath) => {
    expect(await refusal({ ...validInput(), archivePath })).toMatchObject({
      kind: "data-invalid",
      field: "archivePath",
    });
  });

  it("sends a valid bundle with its path resolved and hands back the result", async () => {
    const unresolved = path.join(BUNDLES_DIR, "sub", "..", "vortex-support-2026-12-21.zip");

    await expect(send({ ...validInput(), archivePath: unresolved })).resolves.toEqual({
      reference: "VTX-AAAA-BBBB",
      eventId: "event",
    });

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith({ ...validInput(), archivePath: ARCHIVE_PATH });
  });

  it("accepts an upper-case .ZIP extension", async () => {
    const archivePath = path.join(BUNDLES_DIR, "VORTEX.ZIP");

    await send({ ...validInput(), archivePath });

    expect(sendMock).toHaveBeenCalledWith({ ...validInput(), archivePath });
  });
});
