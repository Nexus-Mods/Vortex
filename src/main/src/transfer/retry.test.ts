import { VortexError } from "@vortex/shared";
import { ReadError, RequestError } from "got";
import { describe, expect, it } from "vitest";

import { toNetworkError } from "../downloading/errors";
import { defaultRetryStrategy } from "./retry";

const url = new URL("https://files.nexus-cdn.com/1704/198/mod.7z");

/** got attaches the request lazily; the classifier only reads the error itself. */
const noRequest = {} as never;

const strategy = defaultRetryStrategy(3, 10, 100);

function shouldRetry(error: Error, attempt = 1): boolean {
  return strategy({ attempt, error }).retry;
}

function socketError(code: string, message = `${code} from socket`): Error {
  return Object.assign(new Error(message), { code });
}

/** A failed request as the downloader reports it: got's error classified by toNetworkError. */
function requestFailure(code: string): VortexError {
  const cause = socketError(code);
  return toNetworkError(url, new RequestError(cause.message, cause, noRequest));
}

describe("defaultRetryStrategy", () => {
  it.each(["ECANCELED", "ECONNABORTED", "EAI_AGAIN", "ENOTFOUND", "ECONNRESET", "ETIMEDOUT"])(
    "retries a request that failed with %s",
    (code) => {
      expect(shouldRetry(requestFailure(code))).toBe(true);
    },
  );

  it("retries a response that ended short of its Content-Length", () => {
    const cause = socketError(
      "ERR_HTTP_CONTENT_LENGTH_MISMATCH",
      "Content-Length mismatch: expected 124479620 bytes, received 124468759 bytes",
    );

    expect(shouldRetry(toNetworkError(url, new ReadError(cause, noRequest)))).toBe(true);
  });

  it("retries a response stream that failed with no code of its own", () => {
    const cause = new Error("stream failed");

    expect(shouldRetry(toNetworkError(url, new ReadError(cause, noRequest)))).toBe(true);
  });

  it("looks past an unrecognised code to a retryable cause", () => {
    const error = new VortexError(
      "Network request failed",
      { kind: "http:generic", url: url.toString(), originalCode: "ERR_SOME_WRAPPER" },
      { cause: socketError("ETIMEDOUT") },
    );

    expect(shouldRetry(error)).toBe(true);
  });

  it("does not retry a certificate the system doesn't trust", () => {
    expect(shouldRetry(requestFailure("UNABLE_TO_VERIFY_LEAF_SIGNATURE"))).toBe(false);
  });

  it("does not retry a full disk", () => {
    const error = new VortexError("No space left on device", {
      kind: "fs:no-space",
      path: "C:/downloads/mod.7z",
      originalCode: "ENOSPC",
      errno: -4055,
      syscall: "write",
    });

    expect(shouldRetry(error)).toBe(false);
  });

  it("gives up once the retries are used", () => {
    expect(shouldRetry(requestFailure("ECONNRESET"), 4)).toBe(false);
  });
});
