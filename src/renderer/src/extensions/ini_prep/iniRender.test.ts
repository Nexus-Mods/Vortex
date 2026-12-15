import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { VortexModId } from "@vortex/shared";
import { describe, expect, it } from "vitest";

import { makeStagedMod } from "../../test-utils/builders";
import { makeTempDir } from "../../test-utils/tempDir";
import { INI_TWEAKS_PATH } from "../mod_management/InstallManager";
import { enabledTweaksOf, renderInis, type ApplySettings } from "./iniRender";

const MOD_ID = VortexModId("mod");

/** Skyrim.ini in a new My Games folder holding `ini`, and `base` as its .base unless left out. */
async function makeSkyrimIni({ base, ini = base ?? "" }: { base?: string; ini?: string }) {
  const iniFileName = path.join(await makeTempDir("my-games-"), "Skyrim.ini");
  if (base !== undefined) {
    await writeFile(`${iniFileName}.base`, base, "latin1");
  }
  await writeFile(iniFileName, ini, "latin1");
  return iniFileName;
}

/** A staged mod whose ini tweaks folder holds `tweaks`, by file name. */
async function makeModWithTweaks(tweaks: Record<string, string>, enabledINITweaks?: string[]) {
  const stagingPath = await makeTempDir("staging-");
  const mod = makeStagedMod(MOD_ID, enabledINITweaks === undefined ? {} : { enabledINITweaks });
  const tweaksPath = path.join(stagingPath, mod.installationPath, INI_TWEAKS_PATH);
  await mkdir(tweaksPath, { recursive: true });
  for (const [name, text] of Object.entries(tweaks)) {
    await writeFile(path.join(tweaksPath, name), text, "latin1");
  }
  return { stagingPath, mod };
}

const NO_SETTINGS: ApplySettings = () => Promise.resolve();

const render = async (iniFileName: string, tweaks: string[] = [], applySettings = NO_SETTINGS) =>
  (
    await renderInis({
      iniFiles: [iniFileName],
      tweaksOf: () => tweaks,
      applySettings,
    })
  )[0];

const text = (content: Uint8Array) => Buffer.from(content).toString("latin1");

describe("renderInis", () => {
  it("merges mod tweaks into the base", async () => {
    const ini = await makeSkyrimIni({ base: "[Display]\r\nfShadowDistance=3000\r\n" });
    const tweak = path.join(path.dirname(ini), "tweak.ini");
    await writeFile(
      tweak,
      "[DISPLAY]\r\nFSHADOWDISTANCE=8000\r\n[Papyrus]\r\nbEnableLogging=1\r\n",
    );

    const { destinationPath, content } = await render(ini, [tweak]);

    expect(destinationPath).toBe(ini);
    expect(text(content)).toBe(
      "[Display]\r\nfShadowDistance=8000\r\n\r\n[Papyrus]\r\nbEnableLogging=1\r\n",
    );
  });

  it("applies the settings over the tweaks", async () => {
    const ini = await makeSkyrimIni({ base: "[Archive]\r\nbInvalidateOlderFiles=0\r\n" });
    const tweak = path.join(path.dirname(ini), "tweak.ini");
    await writeFile(tweak, "[ARCHIVE]\r\nBINVALIDATEOLDERFILES=0\r\n");

    const { content } = await render(ini, [tweak], (_iniFileName, settings) => {
      settings.data.Archive = { bInvalidateOlderFiles: "1" };
      return Promise.resolve();
    });

    expect(text(content)).toBe("[Archive]\r\nbInvalidateOlderFiles=1\r\n");
  });

  it("renders the base alone without settings", async () => {
    const ini = await makeSkyrimIni({ base: "[Archive]\r\nbInvalidateOlderFiles=0\r\n" });

    const [{ content }] = await renderInis({ iniFiles: [ini], tweaksOf: () => [] });

    expect(text(content)).toBe("[Archive]\r\nbInvalidateOlderFiles=0\r\n");
  });

  it("keeps the render as .baked", async () => {
    const ini = await makeSkyrimIni({ base: "[General]\r\nsLanguage=ENGLISH\r\n" });

    const { content } = await render(ini);

    expect(await readFile(`${ini}.baked`)).toEqual(Buffer.from(content));
  });

  it("folds a user edit into the base", async () => {
    const ini = await makeSkyrimIni({ base: "[Display]\r\niSize W=1920\r\n" });
    await render(ini);
    await writeFile(ini, "[Display]\r\niSize W=2560\r\n", "latin1");

    const { content } = await render(ini);

    expect(text(content)).toBe("[Display]\r\niSize W=2560\r\n");
    expect(await readFile(`${ini}.base`, "latin1")).toBe("[Display]\r\niSize W=2560\r\n");
  });

  it("starts from the ini without a base", async () => {
    const ini = await makeSkyrimIni({ ini: "[General]\r\nsLanguage=ENGLISH\r\n" });

    const { content } = await render(ini);

    expect(text(content)).toBe("[General]\r\nsLanguage=ENGLISH\r\n");
  });
});

describe("enabledTweaksOf", () => {
  it("finds a tweak named after the ini", async () => {
    const { stagingPath, mod } = await makeModWithTweaks({ "Skyrim.ini": "[General]\r\n" });

    const tweaks = await enabledTweaksOf(stagingPath, [mod], ["Skyrim.ini"]);

    expect(tweaks("Skyrim.ini")).toEqual([
      path.join(stagingPath, mod.installationPath, INI_TWEAKS_PATH, "Skyrim.ini"),
    ]);
  });

  it("finds an optional tweak only when enabled", async () => {
    const tweak = { "Shadows [Skyrim].ini": "[Display]\r\n" };
    const disabled = await makeModWithTweaks(tweak);
    const enabled = await makeModWithTweaks(tweak, ["Shadows [Skyrim].ini"]);

    const [whenDisabled, whenEnabled] = await Promise.all([
      enabledTweaksOf(disabled.stagingPath, [disabled.mod], ["Skyrim.ini"]),
      enabledTweaksOf(enabled.stagingPath, [enabled.mod], ["Skyrim.ini"]),
    ]);

    expect(whenDisabled("Skyrim.ini")).toEqual([]);
    expect(whenEnabled("Skyrim.ini")).toHaveLength(1);
  });
});
