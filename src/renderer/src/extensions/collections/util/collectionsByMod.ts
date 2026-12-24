import memoize from "memoize-one";

import { modRuleId } from "../../../util/collectionInstallSession";
import { setdefault } from "../../../util/util";
import type { IMod } from "../../mod_management/types/IMod";
import { findModByRef } from "../../mod_management/util/findModByRef";
import { isDependencyRule } from "../../mod_management/util/testModReference";
import { MOD_TYPE } from "../constants";
import {
  type CollectionModsResolver,
  makeCollectionModsResolver,
} from "./resolveCollectionMods/resolveCollectionMods";

/**
 * The installed collections each mod belongs to, by mod id, from the collections' rules. Pass a
 * resolver from makeCollectionModsResolver when this reruns as mods change, so each run only
 * retests the mods that changed.
 */
export function collectionsByMod(
  mods: { [modId: string]: IMod },
  resolve: CollectionModsResolver = makeCollectionModsResolver(),
): {
  [modId: string]: IMod[];
} {
  const collections = Object.values(mods).filter((mod) => mod.type === MOD_TYPE);

  const result: { [modId: string]: IMod[] } = {};

  collections.forEach((coll) => {
    const resolved = resolve(coll.rules, mods);
    (coll.rules ?? []).forEach((rule) => {
      const id = isDependencyRule(rule)
        ? resolved.byRule.get(modRuleId(rule))?.id
        : (rule.reference.id ?? findModByRef(rule.reference, mods)?.id);
      if (id !== undefined) {
        setdefault(result, id, []).push(coll);
      }
    });
  });

  return result;
}

// Cache by the immutable mods table. Attribute-only edits can change the matching variant.
const resolveCollectionMembers = makeCollectionModsResolver();
export const collectionsMapFunc = memoize((mods: Record<string, IMod>) =>
  collectionsByMod(mods, resolveCollectionMembers),
);
