import * as path from "node:path";

/** The entries a plugin list holds: every line but its comments and blank lines. */
export const listEntriesOf = (text: string): string[] =>
  text.split(/\r?\n/).filter((line) => !line.startsWith("#") && line.length > 0);

/** Whether two lists hold the same entries in the same order, whatever their letter case. */
export const sameEntries = (lhs: readonly string[], rhs: readonly string[]): boolean =>
  lhs.length === rhs.length &&
  lhs.every((entry, idx) => entry.toLowerCase() === rhs[idx].toLowerCase());

/** The text a plugin list holds, in the encoding the persistor writes it with. */
export const pluginListText = (destinationPath: string, content: Uint8Array): string =>
  Buffer.from(content).toString(
    path.basename(destinationPath) === "plugins.txt" ? "latin1" : "utf8",
  );

/** Whether a plugin list on disk holds other entries than its render; a header the game stamps doesn't count. */
export const isPluginListOutsideChange = (
  destinationPath: string,
  onDisk: Uint8Array,
  rendered: Uint8Array,
): boolean =>
  !sameEntries(
    listEntriesOf(pluginListText(destinationPath, onDisk)),
    listEntriesOf(pluginListText(destinationPath, rendered)),
  );
