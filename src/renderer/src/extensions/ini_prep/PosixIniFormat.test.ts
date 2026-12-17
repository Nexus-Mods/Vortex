import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, describe, expect, it } from "vitest";
import IniParser from "vortex-parse-ini";

import PosixIniFormat from "./PosixIniFormat";

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "vortex-posixini-"));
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

describe("PosixIniFormat", () => {
  it("returns empty object for missing files", async () => {
    const dir = await makeTempDir();
    const fmt = new PosixIniFormat();
    expect(await fmt.read(path.join(dir, "missing.ini"))).toEqual({});
  });

  it("reads, updates, adds, and removes keys while preserving comments", async () => {
    const dir = await makeTempDir();
    const iniPath = path.join(dir, "StarfieldCustom.ini");
    await writeFile(
      iniPath,
      "; keep this comment\n[Archive]\nbInvalidateOlderFiles=1\nsResourceDataDirsFinal=\n",
      "utf8",
    );

    const parser = new IniParser(new PosixIniFormat());
    const ini = await parser.read(iniPath);
    expect(ini.data).toEqual({
      Archive: {
        bInvalidateOlderFiles: "1",
        sResourceDataDirsFinal: "",
      },
    });

    const data = ini.data as Record<string, Record<string, string>>;
    data.Archive.bInvalidateOlderFiles = "0";
    delete data.Archive.sResourceDataDirsFinal;
    data.General = { bEnableMessageOfTheDay: "0" };

    await parser.write(iniPath, ini);

    const raw = await readFile(iniPath, "utf8");
    expect(raw).toContain("; keep this comment");
    const reread = await parser.read(iniPath);
    expect(reread.data).toEqual({
      Archive: {
        bInvalidateOlderFiles: "0",
      },
      General: {
        bEnableMessageOfTheDay: "0",
      },
    });
  });
});
