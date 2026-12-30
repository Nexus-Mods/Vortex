import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { describe, expect, onTestFinished, vi } from "vitest";

import { makeFakeLoot, makeProfile } from "../../test-utils/builders";
import { test, type IGamebryoFixtures } from "../../test-utils/gamebryoTest";
import { makeTempDir } from "../../test-utils/tempDir";
import type { IProfile } from "../profile_management/types/IProfile";
import init from "./index";
import { seams } from "./lootMocks";
import type * as ProfileUserlist from "./util/profileUserlist";
import UserlistPersistor from "./util/UserlistPersistor";

vi.mock(
  "../../util/webpack-hacks",
  async () => (await import("./lootMocks.js")).webpackHacksModule,
);
vi.mock(
  "../../util/getVortexPath",
  async () => (await import("./lootMocks.js")).getVortexPathModule,
);
vi.mock("./util/masterlist", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...(await import("./lootMocks.js")).masterlistModule,
}));
// how long restoring a profile's userlist on activation is held up
const restore = vi.hoisted(() => ({ delayMs: 0 }));
vi.mock("./util/profileUserlist", async (importOriginal) => {
  const original = await importOriginal<typeof ProfileUserlist>();
  const restoreUserlistForProfile: typeof original.restoreUserlistForProfile = async (profile) => {
    await new Promise((resolve) => setTimeout(resolve, restore.delayMs));
    await original.restoreUserlistForProfile(profile);
  };
  return { ...original, restoreUserlistForProfile };
});

const skyrim = makeProfile({
  id: "sky",
  gameId: "skyrimse",
  features: { local_loot_rules: true },
});
const fallout = makeProfile({
  id: "fo4",
  gameId: "fallout4",
  features: { local_loot_rules: true },
});

// the extension set up through its own init, with Skyrim's profile active on its own rules
async function arrange(makeGamebryo: IGamebryoFixtures["makeGamebryo"]) {
  seams.base = await makeTempDir("vortex-profile-switch-");
  seams.loot = makeFakeLoot();
  const userData = path.join(seams.base, "userData");
  const files = {
    "skyrimse/userlist.yaml": "globals: [sky-own]",
    "skyrimse/userlist.yaml.global": "globals: [sky-global]",
    "skyrimse/profiles/sky/userlist.yaml": "globals: [sky-own]",
    "fallout4/userlist.yaml": "globals: [fo4-global]",
    "fallout4/profiles/fo4/userlist.yaml": "globals: [fo4-own]",
  };
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(userData, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }

  const harness = makeGamebryo({
    gameId: skyrim.gameId,
    profileId: skyrim.id,
    gamePath: path.join(seams.base, "game"),
  });
  harness.setState((draft) => {
    draft.persistent.profiles = { sky: skyrim, fo4: fallout };
  });

  const setups: Array<() => unknown> = [];
  const registered: Record<string, unknown> = {
    api: harness.api,
    once: (cb: () => unknown) => setups.push(cb),
    optional: new Proxy({}, { get: () => () => undefined }),
  };
  init(
    new Proxy(registered, {
      get: (target, prop: string) => (prop in target ? target[prop] : () => undefined),
    }) as unknown as Parameters<typeof init>[0],
  );
  for (const setup of setups) {
    await setup();
  }

  const read = (relative: string) => readFile(path.join(userData, relative), "utf8");
  // what profile_management does before a switch: announce it, then run what was queued
  const leaveFor = async (next: IProfile | undefined) => {
    const queued: Array<() => PromiseLike<void>> = [];
    harness.emit("profile-will-change", next?.id, (cb: () => PromiseLike<void>) => queued.push(cb));
    for (const work of queued) {
      await work();
    }
  };
  return { harness, read, leaveFor };
}

describe("the extension's profile events", () => {
  test("switching to another game's profile swaps each game's own userlist", async ({
    makeGamebryo,
  }) => {
    const { read, leaveFor } = await arrange(makeGamebryo);

    await leaveFor(fallout);

    expect(await read("skyrimse/userlist.yaml")).toBe("globals: [sky-global]");
    expect(await read("skyrimse/profiles/sky/userlist.yaml")).toBe("globals: [sky-own]");
    expect(await read("fallout4/userlist.yaml")).toBe("globals: [fo4-own]");
    expect(await read("fallout4/userlist.yaml.global")).toBe("globals: [fo4-global]");
  });

  test("a profile that becomes active after an interrupted switch gets its rules back", async ({
    makeGamebryo,
  }) => {
    const { harness, read, leaveFor } = await arrange(makeGamebryo);
    await leaveFor(fallout);

    harness.emit("profile-did-change", skyrim.id);

    await vi.waitFor(async () => {
      expect(await read("skyrimse/userlist.yaml")).toBe("globals: [sky-own]");
    });
  });
  test("the plugin files are loaded only once the profile has its rules back", async ({
    makeGamebryo,
  }) => {
    const { harness, read, leaveFor } = await arrange(makeGamebryo);
    await leaveFor(fallout);
    restore.delayMs = 200;
    onTestFinished(() => {
      restore.delayMs = 0;
    });
    // the rules in place each time a persistor starts to read its file
    const seen: string[] = [];
    const { loadFiles } = UserlistPersistor.prototype;
    vi.spyOn(UserlistPersistor.prototype, "loadFiles").mockImplementation(
      function (this: UserlistPersistor, gameId) {
        seen.push(readFileSync(path.join(seams.base, "userData/skyrimse/userlist.yaml"), "utf8"));
        return loadFiles.call(this, gameId);
      },
    );

    harness.emit("profile-did-change", skyrim.id);

    await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen[0]).toBe("globals: [sky-own]");
    expect(await read("skyrimse/userlist.yaml")).toBe("globals: [sky-own]");
  });

  test("leaving a profile for none brings the global rules back", async ({ makeGamebryo }) => {
    const { read, leaveFor } = await arrange(makeGamebryo);

    await leaveFor(undefined);

    expect(await read("skyrimse/userlist.yaml")).toBe("globals: [sky-global]");
    expect(await read("skyrimse/profiles/sky/userlist.yaml")).toBe("globals: [sky-own]");
  });

  test("turning the option off for the active profile brings the global rules back", async ({
    makeGamebryo,
  }) => {
    const { harness, read } = await arrange(makeGamebryo);

    harness.setState((draft) => {
      draft.persistent.profiles.sky = { ...skyrim, features: { local_loot_rules: false } };
    });

    await vi.waitFor(async () => {
      expect(await read("skyrimse/userlist.yaml")).toBe("globals: [sky-global]");
    });
  });
});
