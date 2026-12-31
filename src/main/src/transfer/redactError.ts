import { redactUrlsInText } from "@vortex/shared";

/**
 * Redacts every URL in an error's message and stack, in place.
 *
 * got's `HTTPError` puts the full request URL in its message (`… (Forbidden): GET https://…`),
 * and so in its stack. A signed download or presigned upload link carries its credential in the
 * query, and the classified error keeps got's error as its `cause`, which is logged
 * (`Caused by: HTTPError …`) and crosses to the renderer. Redacted in place rather than replaced:
 * retrying reads the live error's class and `response.statusCode` down the cause chain.
 */
export function redactUrlsInError(err: unknown): void {
  if (!(err instanceof Error)) return;
  err.message = redactUrlsInText(err.message);
  if (err.stack !== undefined) err.stack = redactUrlsInText(err.stack);
}
