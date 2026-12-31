import { type FileHandle as NodeFileHandle, access, open } from "node:fs/promises";
import type { IncomingHttpHeaders } from "node:http";

import { getErrorCode } from "@vortex/shared";
import { VortexError, parseError, redactUrlForLog } from "@vortex/shared";
import type {
  ByteRange,
  Chunk,
  Chunker,
  ChunkProgress,
  Progress,
  ResolvedEndpoint,
  Resolver,
  RetryStrategy,
} from "@vortex/shared/download";
import type { Got, Headers, ExtendOptions } from "got";
import got from "got";
import type { RateLimiter } from "limiter";
import PQueue from "p-queue";
import type { CookieJar } from "tough-cookie";

import { isCancellation } from "../transfer/cancellation";
import { withRetry } from "../transfer/retry";
import type { TimeoutOptions } from "../transfer/timeouts";
import { createGotTimeoutOptions } from "../transfer/timeouts";
import { toNetworkError } from "./errors";
import type { ProgressReporter } from "./progress";
import type { NormalizedResource } from "./resolver";
import { normalize } from "./resolver";

export const defaultChunkConcurrency = 4;

// Received data is written in blocks of about this size rather than per network chunk (16-64 KiB).
// Each write raises a change event in every watcher of the download folder, the renderer's
// among them, so per-chunk writes flooded it with ~1000 events a second.
const WRITE_BATCH_BYTES = 1024 * 1024;

/** @internal */
export type Checkpoint = {
  etag: string | undefined;
  completedRanges: ByteRange[];
};

export type { TimeoutOptions };

type SessionGotOptions = {
  cookieJar?: CookieJar;
  abortSignal?: AbortSignal;
  timeout?: TimeoutOptions;
  userAgent?: string;
};

/** @internal */
export function createSessionGot(options?: SessionGotOptions): Got {
  return got.extend({
    cookieJar: options?.cookieJar,
    signal: options?.abortSignal,
    timeout: createGotTimeoutOptions(options?.timeout),
    retry: { limit: 0 },
    headers: {
      "User-Agent": options?.userAgent,
    },
  } satisfies ExtendOptions);
}

