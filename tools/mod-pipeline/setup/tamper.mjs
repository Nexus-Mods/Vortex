import { existsSync } from "node:fs";
import { rm, writeFile } from "node:fs/promises";
import * as path from "node:path";

/** Changes the deployed game folder behind Vortex's back: replaces, deletes and adds a file. */
export async function tamper({ dataPath }) {
  const edited = path.join(dataPath, "tamper", "edited.txt");
  if (!existsSync(edited)) {
    throw new Error(`${edited} is not deployed; run setup and deploy first`);
  }
  // removed first: writing through the hardlink would change the staged file too
  await rm(edited);
  await writeFile(edited, "edited outside Vortex");
  await rm(path.join(dataPath, "tamper", "deleted.txt"), { force: true });
  await writeFile(path.join(dataPath, "tamper", "added-by-hand.txt"), "added outside Vortex");
  console.log(
    "replaced tamper/edited.txt, deleted tamper/deleted.txt, added tamper/added-by-hand.txt",
  );
}
