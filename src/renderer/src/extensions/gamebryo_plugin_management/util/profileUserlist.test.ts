import type * as FsPromises from "node:fs/promises";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { describe, expect, it, vi } from "vitest";

import { log } from "../../../logging";
import { makeProfile } from "../../../test-utils/builders";
import { makeTempDir } from "../../../test-utils/tempDir";
import type { IProfile } from "../../profile_management/types/IProfile";
import { profilePath } from "../../profile_management/util/manage";

// the userlist lives under Vortex's userData folder; point it at a per-test directory
const vortexPaths = vi.hoisted(() => ({ userData: "" }));
vi.mock("../../../util/getVortexPath", () => ({ default: () => vortexPaths.userData }));

vi.mock("../../../logging", () => ({ log: vi.fn() }));

// the owner whose owner file can't be written: the write empties the file and stops there, as it
// does when Vortex is killed in the middle of it
const interrupted = vi.hoisted(() => ({ owner: undefined as string | undefined }));
vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof FsPromises>();
  const writeOrFail: typeof original.writeFile = (file, data, options) =>
    interrupted.owner !== undefined && data === interrupted.owner
      ? original.writeFile(file, "").then(() => Promise.reject(new Error("write interrupted")))
      : original.writeFile(file, data, options);
  const mocked = { ...original, writeFile: writeOrFail };
  return { ...mocked, default: mocked };
});

import {
  restoreUserlistForProfile,
  saveUserlistCopy,
  swapUserlistForProfile,
  userlistPaths,
} from "./profileUserlist";

const GAME_ID = "skyrimse";

const plainProfile = (id: string): IProfile => makeProfile({ id, gameId: GAME_ID });
const localRulesProfile = (id: string, overrides: Partial<IProfile> = {}): IProfile =>
  makeProfile({ id, gameId: GAME_ID, features: { local_loot_rules: true }, ...overrides });
// the profile folders depend on the ids alone, whatever features a profile carries
const profileA = plainProfile("a");
const profileB = plainProfile("b");

const missing = (file: string) => expect(stat(file)).rejects.toMatchObject({ code: "ENOENT" });

// a userData folder holding the given files, keyed by path relative to the game folder
async function arrange(files: Record<string, string> = {}) {
  vortexPaths.userData = await makeTempDir("vortex-userlist-");
  const gameDir = path.join(vortexPaths.userData, GAME_ID);
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(gameDir, relative);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  const paths = userlistPaths(GAME_ID);
  const read = (file: string) => readFile(file, "utf8");
  return { paths, read };
}

describe("swapUserlistForProfile", () => {
  it("saves a local-rules profile's rules and restores the global rules on leaving it", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-rules",
      "userlist.yaml.global": "global",
    });

    await swapUserlistForProfile(localRulesProfile("a"), plainProfile("b"));

    expect(await read(paths.profileFile(profileA))).toBe("a-rules");
    expect(await read(paths.active)).toBe("global");
  });

  it("backs up the global rules and seeds a local-rules profile from them the first time", async () => {
    const { paths, read } = await arrange({ "userlist.yaml": "global" });

    await swapUserlistForProfile(plainProfile("a"), localRulesProfile("b"));

    expect(await read(paths.globalBackup)).toBe("global");
    expect(await read(paths.profileFile(profileB))).toBe("global");
    expect(await read(paths.active)).toBe("global");
  });

  it("restores a local-rules profile's saved rules on entering it", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "global",
      "profiles/b/userlist.yaml": "b-rules",
    });

    await swapUserlistForProfile(plainProfile("a"), localRulesProfile("b"));

    expect(await read(paths.active)).toBe("b-rules");
    expect(await read(paths.globalBackup)).toBe("global");
  });

  it("swaps the rules between two local-rules profiles without touching the global backup", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-rules",
      "profiles/b/userlist.yaml": "b-rules",
    });

    await swapUserlistForProfile(localRulesProfile("a"), localRulesProfile("b"));

    expect(await read(paths.profileFile(profileA))).toBe("a-rules");
    expect(await read(paths.active)).toBe("b-rules");
    await missing(paths.globalBackup);
  });

  it("drops the rules of a profile that is being removed and restores the global ones", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-rules",
      "userlist.yaml.global": "global",
    });

    await swapUserlistForProfile(
      localRulesProfile("a", { pendingRemove: true }),
      plainProfile("b"),
    );

    await missing(paths.profileFile(profileA));
    expect(await read(paths.active)).toBe("global");
  });

  it("leaves the files alone when neither profile keeps its own rules", async () => {
    const { paths, read } = await arrange({ "userlist.yaml": "global" });

    await swapUserlistForProfile(plainProfile("a"), plainProfile("b"));

    expect(await read(paths.active)).toBe("global");
    await missing(paths.globalBackup);
    await missing(profilePath(profileA));
  });

  it("enters a local-rules profile for the first time without any userlist on disk", async () => {
    const { paths } = await arrange();

    await swapUserlistForProfile(plainProfile("a"), localRulesProfile("b"));

    expect((await stat(profilePath(profileB))).isDirectory()).toBe(true);
    await missing(paths.profileFile(profileB));
    await missing(paths.active);
  });
});

