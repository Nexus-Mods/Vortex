import { writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexGameId } from "@vortex/shared";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import { settle } from "../../../test-utils/async";
import { makeNodeFileError } from "../../../test-utils/builders";
import { makeTempDir } from "../../../test-utils/tempDir";
import {
  GeneratedFilesApplyCoordinator,
  type GeneratedFilesPart,
} from "./GeneratedFilesApplyCoordinator";
import { GeneratedFilesWriteStatus, type GeneratedFilesWriteOutcome } from "./generatedFilesWrite";
import type { IGeneratedFile } from "./lockfileContributions";

const SKYRIM_SE = VortexGameId("skyrimse");
const FALLOUT_4 = VortexGameId("fallout4");

// outlasts the wait before a change to the files is looked at
const OUTSIDE_CHANGE_SETTLE_MS = 700;

const WRITTEN: GeneratedFilesWriteOutcome = { status: GeneratedFilesWriteStatus.Written };
const HELD_FILE: GeneratedFilesWriteOutcome = {
  status: GeneratedFilesWriteStatus.HeldFile,
  error: makeNodeFileError({ code: "EBUSY" }),
};
const FAILED: GeneratedFilesWriteOutcome = {
  status: GeneratedFilesWriteStatus.Failed,
  error: makeNodeFileError({ code: "ENOSPC" }),
  allowReport: false,
};

/** `name` in `folder` holding `text`. */
const makeFile = (folder: string, name: string, text: string): IGeneratedFile => ({
  destinationPath: path.join(folder, name),
  content: Buffer.from(text, "latin1"),
});

/** The plugin lists' part, plugins.txt in `folder` holding `text`; any byte that differs is a change. */
const pluginLists = (folder: string, text = "*Old.esp\r\n"): GeneratedFilesPart => ({
  contributor: "plugin lists",
  files: [makeFile(folder, "plugins.txt", text)],
  isOutsideChange: (_destinationPath, onDisk, rendered) => Buffer.compare(onDisk, rendered) !== 0,
});

/** The inis' part, Skyrim.ini in `folder` holding `text`; changes made outside Vortex are left. */
const inis = (folder: string, text = "[General]\r\nsLanguage=ENGLISH\r\n"): GeneratedFilesPart => ({
  contributor: "inis",
  files: [makeFile(folder, "Skyrim.ini", text)],
});

/** A coordinator for a game deployed through Apply; each write it asks for is written. */
const makeCoordinator = () => {
  const requestWrite = vi.fn<(gameMode: VortexGameId) => Promise<GeneratedFilesWriteOutcome>>(() =>
    Promise.resolve(WRITTEN),
  );
  const reportError = vi.fn();
  const coordinator = new GeneratedFilesApplyCoordinator(
    { writesThroughApply: () => true, requestWrite },
    reportError,
  );
  onTestFinished(() => {
    for (const gameMode of [SKYRIM_SE, FALLOUT_4]) {
      coordinator.stop(gameMode, "plugin lists");
      coordinator.stop(gameMode, "inis");
    }
  });
  return { coordinator, requestWrite, reportError };
};

/** A write that ends once the test releases it. */
const heldWrite = () => {
  const { promise: outcome, resolve: release } =
    Promise.withResolvers<GeneratedFilesWriteOutcome>();
  return { outcome, release };
};

const useFakeTimers = () => {
  vi.useFakeTimers();
  onTestFinished(() => {
    vi.useRealTimers();
  });
};

