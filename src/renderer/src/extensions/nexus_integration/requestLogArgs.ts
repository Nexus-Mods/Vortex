/**
 * Formats the arguments of a Nexus API call for `network.log`.
 *
 * `network.log` goes into support bundles, which users post publicly, so arguments that grant
 * access are replaced here, before the line is written to disk.
 */

export const REDACTED_ARG = "<redacted>";

/**
 * Arguments that grant access, by method: `"all"` leaves every argument out, a list of indices
 * replaces just those. `getDownloadURLs` takes a free user's download key and its expiry from
 * the nxm link.
 */
const SENSITIVE_ARGS: Record<string, "all" | readonly number[]> = {
  setKey: "all",
  validateKey: [0],
  getDownloadURLs: [2, 3],
};

/**
 * A redacted argument that holds a value becomes `<redacted>`. An empty one is printed as it
 * is, so the line still shows whether a key was passed (Premium downloads pass none).
 */
export function formatRequestArgs(prop: string, args: readonly unknown[] | undefined): string {
  const sensitive = SENSITIVE_ARGS[prop];
  if (sensitive === "all" || args === undefined) {
    return "";
  }
  return args
    .map((arg, idx) => {
      // Same text `join` gave before: empty for undefined and null, arrays comma-joined
      // oxlint-disable-next-line typescript/no-base-to-string -- keeps every other network.log line unchanged
      const text = arg === undefined || arg === null ? "" : String(arg);
      return text !== "" && sensitive?.includes(idx) ? REDACTED_ARG : text;
    })
    .join(", ");
}
