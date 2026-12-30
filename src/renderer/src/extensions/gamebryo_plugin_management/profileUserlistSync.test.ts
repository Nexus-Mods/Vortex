import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { describe, expect, vi } from "vitest";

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
    expect(persistor.disable).toHaveBeenCalledTimes(1);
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

  test("a failed swap rejects and doesn't block the next one", async ({ makeGamebryo }) => {
    const { paths, persistor, sync, read } = await arrange(makeGamebryo, "saved");
    vi.mocked(persistor.disable).mockRejectedValueOnce(new Error("disable failed"));

    await expect(sync.swap(undefined, profile(true))).rejects.toThrow("disable failed");
    await sync.swap(undefined, profile(true));

    expect(await read(paths.active)).toBe("saved");
  });
});
