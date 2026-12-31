import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { IGame } from "../../../types/IGame";
import { isWindowsGame, normalizeModDirectoryCase } from "./normalizeModCase";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vortex-normcase-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

describe("normalizeModCase", () => {
  it("detects Windows .exe games vs native Linux games", () => {
    expect(
      isWindowsGame({ executable: () => "Starfield.exe" } as unknown as IGame, "/games/Starfield"),
    ).toBe(true);
    expect(
      isWindowsGame({ executable: () => "RimWorldLinux" } as unknown as IGame, "/games/RimWorld"),
    ).toBe(false);
    expect(isWindowsGame(undefined, "/games/Starfield")).toBe(false);
  });

  it("aligns extracted mod directories and filenames with existing deploy target casing", async () => {
    const root = await makeTempDir();
    const target = path.join(root, "Data");
    const mod = path.join(root, "mod");

    // Existing deploy target layout (matches Starfield Data/)
    await mkdir(path.join(target, "SFSE", "Plugins"), { recursive: true });
    await mkdir(path.join(target, "Interface"), { recursive: true });
    await mkdir(path.join(target, "video"), { recursive: true });
    await writeFile(path.join(target, "video", "MainMenuLoop.bk2"), "vanilla");

    // Newly extracted mod with mismatched casing
    await mkdir(path.join(mod, "sfse", "plugins"), { recursive: true });
    await writeFile(path.join(mod, "sfse", "plugins", "BakaMod.dll"), "dll");
    await mkdir(path.join(mod, "interface"), { recursive: true });
    await writeFile(path.join(mod, "interface", "hud.swf"), "swf");
    await mkdir(path.join(mod, "Video"), { recursive: true });
    await writeFile(path.join(mod, "Video", "mainmenuloop.bk2"), "modded");

    const changes = await normalizeModDirectoryCase(mod, target);
    expect(changes).toBeGreaterThanOrEqual(4);

    expect(await readFile(path.join(mod, "SFSE", "Plugins", "BakaMod.dll"), "utf8")).toBe("dll");
    expect(await readFile(path.join(mod, "Interface", "hud.swf"), "utf8")).toBe("swf");
    expect(await readFile(path.join(mod, "video", "MainMenuLoop.bk2"), "utf8")).toBe("modded");

    const top = await readdir(mod);
    expect(top.sort()).toEqual(["Interface", "SFSE", "video"]);
  });

  it("merges internal case-colliding folders inside a single mod", async () => {
    const root = await makeTempDir();
    const mod = path.join(root, "mod");

    await mkdir(path.join(mod, "Textures", "effects"), { recursive: true });
    await mkdir(path.join(mod, "textures", "decals"), { recursive: true });
    await writeFile(path.join(mod, "Textures", "effects", "a.dds"), "a");
    await writeFile(path.join(mod, "textures", "decals", "b.dds"), "b");

    await normalizeModDirectoryCase(mod);

    const top = await readdir(mod);
    expect(top).toEqual(["Textures"]);
    expect(await readFile(path.join(mod, "Textures", "effects", "a.dds"), "utf8")).toBe("a");
    expect(await readFile(path.join(mod, "Textures", "decals", "b.dds"), "utf8")).toBe("b");
  });

  it("prefers capitalized canonical dir if deploy target already has both casings", async () => {
    const root = await makeTempDir();
    const target = path.join(root, "Data");
    const mod = path.join(root, "mod");

    await mkdir(path.join(target, "SFSE", "Plugins"), { recursive: true });
    await mkdir(path.join(target, "SFSE", "plugins"), { recursive: true });
    await mkdir(path.join(mod, "SFSE", "plugins"), { recursive: true });
    await writeFile(path.join(mod, "SFSE", "plugins", "NewMod.dll"), "dll");

    await normalizeModDirectoryCase(mod, target);

    const sfseChildren = await readdir(path.join(mod, "SFSE"));
    expect(sfseChildren).toEqual(["Plugins"]);
    expect(await readFile(path.join(mod, "SFSE", "Plugins", "NewMod.dll"), "utf8")).toBe("dll");
  });
});
