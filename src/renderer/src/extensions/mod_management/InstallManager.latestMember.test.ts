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
  makeModInstallInfo,
  makeProfile,
  makeRule,
  makeSession,
  managerInternals as internals,
} from "../../test-utils/builders";
import type { IDriverHarnessState, IInstallManagerHarness } from "../../test-utils/harnessTypes";
import { test as imTest } from "../../test-utils/installManagerTest";
import { generateCollectionSessionId, modRuleId } from "../../util/collectionInstallSession";
import { MOD_TYPE } from "../collections/constants";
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
      // both revisions of the collection gave the member the same tag
      referenceTag: TAG,
      nexus: { ids: { modId: 100, fileId } },
    },
  });

function makeLatestInstall(
  makeInstallManager: (overrides?: Partial<IDriverHarnessState>) => IInstallManagerHarness,
) {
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
    downloads: { "dl-5": archiveOf(5) },
    session: makeInstallState({
      activeSession: makeSession({
        sessionId: generateCollectionSessionId(COLLECTION, PROFILE),
        collectionId: COLLECTION,
        profileId: PROFILE,
        gameId: GAME,
        mods: {
          // what the old archive being on disk reconstructs to
          [modRuleId(latestRule)]: makeModInstallInfo({
            rule: latestRule,
            type: "requires",
            status: "downloaded",
            phase: 0,
          }),
        },
        totalRequired: 1,
        downloadedCount: 1,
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

/** Runs an install round with a requeue pass and returns the archives queued for installation. */
async function installedArchives(
  h: IInstallManagerHarness,
  updateLookup: () => Promise<unknown[]>,
  expected: number,
): Promise<string[]> {
  const lookup = vi.fn(updateLookup);
  h.api.emitAndAwait = ((event: string) =>
    event === "start-download-update" ? lookup() : Promise.resolve([])) as never;
  const started: string[] = [];
  const manager = internals(h.manager);
  manager.startQueuedInstallation = (_api: unknown, _dep: unknown, downloadId: string) => {
    started.push(downloadId);
  };
  // an install starts right away or waits for its phase, depending on where the round is
  const queued = () => [
    ...started,
    ...Array.from(manager.mPendingInstalls.keys(), (key) => key.replace(`${COLLECTION}:`, "")),
  ];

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
    await vi.waitFor(() => expect(lookup.mock.calls.length + queued().length).toBeGreaterThan(0));
    // the completion poll's backstop, which runs while the lookup may still be waiting
    const status = manager.checkCollectionPhaseStatus(h.api, COLLECTION, 0);
    manager.reQueueDownloadedMods(h.api, COLLECTION, status.allMods, 0);
    await vi.waitFor(() => expect(queued().length).toBeGreaterThanOrEqual(expected));
    return queued();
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
    const archives = await installedArchives(h, updateLookup, 1);

    expect(archives).toEqual(["dl-6"]);
  });

  imTest("installs nothing while the update lookup runs", async ({ makeInstallManager }) => {
    const h = makeLatestInstall(makeInstallManager);

    const archives = await installedArchives(h, () => new Promise(() => undefined), 0);

    expect(archives).toEqual([]);
  });
});
