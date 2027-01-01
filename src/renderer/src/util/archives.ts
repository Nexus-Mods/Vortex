import * as path from "path";

import type PromiseBB from "bluebird";

import type { IArchiveHandler } from "../types/IExtensionContext";

const archiveExtLookup = new Set<string>([
  // Standard archive formats
  ".zip",
  ".7z",
  ".rar",
  ".tar",
  ".gz",
  ".gzip",
  ".tgz",
  ".bz2",
  ".bzip2",
  ".tbz2",
  ".xz",
  ".txz",
  ".lzma",
  ".lzh",
  ".z",
  ".zst",
  ".zstd",
  ".cab",
  ".arj",
  // Split archive parts
  ".z01",
  ".r00",
  ".001",
  // Mod-specific archive formats
  ".fomod",
  ".dazip",
]);

// Extensions pass registerArchiveType an extension without a leading dot (e.g. "ba2").
const registeredArchiveExtLookup = new Set<string>();

export function registerArchiveExtension(extension: string): void {
  if (extension == null || extension.length === 0) {
    return;
  }
  const normalized = extension.startsWith(".") ? extension.slice(1) : extension;
  registeredArchiveExtLookup.add(normalized.toLowerCase());
}

export function knownArchiveExt(filePath: string): boolean {
  if (filePath == null || filePath.length === 0) {
    return false;
  }
  const extWithDot = path.extname(filePath).toLowerCase();
  if (archiveExtLookup.has(extWithDot)) {
    return true;
  }
  if (extWithDot.length === 0) {
    return false;
  }
  return registeredArchiveExtLookup.has(extWithDot.slice(1));
}

/**
 * wrapper around an format-specific archive handler
 *
 * @export
 * @class Archive
 */
export class Archive {
  private mHandler: IArchiveHandler;

  constructor(handler: IArchiveHandler) {
    this.mHandler = handler;
  }

  /**
   * list files at the specified path
   */
  public get readDir(): ((archivePath: string) => PromiseBB<string[]>) | undefined {
    return this.mHandler.readDir
      ? (archivePath: string) => this.mHandler.readDir(archivePath)
      : undefined;
  }

  /**
   * read a file at the specified path via a stream
   */
  public get readFile(): ((filePath: string) => NodeJS.ReadableStream) | undefined {
    return this.mHandler.readFile
      ? (filePath: string) => this.mHandler.readFile(filePath)
      : undefined;
  }

  /**
   * extract a single file
   */
  public get extractFile():
    | ((filePath: string, outputPath: string) => PromiseBB<void>)
    | undefined {
    return this.mHandler.extractFile
      ? (filePath: string, outputPath: string) => this.mHandler.extractFile(filePath, outputPath)
      : undefined;
  }

  /**
   * extract the entire archive
   */
  public get extractAll(): ((outputPath: string) => PromiseBB<void>) | undefined {
    return this.mHandler.extractAll
      ? (outputPath: string) => this.mHandler.extractAll(outputPath)
      : undefined;
  }

  /**
   * create this archive from the files in sourcePath
   */
  public get create(): ((sourcePath: string) => PromiseBB<void>) | undefined {
    return this.mHandler.create
      ? (sourcePath: string) => this.mHandler.create(sourcePath)
      : undefined;
  }

  /**
   * add a single file to the archive
   */
  public get addFile(): ((filePath: string, sourcePath: string) => PromiseBB<void>) | undefined {
    return this.mHandler.addFile
      ? (filePath: string, sourcePath: string) => this.mHandler.addFile(filePath, sourcePath)
      : undefined;
  }

  public get write(): (() => PromiseBB<void>) | undefined {
    return this.mHandler.write ? () => this.mHandler.write() : undefined;
  }
}