/** @internal */
export async function download<T>(
  resource: T,
  dest: string,
  strategy: {
    resolver: Resolver<T>;
    chunker: Chunker<T>;
    rateLimiter?: RateLimiter;
    retry?: RetryStrategy;
  },
  options?: SessionGotOptions & {
    progressReporter?: ProgressReporter;
    chunkConcurrency?: number;
    checkpoint?: Checkpoint;
  },
): Promise<void> {
  if (options?.abortSignal?.aborted) {
    throw new VortexError("Download cancelled", { kind: "user-canceled", skipped: false });
  }

  // Resuming opens the partial file with r+, which requires it to exist; drop the checkpoint when
  // that file is missing so the download starts fresh.
  let checkpoint = options?.checkpoint;
  if (checkpoint !== undefined) {
    try {
      await access(dest);
    } catch (err) {
      // Only a missing file (ENOENT) invalidates the checkpoint; any other access error is left for
      // open() below to surface.
      if (getErrorCode(err) === "ENOENT") {
        checkpoint = undefined;
      }
    }
  }

  const sessionGot = createSessionGot(options);

  let resolved: NormalizedResource;
  try {
    resolved = normalize(await strategy.resolver(resource));
  } catch (err) {
    throw new VortexError("Resolver failed", { kind: "download:resolver-error" }, { cause: err });
  }

  let probe: ProbeResult;
  try {
    probe = await withRetry(
      () => probeUrl(sessionGot, resolved.probeEndpoint, checkpoint?.etag ?? undefined),
      strategy.retry,
      options?.abortSignal,
    );
  } catch (err) {
    if (isCancellation(err)) {
      throw new VortexError(
        "Download cancelled",
        { kind: "user-canceled", skipped: false },
        { cause: err },
      );
    }

    throw toNetworkError(resolved.probeEndpoint, err);
  }

  if (options?.progressReporter) {
    if (probe.etag) options.progressReporter.etag = probe.etag;
    if (probe.fileName) options.progressReporter.fileName = probe.fileName;
  }

  const chunks: Chunk[] =
    probe.acceptsRanges && probe.size
      ? await Promise.resolve(strategy.chunker(probe.size, resource))
      : [];
  const isChunked = chunks.length > 1;

  const completedRanges = checkpoint?.completedRanges ?? [];
  const pendingChunks = chunks.filter(
    (chunk) =>
      !completedRanges.some((r) => r.start <= chunk.range.start && r.end >= chunk.range.end),
  );

  let handle: FileHandle;

  try {
    // https://nodejs.org/api/fs.html#file-system-flags
    // 'w+': Open file for reading and writing. The file is created (if it does not exist) or truncated (if it exists).
    // 'r+': Open file for reading and writing. An exception occurs if the file does not exist.
    const flag = checkpoint ? "r+" : "w+";
    const fd = await open(dest, flag);
    handle = { fd, path: dest };
  } catch (err) {
    throw parseError(err, { path: dest }, () => `Failed to open ${dest}`);
  }

  if (checkpoint && probe.size) {
    try {
      await handle.fd.truncate(probe.size);
    } catch (err) {
      throw parseError(err, { path: handle.path }, () => `Failed to truncate ${handle.path}`);
    }
  }

  try {
    if (isChunked) {
      const chunkQueue = new PQueue({
        concurrency: options?.chunkConcurrency ?? defaultChunkConcurrency,
      });

      let chunkProgress: Map<number, ChunkProgress> | undefined = undefined;
      if (options?.progressReporter) {
        chunkProgress = options.progressReporter.initChunked(chunks, probe.size!);

        // fast forward progress reporter to checkpoint
        for (const chunk of chunks) {
          const isComplete = completedRanges.some(
            (r) => r.start <= chunk.range.start && r.end >= chunk.range.end,
          );
          if (isComplete) {
            const progress = chunkProgress.get(chunk.index);
            if (!progress) continue;
            const size = chunk.range.end - chunk.range.start + 1;
            progress.bytesReceived = size;
            progress.bytesWritten = size;
          }
        }
      }

      await chunkQueue.addAll(
        pendingChunks.map((chunk) => async () => {
          // Tracked even without a progress reporter: a retry resumes from what is on disk.
          const progress = chunkProgress?.get(chunk.index) ?? { bytesReceived: 0, bytesWritten: 0 };

          return withRetry(
            () => {
              // A failed attempt drops what it received but hadn't written yet, so the count of
              // received bytes falls back to the written ones.
              progress.bytesReceived = progress.bytesWritten;

              return downloadChunk(sessionGot, chunk, resolved, probe, handle, {
                abortSignal: options?.abortSignal,
                rateLimiter: strategy.rateLimiter,
                progress,
              });
            },
            strategy.retry,
            options?.abortSignal,
          );
        }),
      );
    } else {
      // Compute the checkpoint baseline: the contiguous byte position
      // that was already completed before this download call. On retry
      // we reset back to this position rather than to zero, because
      // those bytes are already valid on disk.
      let checkpointPosition = 0;

      if (checkpoint && completedRanges.length > 0) {
        const sortedRanges = completedRanges.toSorted((a, b) => a.start - b.start);

        let currentEnd = -1;

        for (const range of sortedRanges) {
          if (range.start === currentEnd + 1) {
            currentEnd = range.end;
          } else if (range.start === 0) {
            currentEnd = range.end;
          } else {
            break;
          }
        }

        checkpointPosition = currentEnd + 1;
      }

      const progress = options?.progressReporter?.init(probe.size);

      await withRetry(
        () => {
          // Reset write position and progress back to the checkpoint
          // baseline on every attempt. Any bytes written by a previous
          // failed attempt will be overwritten.
          const writePosition = checkpointPosition;

          if (progress) {
            progress.bytesReceived = checkpointPosition;
            progress.bytesWritten = checkpointPosition;
          }

          let expectedRemainingBytes: number | undefined = undefined;
          let rangeChunk: Chunk | undefined = undefined;

          if (probe.size && writePosition > 0) {
            expectedRemainingBytes = probe.size - writePosition;
          }

          // When the server supports range requests, use a Range header
          // even in the non-chunked path. This avoids re-downloading
          // already-completed bytes when resuming and lets the server
          // send only the remainder of the file.
          if (probe.acceptsRanges && probe.size && writePosition > 0) {
            rangeChunk = {
              index: 0,
              range: { start: writePosition, end: probe.size - 1 },
            };
            expectedRemainingBytes = probe.size - writePosition;
          }

          return downloadStream(sessionGot, resolved.probeEndpoint, handle, writePosition, {
            progress: progress,
            abortSignal: options?.abortSignal,
            rateLimiter: strategy.rateLimiter,
            etag: probe.etag ?? undefined,
            chunk: rangeChunk ?? undefined,
            expectedRemainingBytes,
          });
        },
        strategy.retry,
        options?.abortSignal,
      );
    }
  } catch (err) {
    if (isCancellation(err)) {
      throw new VortexError(
        "Download cancelled",
        { kind: "user-canceled", skipped: false },
        { cause: err },
      );
    }

    throw err;
  } finally {
    await handle.fd.close();
  }
}

