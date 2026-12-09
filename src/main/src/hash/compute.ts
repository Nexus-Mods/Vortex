/**
 * Pure file-hashing core, kept separate from worker.ts (a worker_thread entry
 * point with parentPort side effects) so it can be unit-tested directly.
 */

import { createHash, getHashes } from "node:crypto";
import { open } from "node:fs/promises";
import { pipeline } from "node:stream/promises";

const supportedAlgorithms = new Set(getHashes());

// a file up to this size is read whole; a larger one streams in reads of this size
const READ_SIZE = 1024 * 1024;

/** True if the algorithm name is one crypto.createHash accepts on this build. */
export function isSupportedAlgorithm(algorithm: string): boolean {
  return supportedAlgorithms.has(algorithm);
}

/**
 * Read a file and compute its hex digest. Rejects on an unsupported algorithm
 * or any read error. numBytes is the number of bytes hashed (the file size).
 */
export async function hashFileStream(
  algorithm: string,
  filePath: string,
): Promise<{ hash: string; numBytes: number }> {
  if (!isSupportedAlgorithm(algorithm)) {
    throw new Error(`unsupported hash algorithm: ${algorithm}`);
  }
  const hash = createHash(algorithm);
  const file = await open(filePath);
  try {
    if ((await file.stat()).size <= READ_SIZE) {
      const contents = await file.readFile();
      return { hash: hash.update(contents).digest("hex"), numBytes: contents.length };
    }
    const source = file.createReadStream({ highWaterMark: READ_SIZE, autoClose: false });
    await pipeline(source, hash);
    return { hash: hash.digest("hex"), numBytes: source.bytesRead };
  } finally {
    await file.close();
  }
}
