import { PIPELINE_FLAG } from "../lib/apply.mjs";
import { connect } from "../lib/cdp.mjs";
import {
  buildFolders,
  buildSettingsFolders,
  checkSettingsFolders,
  deleteLastSetup,
  registerWith,
  stagedMods,
} from "../lib/scenario.mjs";
import { launchVortex } from "../lib/vortex.mjs";

/**
 * Deletes what an earlier run made, so every run starts fresh, builds the setup, starts dev Vortex,
 * registers the game, the mods and the profiles with it and sets the pipeline flag as `--pipeline`
 * says. `--reset` only deletes; `--no-launch` only builds the folders.
 */
export async function setup(context) {
  const { root, port } = context;
  const pipeline = context.choice("pipeline", ["off", "on"]);
  checkSettingsFolders();
  if (context.flag("reset")) {
    await deleteLastSetup(context);
    console.log(`deleted ${root} and the fake Skyrim SE's settings folders`);
    return;
  }
  const mods = stagedMods(context);
  // a deployed file is its staged file, so every setup starts from nothing
  await deleteLastSetup(context);
  await buildFolders(context, mods);
  console.log(`fake Skyrim SE in ${root}`);
  if (context.flag("no-launch")) {
    return;
  }

  await buildSettingsFolders();
  launchVortex(context);
  const session = await connect(port);
  try {
    await registerWith(session, context, mods, { isPipelineOn: pipeline === "on" });
  } catch (err) {
    console.error(`setup failed; Vortex may still be running on debug port ${port}`);
    throw err;
  } finally {
    session.close();
  }
  console.log(
    `Vortex manages it with ${mods.length} mods and the ${PIPELINE_FLAG} flag ${pipeline}; ` +
      `debug port ${port}. Deploy from the UI.`,
  );
}