describe("swapUserlistForProfile when the global backup is missing", () => {
  it("doesn't turn the rules of the profile being left into the global ones", async () => {
    const { paths, read } = await arrange({ "userlist.yaml": "a-rules" });

    await swapUserlistForProfile(localRulesProfile("a"), plainProfile("b"));

    expect(await read(paths.profileFile(profileA))).toBe("a-rules");
    await missing(paths.active);
  });

  it("keeps the only copy of the active rules when the profile being removed may not own them", async () => {
    // 2.12 made no backup when it entered a profile from another game, so these are the global rules
    const { paths, read } = await arrange({ "userlist.yaml": "global" });

    await swapUserlistForProfile(localRulesProfile("a", { pendingRemove: true }), undefined);

    expect(await read(`${paths.active}.bak`)).toBe("global");
    await missing(paths.active);
  });

  it("drops the rules of a removed profile that are certain to be its own", async () => {
    const { paths } = await arrange({ "profiles/a/userlist.yaml": "a-rules" });
    await swapUserlistForProfile(plainProfile("b"), localRulesProfile("a"));

    await swapUserlistForProfile(localRulesProfile("a", { pendingRemove: true }), undefined);

    await missing(paths.active);
    await missing(`${paths.active}.bak`);
  });
});

// up to 2.12 a game's files were left alone when one of its profiles was entered from another game,
// so the active file can hold newer global rules than the backup
describe("swapUserlistForProfile when the global backup is older than the active rules", () => {
  const files = { "userlist.yaml": "global-v2", "userlist.yaml.global": "global-v1" };

  it("keeps the active rules when the profile being removed may not own them", async () => {
    const { paths, read } = await arrange(files);

    await swapUserlistForProfile(localRulesProfile("a", { pendingRemove: true }), undefined);

    expect(await read(paths.active)).toBe("global-v1");
    expect(await read(`${paths.active}.bak`)).toBe("global-v2");
  });

  it("doesn't count on the copy in a profile folder that is being removed", async () => {
    const { paths, read } = await arrange({ ...files, "profiles/a/userlist.yaml": "global-v2" });

    await swapUserlistForProfile(localRulesProfile("a", { pendingRemove: true }), undefined);

    expect(await read(`${paths.active}.bak`)).toBe("global-v2");
  });
});

describe("swapUserlistForProfile entering a profile without saved rules", () => {
  it("seeds it from the global rules, not from the profile being left", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-rules",
      "userlist.yaml.global": "global",
    });

    await swapUserlistForProfile(localRulesProfile("a"), localRulesProfile("b"));

    expect(await read(paths.profileFile(profileA))).toBe("a-rules");
    expect(await read(paths.profileFile(profileB))).toBe("global");
    expect(await read(paths.active)).toBe("global");
  });
});

