import type { IMod } from "../../../mod_management/types/IMod";
import { MOD_TYPE } from "../../constants";

type Mods = { [modId: string]: IMod };

const isWorkshopCollection = (mod: IMod) =>
  mod.type === MOD_TYPE && mod.attributes?.editable === true;

const kept = new WeakMap<Mods, Array<Set<string>>>();

/**
 * The ids of the mods in each collection the user is building, one set per collection. Kept
 * for the same mods, which are replaced on any change: the Mods table asks for each row. A
 * game with no mods yet has none.
 */
export const workshopCollectionRules = (mods: Mods | undefined): Array<Set<string>> => {
  if (!mods) {
    return [];
  }
  const cached = kept.get(mods);
  if (cached) {
    return cached;
  }
  const rules = Object.values(mods)
    .filter(isWorkshopCollection)
    .map((collection) => new Set((collection.rules ?? []).map((rule) => rule.reference.id)));
  kept.set(mods, rules);
  return rules;
};
