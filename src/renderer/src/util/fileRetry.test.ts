import { VortexError } from "@vortex/shared";
import { describe, expect, it, vi } from "vitest";

import { makeNodeFileError } from "../test-utils/builders";
import { isHeldFileError, withFileRetry } from "./fileRetry";

// the game, another mod manager or an antivirus scanner can hold these files for a moment
describe("withFileRetry", () => {
  /** An operation whose first `times` calls fail as Node's file system reports `code`. */
  const failing = (code: string, times: number) => {
    let calls = 0;
    return vi.fn(() => {
      calls += 1;
      return calls <= times
        ? Promise.reject(makeNodeFileError({ code }))
        : Promise.resolve("written");
    });
  };

  it("completes the operation once the process holding the file lets go", async () => {
    const operation = failing("EBUSY", 2);

    await expect(withFileRetry(operation)).resolves.toBe("written");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("completes the operation once the process holding the file lets go, as the Vortex file system reports it", async () => {
    let calls = 0;
    const operation = vi.fn(() => {
      calls += 1;
      return calls <= 2
        ? Promise.reject(
            new VortexError("EBUSY: resource busy or locked", {
              kind: "os:generic",
              originalCode: "EBUSY",
            }),
          )
        : Promise.resolve("written");
    });

    await expect(withFileRetry(operation)).resolves.toBe("written");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("gives up once the attempts are spent", async () => {
    const operation = failing("EBUSY", 99);

    await expect(withFileRetry(operation)).rejects.toThrow("EBUSY");
    expect(operation).toHaveBeenCalledTimes(3);
  });

  it("keeps trying for the attempts it is given", async () => {
    const operation = failing("EPERM", 4);

    await expect(withFileRetry(operation, 5)).resolves.toBe("written");
    expect(operation).toHaveBeenCalledTimes(5);
  });

  it("tells a file another process holds from a failure waiting cannot fix", () => {
    expect(isHeldFileError(makeNodeFileError({ code: "EBUSY" }))).toBe(true);
    expect(
      isHeldFileError(
        new VortexError("EPERM: operation not permitted", {
          kind: "os:generic",
          originalCode: "EPERM",
        }),
      ),
    ).toBe(true);
    expect(isHeldFileError(makeNodeFileError({ code: "ENOSPC" }))).toBe(false);
    expect(isHeldFileError(new Error("no code"))).toBe(false);
  });

  // a read-only filesystem will not become writable by waiting
  it("reports a failure that holding the file cannot explain straight away", async () => {
    const operation = failing("EROFS", 99);

    await expect(withFileRetry(operation)).rejects.toThrow("EROFS");
    expect(operation).toHaveBeenCalledTimes(1);
  });
});
