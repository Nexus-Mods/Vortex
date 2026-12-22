import { VortexError, parseError, redactUrlForLog, redactUrlsInText } from "@vortex/shared";
import type { ResolvedEndpoint } from "@vortex/shared/download";
import { HTTPError, RequestError, TimeoutError } from "got";

/**
 * Classifies an error thrown by the downloader network code path into the
 * matching `http:*` {@link VortexError} kind. Anything we can't pin down is
 * funnelled through {@link parseError} so the same Node/POSIX classification
 * the FS backend uses drives the network fallback (network POSIX codes with
 * a URL context collapse to `http:generic`, everything else to `os:generic`
 * or `unknown`).
 *
 * The error carries the URL redacted: a signed CDN link's `md5` and `user_id` are a working
 * download link, and the error ends up in the log and in dialogs. Nothing reads the URL back
 * from the error to retry with.
 */
export function toNetworkError(endpoint: URL | ResolvedEndpoint, err: unknown): VortexError {
  const url = endpoint instanceof URL ? endpoint : endpoint.url;
  const urlString = redactUrlForLog(url);
  redactUrlsInError(err);

  if (err instanceof TimeoutError) {
    return new VortexError(
      "Request timed out",
      { kind: "http:timeout", url: urlString },
      { cause: err },
    );
  }

  if (err instanceof HTTPError) {
    if (err.response.statusCode === 412) {
      return new VortexError(
        "Server returned 412 Precondition Failed due to a resource change",
        { kind: "http:precondition-failed", url: urlString },
        { cause: err },
      );
    }

    return new VortexError(
      `Server returned ${err.response.statusCode}`,
      { kind: "http:bad-status", url: urlString, statusCode: err.response.statusCode },
      { cause: err },
    );
  }

  if (err instanceof RequestError) {
    const parsed = parseError(err, { url: urlString }, ({ data, isTransient }) =>
      data.kind === "http:generic" || data.kind === "os:generic"
        ? `Network request failed${isTransient ? " (transient)" : ""}`
        : undefined,
    );
    if (parsed.data.kind !== "unknown") return parsed;

    // got's own codes (ERR_READING_RESPONSE_STREAM, ...) have no POSIX mapping; the retry
    // strategy decides by `originalCode`
    return new VortexError(
      "Network request failed",
      { kind: "http:generic", url: urlString, originalCode: err.code },
      { cause: err },
    );
  }

  return parseError(err, { url: urlString });
}

/**
 * got's `HTTPError` puts the full request URL in its message (`… (Forbidden): GET https://…`),
 * and so in its stack, and it stays on the classified error as `cause`, which crosses to the
 * renderer and is logged there. Redacted in place rather than replaced: retrying reads the live
 * error's class and `response.statusCode` down the cause chain.
 */
function redactUrlsInError(err: unknown): void {
  if (!(err instanceof Error)) return;
  err.message = redactUrlsInText(err.message);
  if (err.stack !== undefined) err.stack = redactUrlsInText(err.stack);
}
