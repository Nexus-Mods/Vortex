import { describe, expect, it } from "vitest";

import type { IState } from "@/types/IState";

import { makeDownload } from "../../../../test-utils/builders";
import type { IDownload } from "../../../download_management/types/IDownload";
import { finishedDownloads } from "./finishedDownloads";

const stateWith = (files: { [id: string]: IDownload }) =>
  ({ persistent: { downloads: { files } } }) as unknown as IState;

const finished = makeDownload({ id: "done", state: "finished", size: 10, received: 10 });
const started = makeDownload({ id: "going", state: "started", size: 10, received: 3 });

describe("finishedDownloads", () => {
  it("keeps only the finished downloads", () => {
    expect(finishedDownloads(stateWith({ done: finished, going: started }))).toEqual({
      done: finished,
    });
  });

  it("gives the same object while only a download under way makes progress", () => {
    const before = finishedDownloads(stateWith({ done: finished, going: started }));
    const after = finishedDownloads(
      stateWith({ done: finished, going: { ...started, received: 6 } }),
    );

    expect(after).toBe(before);
  });

  it("gives a new object once a download finishes", () => {
    const before = finishedDownloads(stateWith({ done: finished, going: started }));
    const after = finishedDownloads(
      stateWith({ done: finished, going: { ...started, state: "finished" } }),
    );

    expect(after).not.toBe(before);
    expect(Object.keys(after)).toEqual(["done", "going"]);
  });
});
