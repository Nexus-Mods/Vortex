import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { IExtensionApi } from "../../../types/IExtensionContext";
import * as util from "../../../util/util";
import { removeCollectionDownloads } from "./removeCollectionDownloads";

const busy = Object.assign(new Error("Archive is in use"), { code: "EBUSY" });

function makeApi(remove: (id: string) => Error | null) {
  const emit = vi.fn((_event: string, id: string, callback: (err: Error | null) => void) => {
    callback(remove(id));
  });
  return { api: { events: { emit } } as unknown as IExtensionApi, emit };
}

describe("removeCollectionDownloads", () => {
  beforeEach(() => {
    vi.spyOn(util, "delay").mockImplementation(() => util.toPromise<void>((done) => done(null)));
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("retries a busy archive and finishes the other removals while waiting", async () => {
    let firstAttempt = true;
    const { api, emit } = makeApi((id) => {
      if (id !== "busy" || !firstAttempt) return null;
      firstAttempt = false;
      return busy;
    });
    const onProcessed = vi.fn();

    await expect(
      removeCollectionDownloads(api, ["busy", "other"], { onProcessed }),
    ).resolves.toEqual([]);

    expect(emit.mock.calls.map(([, id]) => id)).toEqual(["busy", "other", "busy"]);
    expect(onProcessed).toHaveBeenCalledTimes(2);
  });

  it("names only the archive still in use after retrying", async () => {
    const { api, emit } = makeApi((id) => (id === "busy" ? busy : null));

    await expect(removeCollectionDownloads(api, ["busy", "other"])).resolves.toEqual(["busy"]);

    expect(emit.mock.calls.filter(([, id]) => id === "busy").length).toBeGreaterThan(1);
    expect(emit.mock.calls.filter(([, id]) => id === "other")).toHaveLength(1);
  });

  it("reports a persistent lock with the renderer's Bluebird Promise global", async () => {
    const { api } = makeApi((id) => (id === "busy" ? busy : null));
    const legacyPromise = util.toPromise<void>((done) => done(null)).constructor;
    let remaining: string[];
    vi.stubGlobal("Promise", legacyPromise);
    try {
      remaining = await removeCollectionDownloads(api, ["busy", "other"]);
    } finally {
      vi.unstubAllGlobals();
    }

    expect(remaining).toEqual(["busy"]);
  });

  it("propagates other errors after processing the rest of the removals", async () => {
    const permission = Object.assign(new Error("Access denied"), { code: "EACCES" });
    const { api, emit } = makeApi((id) => (id === "denied" ? permission : null));
    const onProcessed = vi.fn();

    await expect(removeCollectionDownloads(api, ["denied", "other"], { onProcessed })).rejects.toBe(
      permission,
    );

    expect(emit.mock.calls.map(([, id]) => id)).toEqual(["denied", "other"]);
    expect(onProcessed).toHaveBeenCalledTimes(2);
  });

  it("keeps an archive that finishes before a retry when finished archives should be kept", async () => {
    let finished = false;
    const { api, emit } = makeApi(() => {
      finished = true;
      return busy;
    });

    await expect(
      removeCollectionDownloads(api, ["busy"], { shouldRemove: () => !finished }),
    ).resolves.toEqual([]);

    expect(emit).toHaveBeenCalledTimes(1);
  });
});