describe("a swap that can't record the new owner", () => {
  // profile a keeps its own rules, profile b uses the global ones
  const files = { "userlist.yaml.global": "global", "profiles/a/userlist.yaml": "a-rules" };

  async function swapWithInterruptedOwner(owner: string, from: IProfile, to: IProfile) {
    interrupted.owner = owner;
    try {
      await expect(swapUserlistForProfile(from, to)).rejects.toThrow("write interrupted");
    } finally {
      interrupted.owner = undefined;
    }
  }

  it("keeps the global rules when the profile is entered again", async () => {
    const { paths, read } = await arrange({
      ...files,
      "userlist.yaml": "global",
      "userlist.yaml.owner": "global",
    });

    await swapWithInterruptedOwner("profile:a", plainProfile("b"), localRulesProfile("a"));
    await restoreUserlistForProfile(localRulesProfile("a"));

    expect(await read(paths.globalBackup)).toBe("global");
    expect(await read(paths.active)).toBe("a-rules");
    expect(await read(paths.owner)).toBe("profile:a");
  });

  it("keeps the profile's rules when Vortex restarts on the profile being left", async () => {
    const { paths, read } = await arrange({
      ...files,
      "userlist.yaml": "a-rules",
      "userlist.yaml.owner": "profile:a",
    });

    await swapWithInterruptedOwner("global", localRulesProfile("a"), plainProfile("b"));
    await restoreUserlistForProfile(localRulesProfile("a"));
    expect(await read(paths.active)).toBe("a-rules");

    await swapUserlistForProfile(localRulesProfile("a"), plainProfile("b"));
    expect(await read(paths.profileFile(profileA))).toBe("a-rules");
    expect(await read(paths.active)).toBe("global");
  });
});

describe("restoreUserlistForProfile after a swap that never recorded the new owner", () => {
  const files = {
    "userlist.yaml.global": "global",
    "userlist.yaml.owner": "none",
    "profiles/a/userlist.yaml": "a-rules",
    "profiles/b/userlist.yaml": "b-rules",
  };

  it("keeps rules edited since then", async () => {
    const { paths, read } = await arrange({ ...files, "userlist.yaml": "edited" });

    await restoreUserlistForProfile(localRulesProfile("a"));

    expect(await read(paths.active)).toBe("a-rules");
    expect(await read(`${paths.active}.bak`)).toBe("edited");
  });

  it.each(["global", "a-rules", "b-rules"])(
    "keeps nothing when %s is saved already",
    async (rules) => {
      const { paths } = await arrange({ ...files, "userlist.yaml": rules });

      await restoreUserlistForProfile(localRulesProfile("a"));

      await missing(`${paths.active}.bak`);
    },
  );
});

describe("a swap that can't save the rules of a game without an owner file", () => {
  it("saves them to their profile when the next one is activated", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-latest",
      "userlist.yaml.global": "global",
    });
    const copy = paths.profileFile(profileA);
    await mkdir(copy, { recursive: true });
    await expect(
      swapUserlistForProfile(localRulesProfile("a"), plainProfile("b")),
    ).rejects.toThrow();
    await rm(copy, { recursive: true });

    await restoreUserlistForProfile(plainProfile("b"));

    expect(await read(copy)).toBe("a-latest");
    expect(await read(paths.active)).toBe("global");
    expect(await read(paths.globalBackup)).toBe("global");
  });
});

// 2.12 switches profiles without updating the owner file
describe("restoreUserlistForProfile after going back to 2.12 and updating again", () => {
  it("keeps the rules of the profile the owner file wrongly names", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "global-edited",
      "userlist.yaml.global": "global",
      "userlist.yaml.owner": "profile:a",
      "profiles/a/userlist.yaml": "a-rules",
    });

    await restoreUserlistForProfile(plainProfile("b"));

    expect(await read(`${paths.profileFile(profileA)}.bak`)).toBe("a-rules");
  });

  it("keeps the active rules when the profile the owner file names was deleted", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "global-v2",
      "userlist.yaml.global": "global-v1",
      "userlist.yaml.owner": "profile:a",
    });

    await restoreUserlistForProfile(plainProfile("b"));

    expect(await read(`${paths.active}.bak`)).toBe("global-v2");
  });

  it("keeps the global rules when the owner file wrongly says they are active", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-edited",
      "userlist.yaml.global": "global",
      "userlist.yaml.owner": "global",
      "profiles/a/userlist.yaml": "a-rules",
    });

    await restoreUserlistForProfile(localRulesProfile("a"));

    expect(await read(`${paths.globalBackup}.bak`)).toBe("global");
  });

  it("keeps the latest global rules when older ones were kept before", async () => {
    const { paths, read } = await arrange({
      "userlist.yaml": "a-edited",
      "userlist.yaml.global": "global-v2",
      "userlist.yaml.global.bak": "global-v1",
      "userlist.yaml.owner": "global",
      "profiles/a/userlist.yaml": "a-rules",
    });

    await restoreUserlistForProfile(localRulesProfile("a"));

    expect(await read(`${paths.globalBackup}.bak`)).toBe("global-v1");
    expect(await read(`${paths.globalBackup}.bak.1`)).toBe("global-v2");
  });
});

