import type * as FsPromises from "node:fs/promises";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { beforeEach, describe, expect, vi } from "vitest";

import { makeFakePersistor, makeProfile } from "../../test-utils/builders";
import { test, type IGamebryoFixtures } from "../../test-utils/gamebryoTest";
import { makeTempDir } from "../../test-utils/tempDir";
import type { IProfile } from "../profile_management/types/IProfile";
import { makeProfileUserlistSync } from "./profileUserlistSync";
import { initGameSupport } from "./util/gameSupport";
import { userlistPaths } from "./util/profileUserlist";

// the userlists live under Vortex's userData folder; point it at a per-test directory
const vortexPaths = vi.hoisted(() => ({ userData: "" }));
vi.mock("../../util/getVortexPath", () => ({ default: () => vortexPaths.userData }));

// how many more times recording that the profile owns the active userlist fails, as it does while
// a virus scanner holds the file
const locked = vi.hoisted(() => ({ times: 0 }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof FsPromises>();
  const rename: typeof original.rename = async (from, to) => {
    if (locked.times > 0 && (await original.readFile(from, "utf8")) === "profile:sky") {
      --locked.times;
      throw Object.assign(new Error("file is locked"), { code: "EPERM" });
    }
    return original.rename(from, to);
  };
  const mocked = { ...original, rename };
  return { ...mocked, default: mocked };
});
beforeEach(() => {
  locked.times = 0;
});

const GAME_ID = "skyrimse";
const PROFILE_ID = "sky";

const profile = (local: boolean, overrides: Partial<IProfile> = {}): IProfile =>
  makeProfile({
    id: PROFILE_ID,
    gameId: GAME_ID,
    features: { local_loot_rules: local },
    ...overrides,
  });
const profiles = (local: boolean) => ({ [PROFILE_ID]: profile(local) });

// the active Skyrim profile on its game's global rules, with the given rules saved for it
async function arrange(makeGamebryo: IGamebryoFixtures["makeGamebryo"], saved?: string) {
  vortexPaths.userData = await makeTempDir("vortex-userlist-sync-");
  const harness = makeGamebryo({
    gameId: GAME_ID,
    profileId: PROFILE_ID,
    gamePath: path.join(vortexPaths.userData, "game"),
  });
  await initGameSupport(harness.api);

  const paths = userlistPaths(GAME_ID);
  const copy = paths.profileFile(profile(true));
  await mkdir(path.dirname(copy), { recursive: true });
  await writeFile(paths.active, "global");
  if (saved !== undefined) {
    await writeFile(copy, saved);
  }

  const persistor = makeFakePersistor();
  const sync = makeProfileUserlistSync(harness.api, persistor);
  const read = (file: string) => readFile(file, "utf8");
  return { harness, paths, copy, persistor, sync, read };
}

