import * as path from "path";

import type { NexusV3Client } from "@vortex/nexus-api-v3";
import type { VortexGameId } from "@vortex/shared";

import { jsonRequest } from "../../../util/network";
import { makeFileUID } from "../../nexus_integration/util/UIDs";
import type { IFileListItem, IModReference } from "../types/IMod";

/** One file of an archive as Nexus's manifest lists it. */
export interface IArchiveManifestFile {
  /** path inside the archive, "/"-separated */
  path: string;
  /** lower-case hex md5 of the file's content */
  md5: string;
}

/**
 * The listing Nexus keeps of a file version's archive: the archive's own md5, and each file in it
 * with its md5. It's published per file version, so it lets an install map content hashes to
 * archive paths without hashing anything itself.
 */
export interface IArchiveManifest {
  /** lower-case hex md5 of the archive the listing was made from */
  archiveMD5: string;
  files: IArchiveManifestFile[];
}

/** How long fetching a manifest may take before the install hashes the files itself. */
const MANIFEST_TIMEOUT_MS = 15000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function md5Of(hashes: unknown): string | undefined {
  if (!isRecord(hashes) || typeof hashes["MD5"] !== "string") {
    return undefined;
  }
  return hashes["MD5"].toLowerCase();
}

/**
 * Reads a manifest document (the JSON a file version's `manifest_url` serves). Undefined when it
 * isn't one: no archive md5, or a file without a path or md5, means it can't be relied on.
 */
export function parseArchiveManifest(doc: unknown): IArchiveManifest | undefined {
  if (!isRecord(doc) || !isRecord(doc["archive"]) || !Array.isArray(doc["files"])) {
    return undefined;
  }
  const archiveMD5 = md5Of(doc["archive"]["hashes"]);
  if (archiveMD5 === undefined) {
    return undefined;
  }
  const files: IArchiveManifestFile[] = [];
  for (const file of doc["files"] as unknown[]) {
    if (!isRecord(file)) {
      return undefined;
    }
    const filePath = file["file_path"];
    const md5 = md5Of(file["file_hashes"]);
    if (md5 === undefined || typeof filePath !== "string") {
      return undefined;
    }
    files.push({ path: filePath, md5 });
  }
  return { archiveMD5, files };
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Fetches the manifest of the Nexus file version `reference` points at. Undefined when the
 * reference isn't a Nexus file or Nexus has no manifest for it (none yet, while a new upload is
 * still processing). Rejects when a request fails.
 *
 * @param gameId the game the archive is installed for, used when the reference doesn't name one
 */
export async function fetchArchiveManifest(
  client: NexusV3Client,
  reference: IModReference | undefined,
  gameId: VortexGameId,
): Promise<IArchiveManifest | undefined> {
  const repo = reference?.repo;
  if (repo?.repository !== "nexus" || repo.fileId === undefined) {
    return undefined;
  }
  const uid = makeFileUID({ ...repo, gameId: repo.gameId ?? gameId });
  if (uid === undefined) {
    return undefined;
  }
  const versions = await client.getModFileVersionsBatch([uid]);
  const url = versions.find((version) => version.id === uid)?.manifest_url;
  if (!url) {
    return undefined;
  }
  // The manifest host sends no CORS headers, so this goes through node's https, not fetch.
  return parseArchiveManifest(await withTimeout(jsonRequest<unknown>(url), MANIFEST_TIMEOUT_MS));
}

/** An archive path the way both 7z's extraction and the manifest can be compared by. */
function pathKey(filePath: string): string {
  return filePath
    .replace(/[\\/]+/g, "/")
    .replace(/^(\.\/|\/)+/, "")
    .toLowerCase();
}

export type ManifestLookup =
  | { lookup: Record<string, string>; reason?: undefined }
  | { lookup?: undefined; reason: string };

/**
 * Maps the md5 of each file `extractList` asks for to where it was extracted, using the archive's
 * manifest instead of hashing the extracted files. Only trusted when the manifest was made from
 * this very archive (its md5 matches `archiveMD5`) and it accounts for every listed file;
 * otherwise `reason` says why not, and the caller should hash the files itself.
 *
 * @param extracted the extracted files, relative to the extraction folder (directories end in a
 *                  path separator and are ignored)
 */
export function manifestFileLookup(
  manifest: IArchiveManifest,
  archiveMD5: string | undefined,
  extractList: IFileListItem[],
  extracted: string[],
): ManifestLookup {
  if (archiveMD5 === undefined) {
    return { reason: "archive md5 unknown" };
  }
  if (manifest.archiveMD5 !== archiveMD5.toLowerCase()) {
    return { reason: "manifest is of a different archive" };
  }

  const extractedByKey = new Map<string, string>();
  for (const relPath of extracted) {
    if (!relPath.endsWith(path.sep)) {
      extractedByKey.set(pathKey(relPath), relPath);
    }
  }

  const lookup: Record<string, string> = {};
  for (const file of manifest.files) {
    const relPath = extractedByKey.get(pathKey(file.path));
    if (relPath !== undefined && lookup[file.md5] === undefined) {
      lookup[file.md5] = relPath;
    }
  }

  const missing = extractList.filter(
    (item) => item.md5 === undefined || lookup[item.md5.toLowerCase()] === undefined,
  );
  if (missing.length > 0) {
    return { reason: `${missing.length} listed file(s) not found through the manifest` };
  }
  return { lookup };
}
