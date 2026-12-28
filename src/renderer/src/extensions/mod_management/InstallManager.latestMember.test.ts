/**
 * A collection member set to "Latest" while an old version of its file is still in the downloads
 * folder. Only the update lookup knows the newest file, so nothing may install the old archive, no
 * matter which pass finds it.
 */
import { describe, expect, vi } from "vitest";

import {
  makeDownload,
  makeFuzzyRef,
  makeInstallState,
  makeMod,
  makeProfile,
  makeRule,
  makeSession,
  managerInternals as internals,
} from "../../test-utils/builders";
import type { IDriverHarnessState, IInstallManagerHarness } from "../../test-utils/harnessTypes";
import { test as imTest } from "../../test-utils/installManagerTest";
import { generateCollectionSessionId, modRuleId } from "../../util/collectionInstallSession";
import { reconstructSessionMods } from "../../util/collectionSessionReconstruct";
import { MOD_TYPE } from "../collections/constants";
import type { IDependency } from "./types/IDependency";
import gatherDependencies from "./util/dependencies";

vi.mock("../../logging", () => ({ log: vi.fn() }));

const GAME = "skyrimse";
const PROFILE = "prof-1";
const COLLECTION = "col-1";
const TAG = "member-tag";

const latestRule = makeRule({
  type: "requires",
  reference: makeFuzzyRef({
    tag: TAG,
    gameId: GAME,
    logicalFileName: "Main File",
    fileMD5: "md5-5",
    md5Hint: "md5-5",
  }),
});

const archiveOf = (fileId: number) =>
  makeDownload({
    id: `dl-${fileId}`,
    state: "finished",
    game: [GAME],
    size: 1024,
    localPath: `main-${fileId}.7z`,
    fileMD5: `md5-${fileId}`,
    fileTime: fileId,
    modInfo: {
      source: "nexus",
      name: "Main File",
      // the collection was installed before, so the archive carries the member's tag
      referenceTag: TAG,
      nexus: { ids: { modId: 100, fileId } },
    },
  });

function makeLatestInstall(
  makeInstallManager: (overrides?: Partial<IDriverHarnessState>) => IInstallManagerHarness,
  archives = [archiveOf(5)],
) {
  const downloads = Object.fromEntries(archives.map((archive) => [archive.id, archive]));
  const h = makeInstallManager({
    profiles: { [PROFILE]: makeProfile({ id: PROFILE, gameId: GAME }) },
    mods: {
      [GAME]: {
        [COLLECTION]: makeMod({
          id: COLLECTION,
          type: MOD_TYPE,
          rules: [latestRule],
          attributes: { collectionId: 1 },
        }),
      },
    },
    downloads,
    session: makeInstallState({
      activeSession: makeSession({
        sessionId: generateCollectionSessionId(COLLECTION, PROFILE),
        collectionId: COLLECTION,
        profileId: PROFILE,
        gameId: GAME,
        // as an install builds it when it starts
        mods: reconstructSessionMods({ rules: [latestRule], mods: {}, downloads }),
        totalRequired: 1,
      }),
    }),
  });
  h.setState((draft) => {
    draft.settings.profiles.activeProfileId = PROFILE;
  });
  Object.assign(h.api, {
    // the file the curator had
    lookupModReference: vi.fn().mockResolvedValue([
      {
        key: "nexus:100:5",
        value: {
          source: "nexus",
          gameId: GAME,
          sourceURI: "nxm://skyrimspecialedition/mods/100/files/5",
          details: { modId: "100", fileId: "5" },
        },
      },
    ]),
    lookupModMeta: vi.fn().mockResolvedValue([]),
  });
  return h;
}

interface IInstallRound {
  /** Archives whose installation started. */
  started: string[];
  /** Archives whose installation started or waits for its turn. */
  queued: string[];
  /** The member's status in the install session after the round. */
  status: string | undefined;
}

