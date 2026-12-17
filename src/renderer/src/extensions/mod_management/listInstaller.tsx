import * as path from "path";

import { XXHash64 } from "xxhash-addon";

import { log } from "../../logging";
import { fileMD5 } from "../../util/checksum";
import * as fs from "../../util/fs";
import type { IInstruction } from "./types/IInstallResult";
import type { IFileListItem } from "./types/IMod";
import type { ISupportedInstaller } from "./types/IModInstaller";
import type { ProgressDelegate } from "./types/InstallFunc";
import type { ISupportedResult } from "./types/TestSupported";
import { type IArchiveManifest, manifestFileLookup } from "./util/archiveManifest";

function testSupported(): Promise<ISupportedResult> {
  return Promise.resolve({
    supported: true,
    requiredFiles: [],
  });
}

function makeXXHash64() {
  return (filePath: string): Promise<string> => {
    return Promise.resolve(fs.readFileAsync(filePath)).then((data) => {
      const buf: Buffer = XXHash64.hash(data);
      return buf.toString("base64");
    });
  };
}

/** What lets the list installer skip hashing the extracted files. */
export interface IListInstallerManifest {
  /** Nexus's listing of the archive's files and their hashes */
  manifest: IArchiveManifest;
  /** md5 of the archive being installed, which the manifest has to have been made from */
  archiveMD5: string | undefined;
}

/**
 * installer designed to unpack a specific list of files
 * from an archive, ignoring any install script
 *
 * @param manifest if set and it describes this archive, the listed files are found through it
 *                 instead of by hashing every extracted file
 */
function makeListInstaller(
  extractList: IFileListItem[],
  basePath: string,
  manifest?: IListInstallerManifest,
): Promise<ISupportedInstaller> {
  let lookupFunc: (filePath: string) => Promise<string> = (filePath: string) =>
    Promise.resolve(fileMD5(filePath));

  let idxId = "md5";

  // TODO: this is awkward. We expect the entire list to use the same checksum algorithm
  if (
    extractList.find((iter) => iter.md5 !== undefined || iter.xxh64 === undefined) === undefined
  ) {
    lookupFunc = makeXXHash64();
    idxId = "xxh64";
  }

  return Promise.resolve({
    installer: {
      id: "list-installer",
      priority: 0,
      testSupported,
      install: async (
        files: string[],
        destinationPath: string,
        gameId: string,
        progressDelegate: ProgressDelegate,
      ) => {
        let prog = 0;
        // build lookup table of the existing files on disk md5 -> source path
        const filtered = files.filter((relPath) => !relPath.endsWith(path.sep));
        if (manifest !== undefined && idxId === "md5") {
          const fromManifest = manifestFileLookup(
            manifest.manifest,
            manifest.archiveMD5,
            extractList,
            files,
          );
          if (fromManifest.lookup !== undefined) {
            log("info", "list installer found files through the archive manifest", {
              files: filtered.length,
              listed: extractList.length,
            });
            return {
              instructions: extractList.map((item) => ({
                type: "copy",
                source: fromManifest.lookup[item.md5.toLowerCase()],
                destination: item.path,
              })),
            };
          }
          log("info", "list installer can't use the archive manifest, hashing files", {
            reason: fromManifest.reason,
          });
        }
        const lookup: Record<string, string> = {};
        for (const [idx, relPath] of filtered.entries()) {
          const checksum = await lookupFunc(path.join(basePath, relPath));
          if (Math.floor((idx * 10) / filtered.length) > prog) {
            prog = Math.floor((idx * 10) / filtered.length);
            progressDelegate(prog * 10);
          }
          lookup[checksum] = relPath;
        }
        // for each item in the extract list, look up the source path vial
        // the lookup table, then create the copy instruction.
        const missingItems: IFileListItem[] = [];
        return {
          instructions: extractList.map((item) => {
            let instruction: IInstruction;
            if (lookup[item[idxId]] === undefined) {
              missingItems.push(item);
              instruction = {
                type: "error",
                source: `${item.path} (checksum: ${item[idxId]}) missing`,
                value: "warn",
              };
            } else {
              instruction = {
                type: "copy",
                source: lookup[item[idxId]],
                destination: item.path,
              };
            }
            return instruction;
          }),
        };
      },
    },
    requiredFiles: [],
  });
}

export default makeListInstaller;
