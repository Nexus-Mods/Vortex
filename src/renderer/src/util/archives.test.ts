import { PassThrough } from "stream";

import { describe, expect, it, vi } from "vitest";

import type { IArchiveHandler } from "../types/IExtensionContext";
import { Archive, knownArchiveExt, registerArchiveExtension } from "./archives";
import { toBlue } from "./util";

type Method = "readDir" | "extractFile" | "extractAll" | "create" | "addFile" | "write";

// [method, arguments, value the handler resolves with]
const methods: Array<[Method, string[], unknown]> = [
  ["readDir", ["data"], ["a.txt", "sub"]],
  ["extractFile", ["a.txt", "C:/out/a.txt"], undefined],
  ["extractAll", ["C:/out"], undefined],
  ["create", ["C:/src"], undefined],
  ["addFile", ["a.txt", "C:/src/a.txt"], undefined],
  ["write", [], undefined],
];

// the two methods every handler must have; the tests replace the one they exercise
const required: IArchiveHandler = {
  readDir: toBlue(() => Promise.resolve<string[]>([])),
  extractAll: toBlue(() => Promise.resolve()),
};

// impl may be native: the point is to see what Archive does with a handler that
// doesn't match its declared Bluebird types
function handlerWith(
  method: Method,
  impl: (...args: string[]) => PromiseLike<unknown>,
): IArchiveHandler {
  return Object.assign({}, required, { [method]: impl });
}

// gamebryo-test-settings chains `.tap` onto `archive.readDir()`, which only
// Bluebird has
const isBluebird = (value: unknown): boolean =>
  typeof (value as { tap?: unknown }).tap === "function";

describe("Archive", () => {
  it.each(methods)(
    "forwards %s to a Bluebird handler and returns its Bluebird promise",
    async (method, args, value) => {
      const impl = vi.fn(toBlue((..._args: string[]) => Promise.resolve(value)));
      const handler = handlerWith(method, impl);
      const archive = new Archive(handler);

      const result = (archive[method] as (...args: string[]) => PromiseLike<unknown>)(...args);

      expect(impl).toHaveBeenCalledWith(...args);
      // the bundled BA2, BSA and ARC handlers are class instances that use `this`
      expect(impl.mock.contexts[0]).toBe(handler);
      expect(isBluebird(result)).toBe(true);
      await expect(result).resolves.toEqual(value);
    },
  );

  it.each(methods)("passes on a rejection from the handler's %s", async (method, args) => {
    const error = new Error("handler failed");
    const archive = new Archive(
      handlerWith(
        method,
        toBlue(() => Promise.reject(error)),
      ),
    );

    await expect(
      (archive[method] as (...args: string[]) => PromiseLike<unknown>)(...args),
    ).rejects.toBe(error);
  });

  it("forwards readFile and returns the handler's stream", () => {
    const stream = new PassThrough();
    const readFile = vi.fn<(filePath: string) => NodeJS.ReadableStream>(() => stream);
    const handler: IArchiveHandler = { ...required, readFile };
    const archive = new Archive(handler);

    expect(archive.readFile?.("a.txt")).toBe(stream);
    expect(readFile).toHaveBeenCalledWith("a.txt");
    expect(readFile.mock.contexts[0]).toBe(handler);
  });

  it.each(["readFile", "extractFile", "create", "addFile", "write"] as const)(
    "has no %s when the handler doesn't implement it",
    (method) => {
      const archive = new Archive(required);

      expect(archive[method]).toBeUndefined();
    },
  );

  // MOD-464: Archive returns the handler's promise as-is, so a native handler
  // leaks a native promise through a method typed as Bluebird, and Bluebird-only
  // calls on it (like the `.tap` above) fail. This stops failing once Archive
  // normalises what it returns. If APP-208 moves Archive to native promises
  // instead, replace it with a check for that.
  it.fails.each(methods)(
    "returns a Bluebird promise from %s even when the handler is native",
    async (method, args, value) => {
      const archive = new Archive(handlerWith(method, () => Promise.resolve(value)));

      const result = (archive[method] as (...args: string[]) => PromiseLike<unknown>)(...args);

      await result;
      expect(isBluebird(result)).toBe(true);
    },
  );
});

describe("knownArchiveExt", () => {
  it("recognizes built-in archive extensions", () => {
    expect(knownArchiveExt("downloads/mod.zip")).toBe(true);
  });

  it("rejects unknown extensions", () => {
    expect(knownArchiveExt("notes.txt")).toBe(false);
  });

  it("recognizes extensions registered via registerArchiveType", () => {
    registerArchiveExtension("customfmt");
    expect(knownArchiveExt("mods/example.customfmt")).toBe(true);
  });
});
