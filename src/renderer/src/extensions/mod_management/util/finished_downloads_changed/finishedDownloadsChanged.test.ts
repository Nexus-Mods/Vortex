import { VortexGameId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { makeDownload } from "../../../../test-utils/builders";
import { finishedDownloadsChanged } from "./finishedDownloadsChanged";

const gameId = VortexGameId("skyrimse");

const finished = makeDownload({ id: "done", state: "finished", size: 10, received: 10 });
const started = makeDownload({ id: "going", state: "started", size: 10, received: 3 });

describe("finishedDownloadsChanged", () => {
  it("ignores progress on a download that isn't finished", () => {
    const previous = { done: finished, going: started };
    const current = { done: finished, going: { ...started, received: 6 } };

    expect(finishedDownloadsChanged({ previous, current, gameId })).toBe(false);
  });

  it("ignores a finished download of another game", () => {
    const other = makeDownload({ id: "other", state: "finished", game: ["fallout4"] });
    const previous = { done: finished, other };
    const current = { done: finished, other: { ...other, fileTime: 5 } };

    expect(finishedDownloadsChanged({ previous, current, gameId })).toBe(false);
  });

  it("notices a download finishing", () => {
    const previous = { done: finished, going: started };
    const current = { done: finished, going: { ...started, state: "finished" as const } };

    expect(finishedDownloadsChanged({ previous, current, gameId })).toBe(true);
  });

  it("notices a finished download being removed", () => {
    const previous = { done: finished, going: started };
    const current = { going: started };

    expect(finishedDownloadsChanged({ previous, current, gameId })).toBe(true);
  });

  it("notices a finished download being replaced", () => {
    const previous = { done: finished };
    const current = { done: { ...finished, modInfo: { name: "renamed" } } };

    expect(finishedDownloadsChanged({ previous, current, gameId })).toBe(true);
  });

  it("notices a finished download of any game when no game is given", () => {
    const other = makeDownload({ id: "other", state: "finished", game: ["fallout4"] });
    const previous = { other };
    const current = { other: { ...other, fileTime: 5 } };

    expect(finishedDownloadsChanged({ previous, current })).toBe(true);
  });

  it("notices a finished download being added", () => {
    const previous = { going: started };
    const current = { going: started, done: finished };

    expect(finishedDownloadsChanged({ previous, current, gameId })).toBe(true);
  });
});