/** Runs an install round with a requeue pass, until `done` or, without it, until the lookup ran. */
async function installRound(
  h: IInstallManagerHarness,
  updateLookup: () => Promise<unknown[]>,
  done?: (round: IInstallRound) => boolean,
): Promise<IInstallRound> {
  const lookup = vi.fn(updateLookup);
  h.api.emitAndAwait = ((event: string) =>
    event === "start-download-update" ? lookup() : Promise.resolve([])) as never;
  const started: string[] = [];
  const manager = internals(h.manager);
  manager.startQueuedInstallation = (_api: unknown, dep: IDependency, downloadId: string) => {
    started.push(downloadId);
    // registered like a real one, or the passes queue it again
    manager.mPendingInstalls.set(`${COLLECTION}:${downloadId}`, dep);
  };
  const round = (): IInstallRound => ({
    started,
    queued: Array.from(manager.mPendingInstalls.keys(), (key) => key.replace(`${COLLECTION}:`, "")),
    status: h.api.getState().session.collections.activeSession?.mods[modRuleId(latestRule)]?.status,
  });

  const dependencies = await gatherDependencies([latestRule], h.api, false);
  const installing = manager.doInstallDependencies(
    h.api,
    GAME,
    COLLECTION,
    dependencies,
    false,
    true,
  );
  try {
    await vi.waitFor(() =>
      expect(lookup.mock.calls.length + round().queued.length).toBeGreaterThan(0),
    );
    // the completion poll's backstop, which runs while the lookup may still be waiting
    const status = manager.checkCollectionPhaseStatus(h.api, COLLECTION, 0);
    manager.reQueueDownloadedMods(h.api, COLLECTION, status.allMods, 0);
    if (done !== undefined) {
      await vi.waitFor(() => expect(done(round())).toBe(true));
    }
    return round();
  } finally {
    manager.mDependencyInstalls[COLLECTION]?.();
    delete manager.mDependencyInstalls[COLLECTION];
    h.phaseTracker.delete(COLLECTION);
    await Promise.race([
      installing.catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 100)),
    ]);
  }
}

describe("a Latest collection member with an old archive on disk", () => {
  imTest("installs the file the update lookup picked", async ({ makeInstallManager }) => {
    const h = makeLatestInstall(makeInstallManager);

    const updateLookup = () => {
      h.setState((draft) => {
        draft.persistent.downloads.files["dl-6"] = archiveOf(6);
      });
      return Promise.resolve([{ error: null, dlId: "dl-6" }]);
    };
    const { queued } = await installRound(h, updateLookup, (round) => round.queued.length > 0);

    expect(queued).toEqual(["dl-6"]);
  });

  imTest(
    "starts the install if the newest file is on disk and installs wait for all downloads",
    async ({ makeInstallManager }) => {
      const h = makeLatestInstall(makeInstallManager, [archiveOf(5), archiveOf(6)]);
      h.setState((draft) => {
        draft.settings.downloads = {
          ...draft.settings.downloads,
          collectionsInstallWhileDownloading: false,
        };
      });

      const { started, status } = await installRound(
        h,
        () => Promise.resolve([{ error: null, dlId: "dl-6" }]),
        (round) => round.started.length > 0,
      );

      expect(started).toEqual(["dl-6"]);
      expect(status).toBe("downloaded");
    },
  );

  imTest("installs nothing while the update lookup runs", async ({ makeInstallManager }) => {
    const h = makeLatestInstall(makeInstallManager);

    const { queued } = await installRound(h, () => new Promise(() => undefined));

    expect(queued).toEqual([]);
  });

  imTest(
    "fails like any download if Nexus Mods can't be reached",
    async ({ makeInstallManager }) => {
      const h = makeLatestInstall(makeInstallManager);

      const { queued } = await installRound(
        h,
        () => Promise.resolve([{ error: new Error("getaddrinfo ENOTFOUND") }]),
        (round) => round.status === "failed",
      );

      expect(queued).toEqual([]);
    },
  );
});
