import { readFile, writeFile } from "node:fs/promises";

interface IChanges {
  added: string[];
  removed: string[];
  changed: string[];
}

interface ParsedLine {
  raw: string;
  section?: string;
  key?: string;
}

function parseLines(content: string): {
  lines: ParsedLine[];
  data: Record<string, Record<string, string>>;
  eol: string;
} {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const rawLines = content.length === 0 ? [] : content.split(/\r?\n/);
  const data: Record<string, Record<string, string>> = {};
  const lines: ParsedLine[] = [];
  let currentSection: string | undefined;

  for (const raw of rawLines) {
    const trimmed = raw.trim();
    if (trimmed.length === 0 || trimmed.startsWith(";") || trimmed.startsWith("#")) {
      lines.push({ raw, section: currentSection });
      continue;
    }

    const secMatch = trimmed.match(/^\[([^\]]+)\]/);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      if (data[currentSection] === undefined) {
        data[currentSection] = {};
      }
      lines.push({ raw, section: currentSection });
      continue;
    }

    const eqIdx = raw.indexOf("=");
    if (eqIdx !== -1 && currentSection !== undefined) {
      const key = raw.slice(0, eqIdx).trim();
      const val = raw.slice(eqIdx + 1).trim();
      if (key.length > 0) {
        data[currentSection][key] = val;
        lines.push({ raw, section: currentSection, key });
        continue;
      }
    }

    lines.push({ raw, section: currentSection });
  }

  return { lines, data, eol };
}

/**
 * Pure-JS INI format compatible with Windows GetPrivateProfileString /
 * WritePrivateProfileString semantics, used on non-Windows platforms where
 * winapi-bindings is unavailable.
 */
export default class PosixIniFormat {
  public async read(filePath: string): Promise<Record<string, Record<string, string>>> {
    try {
      const content = await readFile(filePath, "utf8");
      return parseLines(content).data;
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === "ENOENT") {
        return {};
      }
      throw err;
    }
  }

  public async write(
    filePath: string,
    data: Record<string, Record<string, string>>,
    changes: IChanges,
  ): Promise<void> {
    let existing = "";
    try {
      existing = await readFile(filePath, "utf8");
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        throw err;
      }
    }

    const parsed = parseLines(existing);
    const lines = parsed.lines;
    const eol = parsed.eol;

    const findLineIndex = (section: string, key: string): number => {
      const secLow = section.toLowerCase();
      const keyLow = key.toLowerCase();
      return lines.findIndex(
        (l) =>
          l.section !== undefined &&
          l.key !== undefined &&
          l.section.toLowerCase() === secLow &&
          l.key.toLowerCase() === keyLow,
      );
    };

    const findSectionInsertIndex = (section: string): number => {
      const secLow = section.toLowerCase();
      let secStart = -1;
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        if (
          l.key === undefined &&
          l.section?.toLowerCase() === secLow &&
          l.raw.trim().startsWith("[")
        ) {
          secStart = i;
        } else if (secStart !== -1 && l.key === undefined && l.raw.trim().startsWith("[")) {
          // Insert before trailing blank lines preceding the next section
          let insertAt = i;
          while (insertAt > secStart + 1 && lines[insertAt - 1].raw.trim() === "") {
            insertAt--;
          }
          return insertAt;
        }
      }
      if (secStart !== -1) {
        let insertAt = lines.length;
        while (insertAt > secStart + 1 && lines[insertAt - 1].raw.trim() === "") {
          insertAt--;
        }
        return insertAt;
      }
      return -1;
    };

    for (const fullKey of changes.removed ?? []) {
      const [section, key] = fullKey.split("###");
      if (!section || !key) continue;
      const idx = findLineIndex(section, key);
      if (idx !== -1) {
        lines.splice(idx, 1);
      }
    }

    const upserts = [...(changes.changed ?? []), ...(changes.added ?? [])];
    for (const fullKey of upserts) {
      const [section, key] = fullKey.split("###");
      if (!section || !key) continue;
      const val = data?.[section]?.[key];
      if (val === undefined) continue;
      const rendered = `${key}=${val}`;
      const existingIdx = findLineIndex(section, key);
      if (existingIdx !== -1) {
        lines[existingIdx] = { raw: rendered, section, key };
      } else {
        const insertIdx = findSectionInsertIndex(section);
        if (insertIdx !== -1) {
          lines.splice(insertIdx, 0, { raw: rendered, section, key });
        } else {
          if (lines.length > 0 && lines[lines.length - 1].raw.trim() !== "") {
            lines.push({ raw: "" });
          }
          lines.push({ raw: `[${section}]`, section });
          lines.push({ raw: rendered, section, key });
        }
      }
    }

    const output = lines.map((l) => l.raw).join(eol);
    await writeFile(
      filePath,
      output.endsWith(eol) || output.length === 0 ? output : output + eol,
      "utf8",
    );
  }
}
