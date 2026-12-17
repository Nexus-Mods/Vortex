/**
 * Flag overrides in dev builds: a handle on `window` lets dev tools turn a flag on or off whatever
 * Unleash says, and the overrides are kept in userData, so they hold when Vortex starts again.
 */

import { getErrorMessageOrDefault, parseError } from "@vortex/shared";
import { isKnownFlagName, type KnownFlagName } from "@vortex/shared/flags";
import { z } from "zod";

import type { FlagService } from "../FlagService";
import { log } from "../logging";
import { getVortexQualifiedPath } from "./getVortexPath";

const OVERRIDES_FILE_NAME = "flag-overrides.json";

const storedOverridesSchema = z.record(z.string(), z.boolean());

const inUserData = async (name: string) => (await getVortexQualifiedPath("userData")).join(name);

/** The flag overrides kept, each a known flag turned on or off; none when unreadable. */
export async function readFlagOverrides(): Promise<Array<[KnownFlagName, boolean]>> {
  const overridesFile = await inUserData(OVERRIDES_FILE_NAME);
  try {
    const stored = storedOverridesSchema.parse(
      JSON.parse(new TextDecoder().decode(await window.api.fs.readFile(overridesFile))),
    );
    // a flag a later build dropped is left out
    const overrides = Object.entries(stored).filter((entry): entry is [KnownFlagName, boolean] =>
      isKnownFlagName(entry[0]),
    );
    if (overrides.length > 0) {
      log("info", "flag overrides kept by dev tools are in force", {
        path: overridesFile.path,
        overrides: Object.fromEntries(overrides),
      });
    }
    return overrides;
  } catch (err) {
    if (parseError(err).data.kind !== "fs:not-found") {
      log("warn", "couldn't read the flag overrides", {
        path: overridesFile.path,
        error: getErrorMessageOrDefault(err),
      });
    }
    return [];
  }
}

/** The write in progress; the next one waits for it, as they share a temporary file. */
let writing: Promise<void> = Promise.resolve();

/** Keeps the flag overrides, replacing the file atomically, one write after another. */
function writeFlagOverrides(overrides: ReadonlyMap<KnownFlagName, boolean>): Promise<void> {
  const contents = new TextEncoder().encode(JSON.stringify(Object.fromEntries(overrides)));
  const written = writing
    .catch(() => undefined)
    .then(async () => {
      const tempFile = await inUserData(`${OVERRIDES_FILE_NAME}.tmp`);
      await window.api.fs.writeFile(tempFile, contents);
      await window.api.fs.move(tempFile, await inUserData(OVERRIDES_FILE_NAME), {
        overwrite: true,
      });
    });
  writing = written;
  return written;
}

/** What a dev build exposes on `window` for tools on the debug port to set feature flags. */
interface FlagsDevHandle {
  /** Turns a feature flag on or off whatever Unleash says; undefined clears it. */
  overrideFlag: (name: string, on: boolean | undefined) => Promise<void>;
  /** Whether a feature flag is on, overrides included. */
  isFlagOn: (name: string) => boolean;
}

declare global {
  interface Window {
    __vortexFlagsDevHandle?: FlagsDevHandle;
  }
}

/** `name` as a flag this build knows, which a tool on the debug port gives as any string. */
function knownFlagNameOf(name: string): KnownFlagName {
  if (!isKnownFlagName(name)) {
    throw new Error(`"${name}" is no flag this build knows`);
  }
  return name;
}

/** Lets a tool on the debug port override `flags`' flags, keeping each change. Dev builds only. */
export function exposeFlagsDevHandle(flags: FlagService): void {
  window.__vortexFlagsDevHandle = {
    overrideFlag: async (name, on) => {
      if (flags.overrideFlag(knownFlagNameOf(name), on)) {
        await writeFlagOverrides(flags.overrides);
      }
    },
    isFlagOn: (name) => flags.flags.has(knownFlagNameOf(name)),
  };
}
