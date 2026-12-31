import { describe, expect, vi } from "vitest";

import {
  makeApiUserInfo,
  makeExactRef,
  makeMod,
  makeProfile,
  makeRule,
} from "@/test-utils/builders";
import { test } from "@/test-utils/harnessTest";

import type { IModReference } from "../../mod_management/types/IMod";
import { MOD_TYPE } from "../constants";
import { uploadCollection } from "./uploadCollection";

// see eventHandlers.onRefreshUserInfo.test.ts: Steam's module-scope singleton throws on Linux
vi.mock("@/util/Steam", () => ({ default: {} }));

const GAME = "skyrimse";
const PROFILE = "prof-1";
const COLLECTION = "col-1";

// a draft made by Quick Collections or cloning: members by id, with the version they had then
const draftRef = (id: string, versionMatch: string): IModReference => ({
  id,
  archiveId: "dl-1",
  versionMatch,
});

describe("uploadCollection's check that every member is installed", () => {
  /** The titles of the dialogs an upload of a one-member draft shows, with mod-1 at 2.1. */
  const uploadDialogs = async (
    makeApi: (overrides?: object) => {
      api: Parameters<typeof uploadCollection>[0];
      dialogCalls: Array<{ title: string }>;
      setNextDialog: (result: { action: string; input: object }) => void;
    },
    reference: IModReference,
  ) => {
    const harness = makeApi({
      profiles: { [PROFILE]: makeProfile({ id: PROFILE, gameId: GAME }) },
      userInfo: makeApiUserInfo(),
      mods: {
        [GAME]: {
          [COLLECTION]: makeMod({
            id: COLLECTION,
            type: MOD_TYPE,
            rules: [makeRule({ type: "requires", reference })],
          }),
          "mod-1": makeMod({
            id: "mod-1",
            attributes: { version: "2.1", fileMD5: "md5-new", source: "nexus", modId: 100 },
          }),
        },
      },
    });
    // stop at the question that follows the check
    harness.setNextDialog({ action: "Cancel", input: {} });

    await uploadCollection(harness.api, PROFILE, COLLECTION);
    return harness.dialogCalls.map((call) => call.title);
  };

  test("accepts a member that was updated after it was added", async ({ makeApi }) => {
    expect(await uploadDialogs(makeApi, draftRef("mod-1", "2.0.0"))).toEqual([
      "Share on Nexus Mods",
    ]);
  });

  test("still stops at a member that was removed", async ({ makeApi }) => {
    expect(await uploadDialogs(makeApi, draftRef("mod-gone", "2.0.0"))).toEqual([
      "Collection isn't fully installed",
    ]);
  });

  test("still stops at another version of a member without an id", async ({ makeApi }) => {
    // the export looks this one up by the whole reference and would leave it out
    const reference = makeExactRef({ gameId: GAME, fileMD5: "md5-old", versionMatch: "2.0.0" });
    expect(await uploadDialogs(makeApi, reference)).toEqual(["Collection isn't fully installed"]);
  });
});
