/**
 * When the driver runs a collection's finishing step (postprocessCollection). The step applies
 * the collection's mod rules only to mods installed at that moment, so it must not run on a
 * dependency round that a pause or cancel cut short.
 */
import { VortexGameId } from "@vortex/shared";
import { describe, expect, vi } from "vitest";

import * as logging from "../../../logging";
import {
  makeCollectionModInfo,
  makeDownload,
  makeFileListItem,
  makeMod,
  makeReference,
  makeRule,
} from "../../../test-utils/builders";
import { test as driverTest } from "../../../test-utils/driverTest";
import type { IDriverHarness } from "../../../test-utils/harnessTypes";
import type { CollectionModStatus } from "../../../types/collections/ICollectionInstallSession";
import { modRuleId } from "../../../util/collectionInstallSession";
import type { IMod, IModRule } from "../../mod_management/types/IMod";
import type { IProfile } from "../../profile_management/types/IProfile";
import { MOD_TYPE } from "../constants";
import { areRequiredMembersInstalled } from "./InstallDriver";

const mocks = vi.hoisted(() => ({
  postprocessCollection: vi.fn(),
}));

// the driver's only trace of a skipped finishing step is its log line, so the log is spied on
vi.mock("../../../logging", async (importOriginal) => {
  const original = await importOriginal<typeof logging>();
  return { ...original, log: vi.fn(original.log) };
});

vi.mock("./binaryPatching", () => ({ applyPatches: vi.fn() }));
vi.mock("./readCollection", () => ({
  readCollection: () => Promise.resolve({ modRules: [] }),
}));
vi.mock("../postprocessCollection", () => ({
  postprocessCollection: mocks.postprocessCollection,
}));

const GAME_ID = VortexGameId("skyrimse");

const profile = {
  id: "prof-1",
  gameId: GAME_ID,
  modState: {},
  name: "test",
} as unknown as IProfile;

const memberRule: IModRule = makeRule({
  type: "requires",
  reference: makeReference({ tag: "mod-a" }),
});

const collection = makeMod({
  id: "col-1",
  type: MOD_TYPE,
  archiveId: "dl-col-1",
  installationPath: "mods/col-1",
  rules: [memberRule],
});

const download = makeDownload({
  id: "dl-col-1",
  state: "finished",
  localPath: "col-1.7z",
  modInfo: makeCollectionModInfo({ collectionId: 1, gameId: GAME_ID }),
});

const test = driverTest.extend<{ started: IDriverHarness }>({
  started: async ({ makeDriver }, use) => {
    mocks.postprocessCollection.mockReset().mockResolvedValue(undefined);
    const h = makeDriver({
      mods: { [GAME_ID]: { [collection.id]: collection } },
      downloads: { [download.id]: download },
      profiles: { [profile.id]: profile },
    });
    await h.driver.start(profile, collection);
    await use(h);
  },
});

function setMemberStatus(h: IDriverHarness, status: CollectionModStatus): void {
  h.setState((draft) => {
    draft.session.collections.activeSession.mods[modRuleId(memberRule)].status = status;
  });
}

describe("InstallDriver finishing step", () => {
  test("runs once every required member is installed", async ({ started: h }) => {
    setMemberStatus(h, "installed");

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);

    await vi.waitFor(() => expect(mocks.postprocessCollection).toHaveBeenCalledTimes(1));
  });

  test("does not run when the round ends with a required member still pending", async ({
    started: h,
  }) => {
    h.emit("did-install-dependencies", GAME_ID, collection.id, false);
    await vi.waitFor(() => expect(h.driver.installDone).toBe(true));

    expect(mocks.postprocessCollection).not.toHaveBeenCalled();
  });

  test("does not run when the install was paused before the round ended", async ({
    started: h,
  }) => {
    h.driver.pause("user");

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);
    await vi.waitFor(() =>
      expect(logging.log).toHaveBeenCalledWith(
        "info",
        "collection incomplete, not postprocessing yet",
        expect.anything(),
      ),
    );

    expect(mocks.postprocessCollection).not.toHaveBeenCalled();
  });
});

describe("areRequiredMembersInstalled", () => {
  const member = makeMod({ id: "installed-a", attributes: { referenceTag: "mod-a" } });

  test("is false while a required member is missing", () => {
    expect(areRequiredMembersInstalled(collection, { [collection.id]: collection })).toBe(false);
  });

  test("is true once every required member is installed", () => {
    expect(
      areRequiredMembersInstalled(collection, { [collection.id]: collection, [member.id]: member }),
    ).toBe(true);
  });

  test("does not count a variant installed with a different file list", () => {
    const withSpec: IMod = {
      ...collection,
      rules: [{ ...memberRule, fileList: [makeFileListItem()] }],
    };
    expect(
      areRequiredMembersInstalled(withSpec, { [withSpec.id]: withSpec, [member.id]: member }),
    ).toBe(false);
  });

  test("ignores a skipped required member", () => {
    const skipped: IMod = { ...collection, rules: [{ ...memberRule, ignored: true }] };
    expect(areRequiredMembersInstalled(skipped, { [skipped.id]: skipped })).toBe(true);
  });
});
