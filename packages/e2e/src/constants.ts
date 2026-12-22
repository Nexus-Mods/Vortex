export const SDV_MOD_URL = "https://www.nexusmods.com/stardewvalley/mods/2400";

/**
 * Vintage Interface v2 — a CP content pack that visibly reskins the UI. The
 * target mod for the uninstall/disable specs: installs cleanly alongside SMAPI
 * and its deployed files are easy to assert on in the game's Mods folder.
 */
export const SDV_VINTAGE_INTERFACE_MOD_URL = "https://www.nexusmods.com/stardewvalley/mods/4697";

export const SDV_FILE_REQUIREMENT_MOD_URL = "https://www.nexusmods.com/stardewvalley/mods/49786";
export const SDV_FILE_REQUIREMENT_TARGET_URLS = [
  "https://www.nexusmods.com/stardewvalley/mods/5382",
  "https://www.nexusmods.com/stardewvalley/mods/49098",
];
// Free users are sent to the required file on the mod's Files tab
// (`?tab=files&file_id=<id>&nmm=1`); the bare mod page is also accepted.
export const SDV_FILE_REQUIREMENT_TARGET_URL_PATTERN =
  /nexusmods\.com\/stardewvalley\/mods\/(5382|49098)(\?tab=files&file_id=\d+&nmm=1)?$/;
export const SDV_OR_FILE_REQUIREMENT_MOD_URL = "https://www.nexusmods.com/stardewvalley/mods/47938";
/**
 * Mail Framework Mod — one main file, offers a Mod Manager download, and declares
 * SMAPI only as a legacy page-level (mod-to-mod) requirement, so it surfaces as a
 * Health Check suggestion. The fixture must keep `legacyModRequirementsEnabled`
 * on: once an author moves to file requirements, the API drops the page-level
 * requirement (LAZ-852, skipDisabledRequirements) and it shows as a
 * file-requirement warning instead. That is what happened to GMCM, mods/5098, the
 * previous fixture. The symptom: health-check-mod-requirement.spec.ts fails at its
 * first suggestions.row() assertion, with a "Missing required mod for:" warning on
 * the page. Pick another fixture then.
 */
export const SDV_MOD_REQUIREMENT_MOD_URL = "https://www.nexusmods.com/stardewvalley/mods/1536";
