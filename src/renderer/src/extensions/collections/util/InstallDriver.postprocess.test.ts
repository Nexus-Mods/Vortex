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
import type { IDownload } from "../../download_management/types/IDownload";
import type { IMod, IModRule } from "../../mod_management/types/IMod";
import type { IProfile } from "../../profile_management/types/IProfile";
import { MOD_TYPE } from "../constants";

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
    vi.mocked(logging.log).mockClear();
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

describe("InstallDriver finishing step after a pause", () => {
  // with no session, completion is judged from the installed mods
  const member = makeMod({ id: "installed-a", attributes: { referenceTag: "mod-a" } });

  function pauseWith(
    h: IDriverHarness,
    rules: IModRule[],
    installed: IMod[],
    downloads: IDownload[] = [],
  ): void {
    h.driver.pause("user");
    h.setState((draft) => {
      const mods = draft.persistent.mods[GAME_ID];
      mods[collection.id] = { ...mods[collection.id], rules };
      installed.forEach((mod) => (mods[mod.id] = mod));
      downloads.forEach((dl) => (draft.persistent.downloads.files[dl.id] = dl));
    });
  }

  async function skipped(h: IDriverHarness): Promise<void> {
    await vi.waitFor(() =>
      expect(logging.log).toHaveBeenCalledWith(
        "info",
        "collection incomplete, not postprocessing yet",
        expect.anything(),
      ),
    );
  }

  test("runs once every required member is installed", async ({ started: h }) => {
    pauseWith(h, [memberRule], [member]);

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);

    await vi.waitFor(() => expect(mocks.postprocessCollection).toHaveBeenCalledTimes(1));
  });

  test("does not count a variant installed with a different file list", async ({ started: h }) => {
    pauseWith(h, [{ ...memberRule, fileList: [makeFileListItem()] }], [member]);

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);
    await skipped(h);

    expect(mocks.postprocessCollection).not.toHaveBeenCalled();
  });

  test("does not count a member that is still installing", async ({ started: h }) => {
    pauseWith(h, [memberRule], [{ ...member, state: "installing" }]);

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);
    await skipped(h);

    expect(mocks.postprocessCollection).not.toHaveBeenCalled();
  });

  test("does not count a member whose download failed, which a resume retries", async ({
    started: h,
  }) => {
    const failed = makeDownload({
      id: "dl-a",
      state: "failed",
      game: [GAME_ID],
      modInfo: { referenceTag: "mod-a" },
    });
    pauseWith(h, [memberRule], [], [failed]);

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);
    await skipped(h);

    expect(mocks.postprocessCollection).not.toHaveBeenCalled();
  });

  test("ignores a skipped required member", async ({ started: h }) => {
    pauseWith(h, [{ ...memberRule, ignored: true }], []);

    h.emit("did-install-dependencies", GAME_ID, collection.id, false);

    await vi.waitFor(() => expect(mocks.postprocessCollection).toHaveBeenCalledTimes(1));
  });
});
