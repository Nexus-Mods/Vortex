import * as path from "path";

import { fs } from "@nexusmods/vortex-api";
import Bluebird from "bluebird";

/**
 * find all files in a directory that match a certain name filter and are newer
 * than the specified age
 *
 * @param {string} gamePath
 * @param {(name: string) => boolean} nameFilter
 * @param {Date} minAge
 * @returns {Bluebird<string[]>}
 */
function filesNewer(
  searchPath: string,
  nameFilter: (name: string) => boolean,
  minAge: Date,
): Bluebird<string[]> {
  return fs
    .readdirAsync(searchPath)
    .then((files: string[]) => {
      // stat all files that match the name filter
      const matches = files.filter(nameFilter);
      return Bluebird.map(matches, (file) =>
        fs.statAsync(path.join(searchPath, file)).then((stats: fs.Stats) =>
          Bluebird.resolve({
            name: file,
            stats,
          }),
        ),
      );
    })
    .then((fileStats: Array<{ name: string; stats: fs.Stats }>) =>
      fileStats.filter((file) => file.stats.mtime > minAge).map((file) => file.name),
    );
}

export default filesNewer;