describe("swapUserlistForProfile between two games", () => {
  const skyrim = (local: boolean, id = "sky"): IProfile =>
    makeProfile({ id, gameId: "skyrimse", features: { local_loot_rules: local } });
  const fallout = (local: boolean): IProfile =>
    makeProfile({ id: "fo4", gameId: "fallout4", features: { local_loot_rules: local } });

  // a userData folder holding the given files, keyed by path relative to it; `files` reads back
  // every userlist file there is, leaving out the owner files
  async function arrangeGames(initial: Record<string, string>) {
    vortexPaths.userData = await makeTempDir("vortex-userlist-");
    for (const [relative, content] of Object.entries(initial)) {
      const file = path.join(vortexPaths.userData, relative);
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, content);
    }
    const files = async (): Promise<Record<string, string>> => {
      const entries = await readdir(vortexPaths.userData, { recursive: true, withFileTypes: true });
      const found = entries
        .filter((entry) => entry.isFile() && !entry.name.endsWith(".owner"))
        .map((entry) => path.join(entry.parentPath, entry.name));
      return Object.fromEntries(
        await Promise.all(
          found.map(async (file) => [
            path.relative(vortexPaths.userData, file).replaceAll(path.sep, "/"),
            await readFile(file, "utf8"),
          ]),
        ),
      );
    };
    return { files };
  }

  it("keeps each game's rules apart when both profiles have their own", async () => {
    // Skyrim is active, so its userlist holds the profile's rules; Fallout 4's holds the global ones
    const { files } = await arrangeGames({
      "skyrimse/userlist.yaml": "sky-rules",
      "skyrimse/userlist.yaml.global": "sky-global",
      "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml": "fo4-global",
      "fallout4/userlist.yaml.global": "fo4-global",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
    });
    const falloutActive = {
      "skyrimse/userlist.yaml": "sky-global",
      "skyrimse/userlist.yaml.global": "sky-global",
      "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml": "fo4-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
    };

    await swapUserlistForProfile(skyrim(true), fallout(true));
    expect(await files()).toEqual(falloutActive);

    await swapUserlistForProfile(fallout(true), skyrim(true));
    expect(await files()).toEqual({
      ...falloutActive,
      "skyrimse/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml": "fo4-global",
    });

    await swapUserlistForProfile(skyrim(true), fallout(true));
    expect(await files()).toEqual(falloutActive);
  });

  it("leaves the outgoing game alone when only the incoming profile has its own rules", async () => {
    const { files } = await arrangeGames({
      "skyrimse/userlist.yaml": "sky-global",
      "fallout4/userlist.yaml": "fo4-global",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
    });

    await swapUserlistForProfile(skyrim(false), fallout(true));

    expect(await files()).toEqual({
      "skyrimse/userlist.yaml": "sky-global",
      "fallout4/userlist.yaml": "fo4-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
    });
  });

  it("leaves the incoming game alone when only the outgoing profile has its own rules", async () => {
    const { files } = await arrangeGames({
      "skyrimse/userlist.yaml": "sky-rules",
      "skyrimse/userlist.yaml.global": "sky-global",
      "fallout4/userlist.yaml": "fo4-global",
    });

    await swapUserlistForProfile(skyrim(true), fallout(false));

    expect(await files()).toEqual({
      "skyrimse/userlist.yaml": "sky-global",
      "skyrimse/userlist.yaml.global": "sky-global",
      "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml": "fo4-global",
    });
  });

  it("seeds a profile entered for the first time from its own game's rules", async () => {
    const { files } = await arrangeGames({
      "skyrimse/userlist.yaml": "sky-global",
      "fallout4/userlist.yaml": "fo4-global",
    });

    await swapUserlistForProfile(skyrim(false), fallout(true));

    expect(await files()).toEqual({
      "skyrimse/userlist.yaml": "sky-global",
      "fallout4/userlist.yaml": "fo4-global",
      "fallout4/userlist.yaml.global": "fo4-global",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-global",
    });
  });

  it("changes nothing when neither profile has its own rules", async () => {
    const initial = { "skyrimse/userlist.yaml": "sky", "fallout4/userlist.yaml": "fo4" };
    const { files } = await arrangeGames(initial);

    await swapUserlistForProfile(skyrim(false), fallout(false));

    expect(await files()).toEqual(initial);
  });

  // Skyrim active with its own rules, Fallout 4 on its global ones
  const settled = {
    "skyrimse/userlist.yaml": "sky-rules",
    "skyrimse/userlist.yaml.global": "sky-global",
    "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
    "fallout4/userlist.yaml": "fo4-global",
    "fallout4/userlist.yaml.global": "fo4-global",
    "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
  };

  it("keeps the global rules when a failed switch is retried", async () => {
    const { files } = await arrangeGames(settled);

    // a failed deployment leaves no profile active after the swap
    await swapUserlistForProfile(skyrim(true), fallout(true));
    await swapUserlistForProfile(undefined, fallout(true));
    expect(await files()).toMatchObject({
      "fallout4/userlist.yaml": "fo4-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
    });

    await swapUserlistForProfile(fallout(true), fallout(false));
    expect(await files()).toMatchObject({ "fallout4/userlist.yaml": "fo4-global" });
  });

  it("saves to the right profile when another is entered after a failed switch", async () => {
    const { files } = await arrangeGames({
      ...settled,
      "fallout4/profiles/other/userlist.yaml": "other-rules",
    });

    await swapUserlistForProfile(skyrim(true), fallout(true));
    await swapUserlistForProfile(undefined, { ...fallout(true), id: "other" });

    expect(await files()).toMatchObject({
      "fallout4/userlist.yaml": "other-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
    });
  });

  it("does not bring back a profile deleted after a failed switch to it", async () => {
    const { files } = await arrangeGames(settled);
    await swapUserlistForProfile(skyrim(true), fallout(true));
    await rm(profilePath(fallout(true)), { recursive: true });

    await swapUserlistForProfile(undefined, fallout(false));

    const after = await files();
    expect(after).toMatchObject({
      "fallout4/userlist.yaml": "fo4-global",
      "fallout4/userlist.yaml.global": "fo4-global",
    });
    expect(after).not.toHaveProperty(["fallout4/profiles/fo4/userlist.yaml"]);
  });

  it("gives the active profile its rules back after Vortex closed mid-switch", async () => {
    const { files } = await arrangeGames(settled);
    await swapUserlistForProfile(skyrim(true), fallout(true));

    // Vortex starts with Skyrim still active
    await restoreUserlistForProfile(skyrim(true));
    expect(await files()).toMatchObject({ "skyrimse/userlist.yaml": "sky-rules" });

    await swapUserlistForProfile(skyrim(true), fallout(true));
    expect(await files()).toMatchObject({
      "skyrimse/userlist.yaml": "sky-global",
      "skyrimse/userlist.yaml.global": "sky-global",
      "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml": "fo4-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
    });
  });

  it("leaves the files alone on activation when it isn't known whose rules are active", async () => {
    const { files } = await arrangeGames(settled);
    await restoreUserlistForProfile(skyrim(true));
    await restoreUserlistForProfile(fallout(true));
    expect(await files()).toEqual(settled);
  });

  it("keeps the good copies when 2.12 mixed up two games the owner files still seem right for", async () => {
    // this version entered Fallout 4, then 2.12 switched to Skyrim and back
    const { files } = await arrangeGames({
      "skyrimse/userlist.yaml": "fo4-rules",
      "skyrimse/userlist.yaml.global": "sky-global",
      "skyrimse/userlist.yaml.owner": "global",
      "skyrimse/profiles/sky/userlist.yaml": "sky-global",
      "fallout4/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
      "fallout4/userlist.yaml.owner": "profile:fo4",
      "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
    });

    await swapUserlistForProfile(fallout(true), skyrim(true));

    expect(await files()).toMatchObject({
      "skyrimse/userlist.yaml.global.bak": "sky-global",
      "fallout4/profiles/fo4/userlist.yaml.bak": "fo4-rules",
      // the only copy of Skyrim's own rules
      "fallout4/profiles/fo4/userlist.yaml": "sky-rules",
    });
  });

  it("keeps no .bak for ordinary edits once a game was swapped", async () => {
    const { files } = await arrangeGames(settled);
    for (const rules of ["edit-1", "edit-2"]) {
      await swapUserlistForProfile(skyrim(true), fallout(true));
      await swapUserlistForProfile(fallout(true), skyrim(true));
      await writeFile(userlistPaths("skyrimse").active, rules);
    }
    await swapUserlistForProfile(skyrim(true), fallout(true));

    const after = await files();
    expect(after).toMatchObject({ "skyrimse/profiles/sky/userlist.yaml": "edit-2" });
    expect(Object.keys(after).filter((file) => file.endsWith(".bak"))).toEqual([]);
  });

  it("still enters the new game when the old one's rules can't be saved", async () => {
    const { files } = await arrangeGames(settled);
    const copy = userlistPaths("skyrimse").profileFile(skyrim(true));
    await rm(copy);
    await mkdir(copy);

    await expect(swapUserlistForProfile(skyrim(true), fallout(true))).rejects.toThrow();

    expect(await files()).toMatchObject({
      "skyrimse/userlist.yaml": "sky-rules",
      "fallout4/userlist.yaml": "fo4-rules",
      "fallout4/userlist.yaml.global": "fo4-global",
    });

    // the rules that couldn't be saved are still the profile's own on switching back
    await rm(copy, { recursive: true });
    await writeFile(copy, "sky-older");
    await swapUserlistForProfile(fallout(true), skyrim(true));
    expect(await files()).toMatchObject({
      "skyrimse/userlist.yaml": "sky-rules",
      "skyrimse/userlist.yaml.global": "sky-global",
    });
  });

  it("logs the error of each game when neither can be swapped", async () => {
    await arrangeGames(settled);
    for (const profile of [skyrim(true), fallout(true)]) {
      const copy = userlistPaths(profile.gameId).profileFile(profile);
      await rm(copy);
      await mkdir(copy);
    }
    vi.mocked(log).mockClear();

    await expect(swapUserlistForProfile(skyrim(true), fallout(true))).rejects.toThrow();

    for (const gameId of ["skyrimse", "fallout4"]) {
      expect(log).toHaveBeenCalledWith(
        "error",
        expect.any(String),
        expect.objectContaining({ gameId, error: expect.any(String) }),
      );
    }
  });

  // LAZ-1718: earlier versions wrote one game's rules into the other's files. These start from
  // the files such a version leaves behind.
  describe("on files an earlier version already mixed up", () => {
    it("recovers a game whose profile copy survived, and keeps its global rules as .bak", async () => {
      // after one bad switch from Skyrim to Fallout 4
      const { files } = await arrangeGames({
        "skyrimse/userlist.yaml": "fo4-rules",
        "skyrimse/userlist.yaml.global": "sky-global",
        "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
        "fallout4/userlist.yaml": "fo4-rules",
        "fallout4/userlist.yaml.global": "fo4-global",
        "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
      });

      await swapUserlistForProfile(fallout(true), skyrim(true));

      expect(await files()).toMatchObject({
        "skyrimse/userlist.yaml": "sky-rules",
        // nothing tells the other game's rules in the active file from global ones
        "skyrimse/userlist.yaml.global": "fo4-rules",
        "skyrimse/userlist.yaml.global.bak": "sky-global",
        "skyrimse/profiles/sky/userlist.yaml": "sky-rules",
        "fallout4/userlist.yaml": "fo4-global",
        "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
      });
    });

    it("never loses the last copy of anyone's rules", async () => {
      // after three bad switches, Fallout 4 active
      const { files } = await arrangeGames({
        "skyrimse/userlist.yaml": "fo4-rules",
        "skyrimse/userlist.yaml.global": "sky-global",
        "skyrimse/profiles/sky/userlist.yaml": "fo4-rules",
        "fallout4/userlist.yaml": "sky-rules",
        "fallout4/userlist.yaml.global": "fo4-global",
        "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
      });

      for (let round = 0; round < 3; ++round) {
        await swapUserlistForProfile(fallout(true), skyrim(true));
        await swapUserlistForProfile(skyrim(true), fallout(true));
      }

      expect(await files()).toMatchObject({
        "skyrimse/userlist.yaml.global.bak": "sky-global",
        // the only copy of Skyrim's profile rules was in Fallout 4's active file
        "fallout4/profiles/fo4/userlist.yaml": "sky-rules",
        "fallout4/profiles/fo4/userlist.yaml.bak": "fo4-rules",
        "fallout4/userlist.yaml.global": "fo4-global",
      });
    });

    it("keeps the rules a user puts back by hand", async () => {
      // Skyrim repaired while Vortex was closed, its profile copy still holding Fallout 4's rules
      const { files } = await arrangeGames({
        "skyrimse/userlist.yaml": "sky-repaired",
        "skyrimse/userlist.yaml.global": "sky-global",
        "skyrimse/profiles/sky/userlist.yaml": "fo4-rules",
        "fallout4/userlist.yaml": "fo4-global",
        "fallout4/userlist.yaml.global": "fo4-global",
        "fallout4/profiles/fo4/userlist.yaml": "fo4-rules",
      });

      await swapUserlistForProfile(skyrim(true), fallout(true));
      await swapUserlistForProfile(fallout(true), skyrim(true));

      expect(await files()).toMatchObject({
        "skyrimse/userlist.yaml": "sky-repaired",
        "skyrimse/profiles/sky/userlist.yaml": "sky-repaired",
      });
    });
  });
});