async function probeUrl(
  got: Got,
  endpoint: ResolvedEndpoint,
  previousETag: string | undefined,
): Promise<ProbeResult> {
  const response = await got.head(endpoint.url, {
    headers: createHeaders(previousETag, undefined, endpoint.headers),
  });

  const contentType = response.headers["content-type"] ?? "";
  if (contentType.startsWith("text/html")) {
    throw new VortexError("Server returned an HTML page instead of a file", {
      kind: "download:is-html",
      url: redactUrlForLog(endpoint.url),
    });
  }

  const size = getSize(response.headers, "content-length");

  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Accept-Ranges
  // NOTE(erri120): only valid range units are "bytes" and "none"
  // https://www.iana.org/assignments/http-parameters/http-parameters.xhtml#range-units
  const acceptsRanges = response.headers["accept-ranges"] === "bytes";

  // https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/ETag
  const etag = response.headers.etag;

  // NOTE(erri120): Server has to do the precondition check of the ETag.
  if (etag && previousETag && etag !== previousETag) {
    throw new VortexError("ETag has changed, server didn't validate precondition", {
      kind: "http:protocol-violation",
      url: redactUrlForLog(endpoint.url),
    });
  }

  const fileName =
    getContentDispositionFileName(response.headers) ?? getFileNameFromUrl(endpoint.url.toString());

  return { size, acceptsRanges, etag, fileName };
}

/**
 * Create a got stream with an immediate no-op error listener.
 *
 * got internally calls `this.destroy(new AbortError())` inside an
 * `abort` event listener on the signal.  If the stream has no `error`
 * listener at that moment Node promotes the error to an uncaught
 * exception.  Attaching a no-op listener here prevents that;
 * downstream consumers still receive the error
 * through their own mechanisms.
 */
function createGotStream(
  got: Got,
  endpoint: ResolvedEndpoint,
  options: {
    etag?: string;
    chunk?: Chunk;
  },
) {
  const stream = got.stream(endpoint.url, {
    headers: createHeaders(options?.etag, options?.chunk, endpoint.headers),
  });

  stream.on("error", () => {});

  return stream;
}

async function consumeTokens(
  limiter: RateLimiter,
  bytes: number,
  abortSignal?: AbortSignal,
): Promise<void> {
  let remaining = bytes;
  while (remaining > 0) {
    abortSignal?.throwIfAborted();
    const toRemove = Math.min(remaining, limiter.tokenBucket.bucketSize);
    const delay = limiter.removeTokens(toRemove);
    await delay;
    remaining -= toRemove;
  }
}

async function downloadStream(
  got: Got,
  endpoint: ResolvedEndpoint,
  handle: FileHandle,
  writePosition: number,
  options: {
    progress?: { bytesReceived: number; bytesWritten: number };
    abortSignal?: AbortSignal;
    rateLimiter?: RateLimiter;
    etag?: string;
    chunk?: Chunk;
    expectedRemainingBytes?: number;
  },
): Promise<void> {
  const { progress } = options;
  const stream = createGotStream(got, endpoint, {
    etag: options.etag,
    chunk: options.chunk,
  });

  let remaining = options.expectedRemainingBytes;

  // received but not yet written; dropped on abort, which is safe as checkpoints only count
  // bytesWritten, so a resume refetches it
  let pending: Buffer[] = [];
  let pendingBytes = 0;
  const flush = async () => {
    if (pendingBytes === 0) return;
    const block = pending.length === 1 ? pending[0]! : Buffer.concat(pending, pendingBytes);
    pending = [];
    pendingBytes = 0;
    try {
      let offset = 0;
      while (offset < block.length) {
        const result = await handle.fd.write(block, offset, block.length - offset, writePosition);
        if (result.bytesWritten === 0) {
          throw new Error("write made no progress");
        }
        offset += result.bytesWritten;
        writePosition += result.bytesWritten;
        if (progress) progress.bytesWritten += result.bytesWritten;
      }
    } catch (err) {
      throw parseError(err, { path: handle.path }, () => `Failed to write to ${handle.path}`);
    }
  };

  try {
    for await (const data of stream) {
      const buffer = data as Buffer;
      if (progress) progress.bytesReceived += buffer.length;

      if (remaining !== undefined) {
        if (buffer.length > remaining) {
          throw new VortexError(
            `Server sent ${buffer.length} bytes but only ${remaining} were expected; response exceeds requested range`,
            { kind: "http:protocol-violation", url: redactUrlForLog(endpoint.url) },
          );
        }
        remaining -= buffer.length;
      }

      if (options.rateLimiter) {
        await consumeTokens(options.rateLimiter, buffer.length, options.abortSignal);
      }

      pending.push(buffer);
      pendingBytes += buffer.length;
      if (pendingBytes >= WRITE_BATCH_BYTES) {
        await flush();
      }
    }
    await flush();
  } catch (err) {
    if (err instanceof VortexError || isCancellation(err)) throw err;
    throw toNetworkError(stream.requestUrl!, err);
  }
}

