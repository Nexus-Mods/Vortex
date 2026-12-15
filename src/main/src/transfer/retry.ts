import { parseError, unknownToError } from "@vortex/shared";
import type { VortexErrorKind } from "@vortex/shared";
import type { RetryContext, RetryStrategy, RetryVerdict } from "@vortex/shared/download";
import { HTTPError } from "got";

import { isCancellation } from "./cancellation";

const nonRetryableKinds = new Set<VortexErrorKind>([
  // Local filesystems errors never resolve themselves.
  "fs:not-found",
  "fs:no-space",
  "fs:already-exists",
  "fs:no-permissions",
  "fs:not-a-directory",
  "fs:not-a-file",
  "fs:directory-not-empty",
  // Server diverged from the bytes we asked for; retrying would repeat the same mismatch.
  "http:protocol-violation",
  // User explicitly stopped us.
  "user-canceled",
]);

// Node reports system errors under libuv's names for the POSIX errno values, linked per code.
const retryableErrorCodes = new Set([
  // Connection timed out (POSIX.1-2001).
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L359-L363
  "ETIMEDOUT",
  // Connection reset (POSIX.1-2001).
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L131-L135
  "ECONNRESET",
  // Connection refused (POSIX.1-2001).
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L125-L129
  "ECONNREFUSED",
  // Broken pipe (POSIX.1-2001).
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L311-L315
  "EPIPE",
  // Network unreachable (POSIX.1-2001).
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L221-L225
  "ENETUNREACH",
  // Connection aborted (POSIX.1-2001).
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L119-L123
  "ECONNABORTED",
  // Operation canceled (POSIX.1-2001). Node fails a pending socket write with it when the TLS
  // connection under it is torn down; the next attempt gets another connection.
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/src/crypto/crypto_tls.cc#L1328-L1336
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/deps/uv/include/uv/errno.h#L107-L111
  "ECANCELED",
  // DNS lookup failed temporarily: getaddrinfo's EAI_AGAIN, which Node passes on under its own name.
  // https://github.com/nodejs/node/blob/51c992f99bc0ec6dc1cafdc9f00defa28eead3ea/lib/internal/errors.js#L820-L828
  "EAI_AGAIN",
  // DNS lookup found no address. Not a POSIX code: Node's name for getaddrinfo's EAI_NODATA and
  // EAI_NONAME (same link as above). For our CDN hosts this is a brief network or DNS outage
  // rather than a host that doesn't exist.
  "ENOTFOUND",
  // got: the server closed the connection before sending all the bytes its Content-Length
  // announced. This is how a CDN dropping a transfer partway through shows up.
  // https://github.com/sindresorhus/got/blob/v15.0.5/source/core/index.ts#L1027-L1045
  // https://github.com/sindresorhus/got/blob/v15.0.5/source/core/index.ts#L827-L843
  "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
  // got: reading the response body failed. ReadError replaces the code of the error it wraps with
  // this one, except for ECONNRESET and ERR_HTTP_CONTENT_LENGTH_MISMATCH, so the original code is
  // on its cause.
  // https://github.com/sindresorhus/got/blob/v15.0.5/source/core/errors.ts#L154-L168
  "ERR_READING_RESPONSE_STREAM",
]);

const retryableStatusCodes = new Set([
  // Request Timeout
  408,
  // Too Many Requests
  429,
  // Internal Server Error
  500,
  // Bad Gateway
  502,
  // Service Unavailable
  503,
  // Gateway Timeout
  504,
]);

/**
 * Creates a retry strategy with exponential backoff and jitter.
 */
export function defaultRetryStrategy(
  maxRetries: number = 3,
  baseDelayMs: number = 1000,
  maxDelayMs: number = 30_000,
): RetryStrategy {
  return ({ attempt, error }: RetryContext): RetryVerdict => {
    if (attempt > maxRetries) return { retry: false };
    if (!isRetryableError(error, retryableErrorCodes, retryableStatusCodes)) {
      return { retry: false };
    }

    const jitter = Math.floor(Math.random() * 200) - 100;
    const delay = Math.min(baseDelayMs * 2 ** (attempt - 1) + jitter, maxDelayMs);

    return { retry: true, delayMs: delay };
  };
}

/**
 * An error is retried when any error in its cause chain carries a retryable code or status, unless
 * a non-retryable kind is reached first. A code we don't recognise doesn't end the search: got
 * wraps a socket error in a `ReadError` with a code of its own, and the socket's code is one level
 * further down.
 */
function isRetryableError(err: Error, codes: Set<string>, statusCodes: Set<number>): boolean {
  if (err instanceof HTTPError && statusCodes.has(err.response.statusCode)) return true;

  if ("code" in err && typeof err.code === "string" && codes.has(err.code)) return true;

  const parsedError = parseError(err);
  if (nonRetryableKinds.has(parsedError.data.kind)) return false;

  if (
    parsedError.data.kind === "http:generic" &&
    parsedError.data.originalCode !== undefined &&
    codes.has(parsedError.data.originalCode)
  ) {
    return true;
  }

  return err.cause instanceof Error ? isRetryableError(err.cause, codes, statusCodes) : false;
}

/**
 * Retry helper that re-invokes `fn` according to the given strategy.
 * Cancellations are never retried. Uses abort-aware sleep so backoff
 * delays are interrupted when the signal fires.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  strategy?: RetryStrategy,
  abortSignal?: AbortSignal,
): Promise<T> {
  if (!strategy) return await fn();

  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (isCancellation(err)) throw err;
      attempt++;
      const verdict = strategy({ attempt, error: unknownToError(err) });
      if (!verdict.retry) throw err;
      await sleep(verdict.delayMs, abortSignal);
    }
  }
}

/**
 * Abort-aware sleep. Resolves after `ms` milliseconds, or rejects
 * immediately if the signal is already aborted or becomes aborted
 * during the wait.
 *
 * @internal
 */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) {
    return new Promise((resolve) => {
      setTimeout(() => resolve(), ms);
    });
  }

  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(
        signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"),
      );
      return;
    }

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    const onAbort = () => {
      clearTimeout(timer);
      reject(
        signal.reason instanceof Error ? signal.reason : new DOMException("Aborted", "AbortError"),
      );
    };

    signal.addEventListener("abort", onAbort, { once: true });
  });
}
