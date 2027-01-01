import { mkdir, writeFile } from "fs/promises";
import * as path from "path";

import PromiseBB from "bluebird";
import { beforeEach, describe, it, expect, vi } from "vitest";

import { makeTempDir } from "../test-utils/tempDir";

let mockData: Buffer;

vi.mock("fs-extra", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  // fs-extra is CJS, so named exports may be on the default export
  const base = (actual.default ?? actual) as Record<string, unknown>;
  return {
    ...base,
    default: {
      ...base,
      readFile: (...args: unknown[]) => {
        if (args.length <= 1 || typeof args[args.length - 1] !== "function") {
          return Promise.resolve(mockData);
        }
        // callback style
        (args[args.length - 1] as (err: null, data: Buffer) => void)(null, mockData);
      },
    },
    readFile: (...args: unknown[]) => {
      if (args.length <= 1 || typeof args[args.length - 1] !== "function") {
        return Promise.resolve(mockData);
      }
      (args[args.length - 1] as (err: null, data: Buffer) => void)(null, mockData);
    },
  };
});

import * as fs from "./fs";

describe("readFileBOM", () => {
  it("supports files without BOM", async () => {
    mockData = Buffer.from([0x66, 0x6f, 0x6f]);
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
  });
  it("supports utf8 BOM", async () => {
    mockData = Buffer.from([0xef, 0xbb, 0xbf, 0x66, 0x6f, 0x6f]);
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
  });
  it("supports utf16 big endian BOM", async () => {
    mockData = Buffer.from([0xfe, 0xff, 0x00, 0x66, 0x00, 0x6f, 0x00, 0x6f]);
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
  });
  it("supports utf16 little endian BOM", async () => {
    mockData = Buffer.from([0xff, 0xfe, 0x66, 0x00, 0x6f, 0x00, 0x6f, 0x00]);
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
  });
  it("supports utf32 big endian BOM", async () => {
    mockData = Buffer.from([
      0x00, 0x00, 0xfe, 0xff, 0x00, 0x00, 0x00, 0x66, 0x00, 0x00, 0x00, 0x6f, 0x00, 0x00, 0x00,
      0x6f,
    ]);
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
  });
  it("supports utf32 little endian BOM", async () => {
    mockData = Buffer.from([
      0xff, 0xfe, 0x00, 0x00, 0x66, 0x00, 0x00, 0x00, 0x6f, 0x00, 0x00, 0x00, 0x6f, 0x00, 0x00,
      0x00,
    ]);
    await expect(fs.readFileBOM("", "utf8")).resolves.toBe("foo");
  });
});

describe("forcePerm", () => {
  it.skipIf(process.platform === "win32")("doesn't offer elevation outside Windows", async () => {
    const showMessageBox = vi.fn().mockResolvedValue({ response: 0 });
    vi.stubGlobal("window", { api: { dialog: { showMessageBox } } });
    const denied = Object.assign(new Error("denied"), {
      code: "EACCES",
      path: "/nonexistent/vortex-test",
    });
    await expect(
      fs.forcePerm(
        (input: string) => input,
        () => PromiseBB.reject(denied),
      ),
    ).rejects.toThrow("canceled by user");
    expect(showMessageBox.mock.calls[0][0].buttons).toEqual(["Cancel", "Retry"]);
    vi.unstubAllGlobals();
  });
});

// MOD-479: published extensions chain these Bluebird-only calls straight onto the promises fs
// returns (MOD-476 lists them), so they break once fs returns native promises (APP-208)
describe("Bluebird-only calls extensions make on fs promises", () => {
  let dir: string;

  beforeEach(async () => {
    dir = await makeTempDir("vortex-fs-");
  });

  it("handles a missing file with .catch({ code: 'ENOENT' }) on statAsync", async () => {
    const result = fs
      .statAsync(path.join(dir, "missing.txt"))
      .then(() => "found")
      .catch({ code: "ENOENT" }, () => "missing");

    await expect(result).resolves.toBe("missing");
  });

  it("passes on an error that .catch({ code }) doesn't match", async () => {
    const handler = vi.fn();

    await expect(
      fs.statAsync(path.join(dir, "missing.txt")).catch({ code: "EPERM" }, handler),
    ).rejects.toMatchObject({ code: "ENOENT" });
    expect(handler).not.toHaveBeenCalled();
  });

  it("handles a removeAsync failure with a matching .catch({ code })", async () => {
    const result = fs
      .removeAsync("")
      .then(() => "removed")
      .catch({ code: "ERR_ASSERTION" }, () => "handled");

    await expect(result).resolves.toBe("handled");
  });

  // the exception: this holds for native promises too, because removeAsync ignores missing files
  // itself and never needs the handler extensions add
  it("resolves removeAsync for a missing file without calling the ENOENT handler", async () => {
    const handler = vi.fn();

    await fs.removeAsync(path.join(dir, "missing.txt")).catch({ code: "ENOENT" }, handler);

    expect(handler).not.toHaveBeenCalled();
  });

  it("supports .filter().map() on readdirAsync before awaiting", async () => {
    await writeFile(path.join(dir, "a.pak"), "");
    await writeFile(path.join(dir, "b.txt"), "");
    await mkdir(path.join(dir, "sub"));

    const result = fs
      .readdirAsync(dir)
      .filter((name: string) => path.extname(name) === ".pak")
      .map((name: string) => path.join(dir, name));

    await expect(result).resolves.toEqual([path.join(dir, "a.pak")]);
  });
});