describe("makeProfileUserlistSync", () => {
  test("turning the option on seeds the profile from the global rules", async ({
    makeGamebryo,
  }) => {
    const { paths, copy, persistor, sync, read } = await arrange(makeGamebryo);

    await sync.profilesChanged(profiles(false), profiles(true));

    expect(await read(paths.active)).toBe("global");
    expect(await read(paths.globalBackup)).toBe("global");
    expect(await read(copy)).toBe("global");
    expect(persistor.loadFiles).toHaveBeenCalledWith(GAME_ID);
  });

  test("turning the option off and on again brings the profile's rules back", async ({
    makeGamebryo,
  }) => {
    const { paths, copy, persistor, sync, read } = await arrange(makeGamebryo);
    await sync.profilesChanged(profiles(false), profiles(true));
    await writeFile(paths.active, "edited");

    await sync.profilesChanged(profiles(true), profiles(false));
    expect(await read(paths.active)).toBe("global");
    expect(await read(copy)).toBe("edited");

    await sync.profilesChanged(profiles(false), profiles(true));
    expect(await read(paths.active)).toBe("edited");
    expect(await read(paths.globalBackup)).toBe("global");
    expect(persistor.loadFiles).toHaveBeenCalledTimes(3);
  });

  test("an edit still waiting to be written when the option goes off stays with the profile", async ({
    makeGamebryo,
  }) => {
    const { paths, copy, persistor, sync, read } = await arrange(makeGamebryo);
    await sync.profilesChanged(profiles(false), profiles(true));
    // disabling the persistor waits for the writes it has queued
    vi.mocked(persistor.disable).mockImplementationOnce(() => writeFile(paths.active, "edited"));

    await sync.profilesChanged(profiles(true), profiles(false));

    expect(await read(copy)).toBe("edited");
    expect(await read(paths.active)).toBe("global");
  });

  test("loads the userlist again when the swap for a toggle fails", async ({ makeGamebryo }) => {
    const { copy, persistor, sync } = await arrange(makeGamebryo);
    // a folder where the profile's copy goes, so it can't be written
    await mkdir(copy);

    await sync.profilesChanged(profiles(true), profiles(false));

    expect(persistor.disable).toHaveBeenCalledTimes(1);
    expect(persistor.loadFiles).toHaveBeenCalledWith(GAME_ID);
  });

  test("a toggle that fails once is tried again before the userlist is loaded", async ({
    makeGamebryo,
  }) => {
    const { harness, paths, persistor, sync, read } = await arrange(makeGamebryo, "saved");
    locked.times = 1;

    await sync.profilesChanged(profiles(false), profiles(true));

    expect(await read(paths.owner)).toBe("profile:sky");
    expect(await read(paths.active)).toBe("saved");
    expect(persistor.loadFiles).toHaveBeenCalledTimes(1);
    expect(harness.errorNotifications).toEqual([]);
  });

  test("a toggle that keeps failing is reported, and edits made after it are kept", async ({
    makeGamebryo,
  }) => {
    const { harness, paths, sync, read } = await arrange(makeGamebryo, "saved");
    // swaps that worked before don't make what a failed one leaves behind safe to drop
    await sync.profilesChanged(profiles(false), profiles(true));
    await sync.profilesChanged(profiles(true), profiles(false));
    locked.times = 2;

    await sync.profilesChanged(profiles(false), profiles(true));
    expect(harness.errorNotifications).toHaveLength(1);
    await writeFile(paths.active, "edited");
    await sync.swap(profile(true), profile(false, { id: "other" }));

    expect(await read(paths.active)).toBe("global");
    expect(await read(`${paths.active}.bak`)).toBe("edited");
  });

  test("ignores changes that don't touch the option", async ({ makeGamebryo }) => {
    const { paths, persistor, sync, read } = await arrange(makeGamebryo, "saved");

    await sync.profilesChanged(profiles(true), {
      [PROFILE_ID]: profile(true, { name: "Renamed" }),
    });
    await sync.profilesChanged({ [PROFILE_ID]: profile(false, { features: {} }) }, profiles(false));

    expect(await read(paths.active)).toBe("global");
    expect(persistor.loadFiles).not.toHaveBeenCalled();
  });

  test("a switch right after a toggle waits for it and is left to load the files", async ({
    makeGamebryo,
  }) => {
    const { harness, paths, copy, persistor, sync, read } = await arrange(makeGamebryo, "saved");
    harness.setState((draft) => {
      draft.settings.profiles.nextProfileId = "other";
    });

    const toggled = sync.profilesChanged(profiles(false), profiles(true));
    const swapped = sync.swap(profile(true), profile(false, { id: "other" }));
    await Promise.all([toggled, swapped]);

    expect(await read(paths.active)).toBe("global");
    expect(await read(copy)).toBe("saved");
    expect(persistor.loadFiles).not.toHaveBeenCalled();
  });

  test("activating a profile gives it its rules back after an interrupted switch", async ({
    makeGamebryo,
  }) => {
    const { paths, sync, read } = await arrange(makeGamebryo, "saved");
    await sync.swap(undefined, profile(true));
    await sync.swap(profile(true), undefined);
    expect(await read(paths.active)).toBe("global");

    await sync.activated(profile(true));

    expect(await read(paths.active)).toBe("saved");
  });

  test("activating a profile waits for a switch that is still running", async ({
    makeGamebryo,
  }) => {
    const { paths, sync, read } = await arrange(makeGamebryo, "saved");
    await sync.swap(undefined, profile(true));

    const left = sync.swap(profile(true), undefined);
    const activated = sync.activated(profile(true));
    await Promise.all([left, activated]);

    expect(await read(paths.active)).toBe("saved");
  });

  test("ignores the option on a game without plugin management", async ({ makeGamebryo }) => {
    const { persistor, sync } = await arrange(makeGamebryo);
    const other = (local: boolean) => ({
      [PROFILE_ID]: profile(local, { gameId: "stardewvalley" }),
    });

    await sync.profilesChanged(other(false), other(true));

    expect(persistor.disable).not.toHaveBeenCalled();
  });

  test("a failed swap rejects and doesn't block the next one", async ({ makeGamebryo }) => {
    const { paths, persistor, sync, read } = await arrange(makeGamebryo, "saved");
    vi.mocked(persistor.disable).mockRejectedValueOnce(new Error("disable failed"));

    await expect(sync.swap(undefined, profile(true))).rejects.toThrow("disable failed");
    await sync.swap(undefined, profile(true));

    expect(await read(paths.active)).toBe("saved");
  });
});