describe("saveUserlistCopy", () => {
  async function arrangeCopy(dest?: string, backup?: string) {
    const dir = await makeTempDir("vortex-userlist-");
    const files = { src: path.join(dir, "src"), dest: path.join(dir, "dest") };
    await writeFile(files.src, "new");
    if (dest !== undefined) await writeFile(files.dest, dest);
    if (backup !== undefined) await writeFile(`${files.dest}.bak`, backup);
    return { ...files, bak: `${files.dest}.bak`, read: (file: string) => readFile(file, "utf8") };
  }

  it("keeps the rules it replaces", async () => {
    const { src, dest, bak, read } = await arrangeCopy("old");
    await saveUserlistCopy(src, dest);
    expect(await read(dest)).toBe("new");
    expect(await read(bak)).toBe("old");
  });

  it("never replaces rules it kept before", async () => {
    const { src, dest, bak, read } = await arrangeCopy("old", "oldest");
    await saveUserlistCopy(src, dest);
    expect(await read(dest)).toBe("new");
    expect(await read(bak)).toBe("oldest");
    expect(await read(`${bak}.1`)).toBe("old");
  });

  it("doesn't keep the same rules twice", async () => {
    const { src, dest, bak, read } = await arrangeCopy("old", "old");
    await saveUserlistCopy(src, dest);
    expect(await read(dest)).toBe("new");
    await missing(`${bak}.1`);
  });

  it("keeps nothing when the rules are the same", async () => {
    const { src, dest, bak } = await arrangeCopy("new");
    await saveUserlistCopy(src, dest);
    await missing(bak);
  });

  it("keeps nothing when there was no copy yet", async () => {
    const { src, dest, bak, read } = await arrangeCopy();
    await saveUserlistCopy(src, dest);
    expect(await read(dest)).toBe("new");
    await missing(bak);
  });

  it("leaves the copy alone when there is nothing to save", async () => {
    const { src, dest, bak, read } = await arrangeCopy("old");
    await saveUserlistCopy(`${src}-missing`, dest);
    expect(await read(dest)).toBe("old");
    await missing(bak);
  });
});