/**
 * Downloads the part of `chunk` not yet on disk: `progress.bytesWritten` bytes from the chunk's
 * start are already written, so a retried chunk asks only for the rest.
 */
async function downloadChunk(
  got: Got,
  chunk: Chunk,
  resource: NormalizedResource,
  probe: ProbeResult,
  handle: FileHandle,
  options: {
    progress: Progress;
    rateLimiter?: RateLimiter;
    abortSignal?: AbortSignal;
  },
): Promise<void> {
  options.abortSignal?.throwIfAborted();

  const start = chunk.range.start + options.progress.bytesWritten;
  if (start > chunk.range.end) return;

  // the endpoint is chosen by the whole chunk; only the requested range shrinks
  const endpoint = await resource.chunkEndpoint(chunk);
  const remainder: Chunk = { index: chunk.index, range: { start, end: chunk.range.end } };

  await downloadStream(got, endpoint, handle, start, {
    chunk: remainder,
    expectedRemainingBytes: chunk.range.end - start + 1,
    etag: probe.etag,
    progress: options.progress,
    rateLimiter: options.rateLimiter,
    abortSignal: options.abortSignal,
  });
}

function createHeaders(
  etag: string | undefined,
  chunk: Chunk | undefined,
  additionalHeaders?: Record<string, string>,
): Headers {
  const range = chunk ? `bytes=${chunk.range.start}-${chunk.range.end}` : undefined;

  // Weak ETags MUST NOT be used with preconditions. The "W/" prefix is case sensitive.
  // https://www.rfc-editor.org/rfc/rfc9110#name-etag
  const isStrongETag = etag && !etag.startsWith("W/");
  const ifMatch = isStrongETag ? etag : undefined;

  return {
    Range: range,
    "If-Match": ifMatch,
    ...(additionalHeaders ?? {}),
  };
}

function getSize(
  headers: IncomingHttpHeaders,
  header: "content-length" | "content-range",
): number | undefined {
  const rawValue = headers[header];
  if (!rawValue) return undefined;

  let parsed: number | undefined;
  if (header === "content-length") {
    // https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Length
    // Content-Length: <length>
    parsed = parseInt(rawValue, 10);
  } else if (header === "content-range") {
    // https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Range
    // Content-Range: <unit> <range>/<size>
    // Content-Range: <unit> <range>/*
    // Content-Range: <unit> */<size>
    const slashIndex = rawValue.lastIndexOf("/");
    if (slashIndex === -1) return undefined;

    const size = rawValue.slice(slashIndex + 1);
    if (size === "*") return undefined;

    parsed = parseInt(size, 10);
  }

  if (parsed === undefined || parsed < 0 || isNaN(parsed)) return undefined;
  return parsed;
}

function getContentDispositionFileName(headers: IncomingHttpHeaders): string | undefined {
  const raw = headers["content-disposition"];
  if (!raw) return undefined;
  // RFC 6266: filename* (encoded) takes priority over filename.
  const starMatch = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(raw);
  if (starMatch && starMatch[1]) {
    try {
      return decodeURIComponent(starMatch[1].trim());
    } catch {
      // fall through to plain filename
    }
  }

  const plainMatch = /filename\s*=\s*"?([^";]+)"?/i.exec(raw);
  return plainMatch && plainMatch[1] ? plainMatch[1].trim() : undefined;
}

function getFileNameFromUrl(url: string): string | undefined {
  try {
    const basename = decodeURIComponent(new URL(url).pathname.split("/").at(-1) ?? "");
    return basename.length > 0 ? basename : undefined;
  } catch {
    return undefined;
  }
}

type ProbeResult = {
  size: number | undefined;
  acceptsRanges: boolean;
  etag: string | undefined;
  fileName: string | undefined;
};

type FileHandle = { fd: NodeFileHandle; path: string };
