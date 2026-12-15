import { readFile } from "node:fs/promises";

import {
  FileSourceKind,
  HashType,
  pathKeyOf,
  type GeneratedFileSource,
} from "@nexusmods/mod-pipeline";
import {
  getErrorCode,
  getErrorMessageOrDefault,
  type VortexGameId,
  type VortexProfileId,
} from "@vortex/shared";

import { log } from "../../../logging";
import type { IRegisteredExtension } from "../../../types/extensions";
import type { IState } from "../../../types/IState";
import { checksum } from "../../../util/checksum";
import { withFileRetry } from "../../../util/fileRetry";
import { toPortablePath } from "./resolverInput";

/** A file a module or game extension writes during a deployment. */
export interface IGeneratedFile {
  /** absolute */
  destinationPath: string;
  /** the exact bytes the deployment leaves there */
  content: Uint8Array;
}

/** The generated files as the lockfile lists them, and the bytes a run writes at each. */
export interface GeneratedFiles {
  files: GeneratedFileSource[];
  /** by destination path key */
  contents: ReadonlyMap<string, Uint8Array>;
}

/** The files as they are on disk, for a contribution with no render yet; one not there is left out. */
export async function filesOnDisk(destinationPaths: readonly string[]): Promise<IGeneratedFile[]> {
  const files = await Promise.all(
    destinationPaths.map(async (destinationPath): Promise<IGeneratedFile | undefined> => {
      try {
        return { destinationPath, content: await withFileRetry(() => readFile(destinationPath)) };
      } catch (err) {
        if (getErrorCode(err) === "ENOENT") {
          return undefined;
        }
        throw err;
      }
    }),
  );
  return files.filter((file) => file !== undefined);
}

/** Whether a contribution handles a game, by Vortex's game id. */
export type LockfileContributionCondition = (state: IState, gameMode: VortexGameId) => boolean;

/** Declares the files a module or game extension generates for a game's deployment. */
export type LockfileContribution = (
  state: IState,
  gameMode: VortexGameId,
  profileId: VortexProfileId,
) => Promise<IGeneratedFile[]>;

interface IRegisteredContribution {
  /** the extension or module that registered it */
  contributor: string;
  condition: LockfileContributionCondition;
  generate: LockfileContribution;
}

/** The name a contribution is reported under: its extension's name, else its path. */
export function contributorOf(
  extensionPath?: string,
  extInfo?: Partial<IRegisteredExtension>,
): string {
  return extInfo?.name ?? extensionPath ?? "unknown";
}

/** The registered contributions and the generated files they declare. */
export class LockfileContributions {
  #contributions: IRegisteredContribution[] = [];

  public register(
    contributor: string,
    condition: LockfileContributionCondition,
    generate: LockfileContribution,
  ): void {
    this.#contributions.push({ contributor, condition, generate });
  }

  /** Files the game's contributions declare; a failing one is skipped, a shared path rejects. */
  public async generatedFiles(
    state: IState,
    gameMode: VortexGameId,
    profileId: VortexProfileId,
  ): Promise<GeneratedFiles> {
    const declared = await Promise.all(
      this.#contributions.map(async ({ contributor, condition, generate }) => {
        try {
          const files = condition(state, gameMode)
            ? await generate(state, gameMode, profileId)
            : [];
          return { contributor, files };
        } catch (err) {
          log("warn", "lockfile contribution failed", {
            contributor,
            gameMode,
            error: getErrorMessageOrDefault(err),
          });
          return { contributor, files: [] };
        }
      }),
    );
    const contributorByDestination = new Map<string, string>();
    const files: GeneratedFileSource[] = [];
    const contents = new Map<string, Uint8Array>();
    for (const { contributor, files: declaredFiles } of declared) {
      for (const { destinationPath, content } of declaredFiles) {
        const portablePath = toPortablePath(destinationPath);
        const declaredBy = contributorByDestination.get(portablePath);
        if (declaredBy !== undefined) {
          throw new Error(`${portablePath} is declared by both ${declaredBy} and ${contributor}`);
        }
        contributorByDestination.set(portablePath, contributor);
        files.push({
          source: FileSourceKind.VortexGenerated,
          destinationPath: portablePath,
          fileHash: checksum(Buffer.from(content)),
          hashType: HashType.Md5,
        });
        contents.set(pathKeyOf(portablePath), content);
      }
    }
    return { files, contents };
  }
}