describe("GeneratedFilesApplyCoordinator", () => {
  it("writes a new render", async () => {
    const { coordinator, requestWrite } = makeCoordinator();

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    await coordinator.lastWriteEnded();

    expect(requestWrite).toHaveBeenCalledWith(SKYRIM_SE);
  });

  it("skips a render already on disk", async () => {
    const { coordinator, requestWrite } = makeCoordinator();
    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    coordinator.write(SKYRIM_SE, inis("/mygames"));
    await coordinator.lastWriteEnded();
    requestWrite.mockClear();

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    coordinator.write(SKYRIM_SE, inis("/mygames"));

    expect(requestWrite).not.toHaveBeenCalled();
  });

  it("writes when any part changes", async () => {
    const { coordinator, requestWrite } = makeCoordinator();
    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    coordinator.write(SKYRIM_SE, inis("/mygames"));
    await coordinator.lastWriteEnded();
    requestWrite.mockClear();

    coordinator.write(SKYRIM_SE, inis("/mygames", "[General]\r\nsLanguage=FRENCH\r\n"));

    expect(requestWrite).toHaveBeenCalledWith(SKYRIM_SE);
  });

  it("asks once for a render handed over twice while its write is pending", () => {
    const { coordinator, requestWrite } = makeCoordinator();
    const write = heldWrite();
    requestWrite.mockReturnValueOnce(write.outcome);

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));

    expect(requestWrite).toHaveBeenCalledOnce();
    write.release(WRITTEN);
  });

  it("gives a module's latest part", () => {
    const { coordinator } = makeCoordinator();
    const part = inis("/mygames");

    coordinator.write(SKYRIM_SE, part);

    expect(coordinator.partOf(SKYRIM_SE, "inis")).toBe(part.files);
    expect(coordinator.partOf(FALLOUT_4, "inis")).toBeUndefined();
  });

  it("forgets another game's render", async () => {
    const { coordinator, requestWrite } = makeCoordinator();
    coordinator.write(FALLOUT_4, pluginLists("/plugins"));
    await coordinator.lastWriteEnded();

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));

    expect(requestWrite).toHaveBeenLastCalledWith(SKYRIM_SE);
  });

  it("reports a failed write", async () => {
    const { coordinator, requestWrite, reportError } = makeCoordinator();
    requestWrite.mockResolvedValueOnce(FAILED);

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    await coordinator.lastWriteEnded();

    expect(reportError).toHaveBeenCalledWith(expect.any(String), FAILED.error, {
      allowReport: false,
    });
  });

  it("reports failures once until a write succeeds", async () => {
    const { coordinator, requestWrite, reportError } = makeCoordinator();
    requestWrite
      .mockResolvedValueOnce(FAILED)
      .mockResolvedValueOnce(FAILED)
      .mockResolvedValueOnce(WRITTEN)
      .mockResolvedValueOnce(FAILED);

    for (const text of ["*A.esp\r\n", "*B.esp\r\n", "*C.esp\r\n", "*D.esp\r\n"]) {
      coordinator.write(SKYRIM_SE, pluginLists("/plugins", text));
      await coordinator.lastWriteEnded();
    }

    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it("writes again a render whose write failed", async () => {
    const { coordinator, requestWrite } = makeCoordinator();
    requestWrite.mockResolvedValueOnce(FAILED);
    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    await coordinator.lastWriteEnded();
    requestWrite.mockClear();

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));

    expect(requestWrite).toHaveBeenCalledWith(SKYRIM_SE);
  });

  it("retries a held file after 5 s, then every 30 s", async () => {
    useFakeTimers();
    const { coordinator, requestWrite } = makeCoordinator();
    requestWrite.mockResolvedValueOnce(HELD_FILE).mockResolvedValueOnce(HELD_FILE);

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    await vi.advanceTimersByTimeAsync(0);
    expect(requestWrite).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(requestWrite).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(requestWrite).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(300_000);

    expect(requestWrite).toHaveBeenCalledTimes(3);
  });

  it("reports a held file once after two minutes", async () => {
    useFakeTimers();
    const { coordinator, requestWrite, reportError } = makeCoordinator();
    requestWrite.mockResolvedValue(HELD_FILE);

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    coordinator.write(SKYRIM_SE, inis("/mygames"));
    await vi.advanceTimersByTimeAsync(120_000);
    const attempts = requestWrite.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300_000);

    expect(requestWrite.mock.calls.length).toBe(attempts);
    expect(reportError).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledWith(expect.any(String), HELD_FILE.error, {
      allowReport: false,
    });
  });

  it("stops retrying once every part is stopped", async () => {
    useFakeTimers();
    const { coordinator, requestWrite } = makeCoordinator();
    requestWrite.mockResolvedValue(HELD_FILE);
    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    coordinator.write(SKYRIM_SE, inis("/mygames"));
    await vi.advanceTimersByTimeAsync(0);
    const attempts = requestWrite.mock.calls.length;

    coordinator.stop(SKYRIM_SE, "plugin lists");
    coordinator.stop(SKYRIM_SE, "inis");
    await vi.advanceTimersByTimeAsync(300_000);

    expect(requestWrite).toHaveBeenCalledTimes(attempts);
  });

  it("ignores a stop for another game", async () => {
    useFakeTimers();
    const { coordinator, requestWrite } = makeCoordinator();
    requestWrite.mockResolvedValueOnce(HELD_FILE);
    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    await vi.advanceTimersByTimeAsync(0);

    coordinator.stop(FALLOUT_4, "plugin lists");
    await vi.advanceTimersByTimeAsync(5_000);

    expect(requestWrite).toHaveBeenCalledTimes(2);
  });

  it("reports again after a game switch", async () => {
    const { coordinator, requestWrite, reportError } = makeCoordinator();
    requestWrite.mockResolvedValue(FAILED);
    coordinator.write(FALLOUT_4, pluginLists("/plugins"));
    await coordinator.lastWriteEnded();

    coordinator.write(SKYRIM_SE, pluginLists("/plugins"));
    await coordinator.lastWriteEnded();

    expect(reportError).toHaveBeenCalledTimes(2);
  });

  describe("a change made outside Vortex", () => {
    /** A coordinator whose plugin lists and inis are on disk as rendered. */
    const makeCoordinatorWithRenderOnDisk = async () => {
      const made = makeCoordinator();
      const folder = await makeTempDir("generated-files-");
      const parts = [pluginLists(folder), inis(folder)];
      for (const part of parts) {
        for (const { destinationPath, content } of part.files) {
          await writeFile(destinationPath, content);
        }
        made.coordinator.write(SKYRIM_SE, part);
      }
      await made.coordinator.lastWriteEnded();
      made.requestWrite.mockClear();
      return { ...made, folder };
    };

    it("is written over once", async () => {
      const { coordinator, requestWrite, folder } = await makeCoordinatorWithRenderOnDisk();
      await writeFile(path.join(folder, "plugins.txt"), "*Edited.esp\r\n", "latin1");

      // one edit reports several changes
      coordinator.outsideChangeSeen();
      coordinator.outsideChangeSeen();
      await settle(OUTSIDE_CHANGE_SETTLE_MS);

      expect(requestWrite).toHaveBeenCalledOnce();
      expect(requestWrite).toHaveBeenCalledWith(SKYRIM_SE);
    });

    it("is left alone while the files hold the render", async () => {
      const { coordinator, requestWrite } = await makeCoordinatorWithRenderOnDisk();

      coordinator.outsideChangeSeen();
      await settle(OUTSIDE_CHANGE_SETTLE_MS);

      expect(requestWrite).not.toHaveBeenCalled();
    });

    it("is left alone in a part without isOutsideChange", async () => {
      const { coordinator, requestWrite, folder } = await makeCoordinatorWithRenderOnDisk();
      await writeFile(path.join(folder, "Skyrim.ini"), "[General]\r\nsLanguage=FRENCH\r\n");

      coordinator.outsideChangeSeen();
      await settle(OUTSIDE_CHANGE_SETTLE_MS);

      expect(requestWrite).not.toHaveBeenCalled();
    });

    it("is left to a pending write", async () => {
      const { coordinator, requestWrite, folder } = await makeCoordinatorWithRenderOnDisk();
      const write = heldWrite();
      requestWrite.mockReturnValueOnce(write.outcome);
      coordinator.write(SKYRIM_SE, pluginLists(folder, ""));
      requestWrite.mockClear();
      await writeFile(path.join(folder, "plugins.txt"), "*Earlier.esp\r\n");

      coordinator.outsideChangeSeen();
      await settle(OUTSIDE_CHANGE_SETTLE_MS);

      expect(requestWrite).not.toHaveBeenCalled();
      write.release(WRITTEN);
    });
  });
});
