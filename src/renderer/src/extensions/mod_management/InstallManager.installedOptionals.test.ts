/**
 * A collection installed into a profile where some of its optional members are already installed
 * (by another profile, or an earlier revision of the collection). The members the player selected
 * have to end up enabled in that profile: the dependency gather only covers required rules and the
 * optional phase only drives members that still need a download, so without a dedicated step they
 * count as installed while staying disabled. Regression cover for CMTY-395.
 */
import { describe, expect, vi } from "vitest";

import {
  makeCollectionModInfo,
  makeDownload,
  makeMod,
  makeProfile,
  makeReference,
  makeRule,
  managerInternals as internals,
} from "../../test-utils/builders";
import type { IDriverHarnessState, IInstallManagerHarness } from "../../test-utils/harnessTypes";
import { test as imTest } from "../../test-utils/installManagerTest";
import InstallDriver from "../collections/util/InstallDriver";
import type { IModRule } from "./types/IMod";

vi.mock("../../util/log", () => {
  const log = vi.fn();
  return { default: log, log };
});

const GAME = "skyrimse";
const OLD_PROFILE = "prof-old";
const NEW_PROFILE = "prof-new";
const COLLECTION = "col-1";

const requiredRule = makeRule({
  type: "requires",
  reference: makeReference({ tag: "req-a", gameId: GAME }),
});

// what installRecommended persists once the player accepts the optionals
const selectedOptional = makeRule({
  type: "recommends",
  reference: makeReference({ tag: "opt-a", gameId: GAME }),
  ignored: false,
});

function installedMod(id: string, tag: string, archiveId = `dl-${id}`) {
  return makeMod({ id, archiveId, attributes: { referenceTag: tag } });
}

function setup(
  makeInstallManager: (overrides?: Partial<IDriverHarnessState>) => IInstallManagerHarness,
  opts: {
    rules?: IModRule[];
    extraMods?: ReturnType<typeof makeMod>[];
    newProfileEnabled?: string[];
    collectionType?: string;
  } = {},
) {
  const {
    rules = [requiredRule, selectedOptional],
    extraMods = [],
    newProfileEnabled = [],
    collectionType = "collection",
  } = opts;
  const mods = [
    installedMod("inst-req-a", "req-a"),
    installedMod("inst-opt-a", "opt-a"),
    ...extraMods,
  ];
  const enabledIn = (ids: string[]) =>
    Object.fromEntries(ids.map((id) => [id, { enabled: true, enabledTime: 0 }]));

  const h = makeInstallManager({
    profiles: {
      // the profile the collection was first installed to, where the optional was accepted
      [OLD_PROFILE]: makeProfile({
        id: OLD_PROFILE,
        gameId: GAME,
        modState: enabledIn(mods.map((mod) => mod.id)),
      }),
      // the profile it is being installed to now
      [NEW_PROFILE]: makeProfile({
        id: NEW_PROFILE,
        gameId: GAME,
        modState: enabledIn(newProfileEnabled),
      }),
    },
    mods: {
      [GAME]: {
        [COLLECTION]: makeMod({ id: COLLECTION, type: collectionType, rules }),
        ...Object.fromEntries(mods.map((mod) => [mod.id, mod])),
      },
    },
  });

  const run = () =>
    internals(h.manager).enableInstalledSelectedOptionals(
      h.api,
      h.getState().persistent.profiles[NEW_PROFILE],
      GAME,
      h.getState().persistent.mods[GAME][COLLECTION],
    );

  const enableActions = () =>
    h.dispatched
      .filter((action) => action.type === "SET_MOD_ENABLED")
      .map((action) => action.payload);

  return { h, run, enableActions };
}

describe("enabling installed optional collection members in the target profile", () => {
  imTest(
    "a selected optional installed by another profile is enabled in the new one",
    async ({ makeInstallManager }) => {
      const { run, enableActions } = setup(makeInstallManager);

      run();

      expect(enableActions()).toEqual([
        { profileId: NEW_PROFILE, modId: "inst-opt-a", enable: true },
      ]);
    },
  );

  imTest("required members are left to the dependency install", async ({ makeInstallManager }) => {
    const { run, enableActions } = setup(makeInstallManager, { rules: [requiredRule] });

    run();

    expect(enableActions()).toEqual([]);
  });

  imTest("a skipped optional is not enabled", async ({ makeInstallManager }) => {
    const skipped = makeRule({ ...selectedOptional, ignored: true });
    const { run, enableActions } = setup(makeInstallManager, {
      rules: [requiredRule, skipped],
    });

    run();

    expect(enableActions()).toEqual([]);
  });

  imTest(
    "an undecided optional is enabled, as the dependency gather would install it",
    async ({ makeInstallManager }) => {
      // one rule decides "selected" for both the members to install and those to enable, so an
      // undecided optional doesn't end up on or off depending on whether it was installed already
      const undecided = makeRule({ ...selectedOptional, ignored: undefined });
      const { run, enableActions } = setup(makeInstallManager, {
        rules: [requiredRule, undecided],
      });

      run();

      expect(enableActions()).toEqual([
        { profileId: NEW_PROFILE, modId: "inst-opt-a", enable: true },
      ]);
    },
  );

  imTest(
    "an optional already enabled in the profile dispatches nothing",
    async ({ makeInstallManager }) => {
      const { run, enableActions } = setup(makeInstallManager, {
        newProfileEnabled: ["inst-opt-a"],
      });

      run();

      expect(enableActions()).toEqual([]);
    },
  );

  imTest(
    "a selected optional that is not installed is left to the optional phase",
    async ({ makeInstallManager }) => {
      const notInstalled = makeRule({
        type: "recommends",
        reference: makeReference({ tag: "opt-missing", gameId: GAME }),
        ignored: false,
      });
      const { run, enableActions } = setup(makeInstallManager, {
        rules: [requiredRule, notInstalled],
      });

      run();

      expect(enableActions()).toEqual([]);
    },
  );

  imTest(
    "an enabled variant of the same archive is disabled in that profile only",
    async ({ makeInstallManager }) => {
      // another install of the optional's archive, e.g. with different installer options
      const variant = makeMod({
        id: "inst-opt-a+variant",
        archiveId: "dl-inst-opt-a",
        attributes: { referenceTag: "other" },
      });
      const { run, enableActions } = setup(makeInstallManager, {
        extraMods: [variant],
        newProfileEnabled: [variant.id],
      });

      run();

      expect(enableActions()).toEqual([
        { profileId: NEW_PROFILE, modId: variant.id, enable: false },
        { profileId: NEW_PROFILE, modId: "inst-opt-a", enable: true },
      ]);
    },
  );

  imTest(
    "the recommendations of an ordinary mod are never auto-enabled",
    async ({ makeInstallManager }) => {
      const { run, enableActions } = setup(makeInstallManager, { collectionType: "" });

      run();

      expect(enableActions()).toEqual([]);
    },
  );
});

