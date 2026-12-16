/** An ini's keys and values, by section (section name, then key). */
export type IniData = Record<string, Record<string, string>>;

/** The name in `record` matching `name` whatever its case. */
const nameIn = (record: object, name: string): string | undefined => {
  const lower = name.toLowerCase();
  return Object.keys(record).find((existing) => existing.toLowerCase() === lower);
};

/**
 * An ini as the game reads it through the Windows profile API: names match whatever their case,
 * the first of a repeated section or key wins, and a value is everything after the first `=`.
 */
export function parseIni(text: string): IniData {
  const data: IniData = {};
  let section: Record<string, string> | undefined;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith(";")) {
      continue;
    }
    const header = /^\[([^\]]*)\]/.exec(line);
    if (header !== null) {
      section = nameIn(data, header[1]) === undefined ? (data[header[1]] = {}) : undefined;
      continue;
    }
    const separator = line.indexOf("=");
    const key = line.slice(0, separator).trim();
    if (section !== undefined && separator > 0 && nameIn(section, key) === undefined) {
      section[key] = line.slice(separator + 1).trim();
    }
  }
  return data;
}

/** Merges `patch` into `target` onto each name's spelling there, whatever its case; the patch's values win. */
export function mergeIni(target: IniData, patch: IniData): IniData {
  for (const [sectionName, values] of Object.entries(patch)) {
    const section = (target[nameIn(target, sectionName) ?? sectionName] ??= {});
    for (const [key, value] of Object.entries(values)) {
      section[nameIn(section, key) ?? key] = value;
    }
  }
  return target;
}

/** The text of an ini, with CRLF line ends. */
export const serializeIni = (data: IniData): string =>
  Object.entries(data)
    .map(
      ([section, values]) =>
        `[${section}]\r\n${Object.entries(values)
          .map(([key, value]) => `${key}=${value}\r\n`)
          .join("")}`,
    )
    .join("\r\n");
