import type { IMod } from "../../types/IMod";

/**
 * A mod's category, as a string, "" for none: its first, as one may be kept as a number, or as
 * several ids in a string.
 */
export const modCategory = (mod: IMod): string => {
  const category: unknown = mod.attributes?.category;
  return typeof category === "string" || typeof category === "number"
    ? String(category).split(",")[0]
    : "";
};