/**
 * The ticket's steps through the real InstallDriver and InstallManager on one event bus: a
 * collection installed into profile A with its optionals accepted, then installed into profile B.
 * Only the download/install pipeline (installDependenciesImpl) is stubbed: every member is already
 * installed, so it would have nothing to do.
 */
describe("installing a collection into a second profile", () => {
  async function startInNewProfile(
    makeInstallManager: (overrides?: Partial<IDriverHarnessState>) => IInstallManagerHarness,
  ) {
    const collection = makeMod({
      id: COLLECTION,
      type: "collection",
      archiveId: `dl-${COLLECTION}`,
      installationPath: `mods/${COLLECTION}`,
      // the optional's ignored:false is what accepting it in profile A left on the collection mod
      rules: [requiredRule, selectedOptional],
    });
    const download = makeDownload({
      id: collection.archiveId,
      state: "finished",
      localPath: `${COLLECTION}.7z`,
      modInfo: makeCollectionModInfo({ collectionId: 1, gameId: GAME }),
    });
    const members = [installedMod("inst-req-a", "req-a"), installedMod("inst-opt-a", "opt-a")];
    const h = makeInstallManager({
      profiles: {
        [OLD_PROFILE]: makeProfile({
          id: OLD_PROFILE,
          gameId: GAME,
          modState: Object.fromEntries(
            [COLLECTION, ...members.map((mod) => mod.id)].map((id) => [
              id,
              { enabled: true, enabledTime: 0 },
            ]),
          ),
        }),
        [NEW_PROFILE]: makeProfile({ id: NEW_PROFILE, gameId: GAME, modState: {} }),
      },
      mods: {
        [GAME]: {
          [COLLECTION]: collection,
          ...Object.fromEntries(members.map((mod) => [mod.id, mod])),
        },
      },
      downloads: { [download.id]: download },
    });
    vi.spyOn(internals(h.manager), "installDependenciesImpl").mockResolvedValue(undefined);

    // what the mod_management extension wires the event to
    const passes: Array<Promise<void>> = [];
    h.api.events.on(
      "install-dependencies",
      (profileId: string, gameId: string, modIds: string[], silent?: boolean) => {
        const profile = h.getState().persistent.profiles[profileId];
        for (const modId of modIds) {
          passes.push(
            h.manager.installDependencies(h.api as never, profile, gameId, modId, silent === true),
          );
        }
      },
    );

    const driver = new InstallDriver(h.api as never);
    await driver.start(h.getState().persistent.profiles[NEW_PROFILE], collection);
    await driver.continue();
    await Promise.all(passes);

    // the harness records profile writes without reducing them, so read the last write for the mod
    const enabledInNew = (modId: string) =>
      h.dispatched
        .filter((action) => action.type === "SET_MOD_ENABLED")
        .map((action) => action.payload as { profileId: string; modId: string; enable: boolean })
        .filter((payload) => payload.profileId === NEW_PROFILE && payload.modId === modId)
        .at(-1)?.enable === true;
    const optionalIgnored = () =>
      h
        .getState()
        .persistent.mods[GAME][COLLECTION].rules?.find((rule) => rule.reference.tag === "opt-a")
        ?.ignored;
    return { driver, passes, passCount: () => passes.length, enabledInNew, optionalIgnored };
  }

  imTest(
    "the optionals stay off until the player accepts them in the new profile",
    async ({ makeInstallManager }) => {
      const { passCount, enabledInNew, optionalIgnored } =
        await startInNewProfile(makeInstallManager);

      // the first pass ran, and the "yes" from profile A didn't carry over to profile B: skipping
      // the prompt at this point leaves the optional off
      expect(passCount()).toBe(1);
      expect(optionalIgnored()).toBe(true);
      expect(enabledInNew("inst-opt-a")).toBe(false);
    },
  );

  imTest(
    "accepting all optionals enables the ones another profile installed",
    async ({ makeInstallManager }) => {
      const { driver, passes, enabledInNew } = await startInNewProfile(makeInstallManager);

      driver.installRecommended();
      await Promise.all(passes);

      expect(enabledInNew("inst-opt-a")).toBe(true);
    },
  );
});
