import { readdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

import { getErrorCode } from "@vortex/shared";
import IniFile from "vortex-parse-ini/lib/IniFile";

import { objDiff } from "../../util/util";
import { INI_TWEAKS_PATH } from "../mod_management/InstallManager";
import type { IMod } from "../mod_management/types/IMod";
import type { IGeneratedFile } from "../mod_management/util/lockfileContributions";
import { mergeIni, parseIni, serializeIni, type IniData } from "./iniText";

/** Sets values on an empty ini, as the `apply-settings` handlers do; they see no existing values. */
export type ApplySettings = (iniFileName: string, settings: IniFile<IniData>) => Promise<void>;

/** The ini a tweak file applies to: "Shadows [Skyrim].ini" applies to Skyrim.ini. */
function getBaseFile(input: string): string {
  const match = input.match(/.*\[([^\]]*)\]\.ini/);
  return match !== null && match.length >= 2 ? `${match[1]}.ini` : input;
}

/** Applies an `objDiff` delta to `data`. */
export function applyDelta(data: any, delta: any) {
  if (typeof delta !== "object" || delta === null) {
    return;
  }

  Object.keys(delta).forEach((key) => {
    if (key[0] === "-") {
      delete data[key.slice(1)];
    } else if (key[0] === "+") {
      data[key.slice(1)] = delta[key];
    } else {
      if (data[key] === undefined) {
        data[key] = {};
      }
      applyDelta(data[key], delta[key]);
    }
  });
}

/** Each ini's enabled tweak files from `mods`, in mod order. */
export async function enabledTweaksOf(
  stagingPath: string,
  mods: readonly IMod[],
  iniFiles: readonly string[],
): Promise<(iniFileName: string) => string[]> {
  const iniNames = new Set(iniFiles.map((iniFileName) => path.basename(iniFileName).toLowerCase()));
  const tweaksByMod = await Promise.all(
    mods
      .filter((mod) => mod.installationPath !== undefined)
      .map(async (mod) => {
        const tweaksPath = path.join(stagingPath, mod.installationPath, INI_TWEAKS_PATH);
        const enabled = new Set((mod.enabledINITweaks ?? []).map((name) => name.toLowerCase()));
        const files = await readdir(tweaksPath).catch((): string[] => []);
        return files
          .filter((file) => iniNames.has(file.toLowerCase()) || enabled.has(file.toLowerCase()))
          .map((file) => ({
            iniName: getBaseFile(file).toLowerCase(),
            tweak: path.join(tweaksPath, file),
          }));
      }),
  );
  const tweaks = tweaksByMod.flat();
  return (iniFileName) => {
    const iniName = path.basename(iniFileName).toLowerCase();
    return tweaks.filter((tweak) => tweak.iniName === iniName).map(({ tweak }) => tweak);
  };
}

/** The file's text, or undefined when it isn't there. */
async function readText(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "latin1");
  } catch (err) {
    if (getErrorCode(err) === "ENOENT") {
      return undefined;
    }
    throw err;
  }
}

/** The ini's base with an edit made since its last render folded in and saved, and that render. */
async function baseKeepingUserEdits(iniFileName: string) {
  const [base, ini, rendered] = await Promise.all(
    [`${iniFileName}.base`, iniFileName, `${iniFileName}.baked`].map(readText),
  );
  const data = parseIni(base ?? ini ?? "");
  if (ini === undefined || rendered === undefined) {
    return { data, rendered };
  }
  const delta = objDiff(parseIni(rendered), parseIni(ini));
  if (Object.keys(delta).length > 0) {
    applyDelta(data, delta);
    await writeFile(`${iniFileName}.base`, serializeIni(data), "latin1");
  }
  return { data, rendered };
}

/** Renders each ini from its base, tweaks and settings, kept as `<ini>.baked`. */
export async function renderInis({
  iniFiles,
  tweaksOf,
  applySettings,
}: {
  iniFiles: readonly string[];
  tweaksOf: (iniFileName: string) => string[];
  /** left out for the base alone */
  applySettings?: ApplySettings;
}): Promise<IGeneratedFile[]> {
  return Promise.all(
    iniFiles.map(async (iniFileName) => {
      const { data, rendered } = await baseKeepingUserEdits(iniFileName);
      const tweaks = await Promise.all(
        tweaksOf(iniFileName).map((tweak) => readFile(tweak, "latin1")),
      );
      for (const tweak of tweaks) {
        mergeIni(data, parseIni(tweak));
      }
      if (applySettings !== undefined) {
        // the handlers name sections in their own case, so their values are merged
        const settings = new IniFile<IniData>({});
        await applySettings(iniFileName, settings);
        mergeIni(data, settings.data);
      }
      const text = serializeIni(data);
      if (text !== rendered) {
        await writeFile(`${iniFileName}.baked`, text, "latin1");
      }
      return { destinationPath: iniFileName, content: Buffer.from(text, "latin1") };
    }),
  );
}
