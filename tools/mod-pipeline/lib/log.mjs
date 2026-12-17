/** Reading the log of the setup's Vortex. */

import { readdir, readFile } from "node:fs/promises";
import * as path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const SEEDED_MESSAGE = "seeded previous lockfile from manifest";

/** How many times this Vortex's log says a plan seeded its previous lockfile. */
export async function seedCount({ userDataPath }) {
  // the renderer's log lines reach the file through the main process
  await sleep(2000);
  const logNames = (await readdir(userDataPath)).filter((name) => /^vortex.*\.log$/.test(name));
  const logs = await Promise.all(
    logNames.map((name) => readFile(path.join(userDataPath, name), "utf8")),
  );
  return logs.reduce((count, log) => count + log.split(SEEDED_MESSAGE).length - 1, 0);
}
