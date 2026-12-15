import { modRuleId } from "../../../../util/collectionInstallSession";
import type { IMod, IModRule } from "../../../mod_management/types/IMod";
import { findModByRef } from "../../../mod_management/util/findModByRef";
import {
  isDependencyRule,
  modMatchesInstallSpec,
  modReferenceTags,
  ruleInstallSpec,
} from "../../../mod_management/util/testModReference";

/** each dependency rule's installed mod, and the inputs it was resolved from */
export interface ResolvedMods {
  rules: IModRule[];
  // keyed by mod id
  mods: Record<string, IMod>;
  // keyed by rule id; a rule with no installed mod is absent
  byRule: Map<string, IMod>;
}

/**
 * Resolve each of a collection's dependency rules to its installed mod. This depends only on the
 * rules and the installed mods, so callers memoize it on those: download progress changes neither.
 *
 * Pass the prior result as `previous` to make the findModByRef fallback incremental. That fallback
 * scans every installed mod for each member the indexes miss - on a large collection, every member
 * not yet installed - and mods change several times a second while a collection installs. The
 * match is pure, so a mod that did not match a member before and is unchanged still does not:
 * a member left unresolved is retested only against the mods added or changed since.
 */
export function resolveCollectionMods(
  rules: IModRule[],
  // keyed by mod id
  mods: Record<string, IMod>,
  previous?: ResolvedMods,
): ResolvedMods {
  if (previous?.rules === rules && previous.mods === mods) {
    return previous;
  }

  // Index mods by tag and archive hash, keeping variants in lookup order.
  const modsByTag = new Map<string, IMod[]>();
  const modsByMd5 = new Map<string, IMod[]>();
  for (const mod of Object.values(mods)) {
    for (const tag of modReferenceTags(mod)) {
      indexMod(modsByTag, tag, mod);
    }
    const md5 = mod.attributes?.fileMD5;
    if (typeof md5 === "string") {
      indexMod(modsByMd5, md5, mod);
    }
  }

  // the prior result only carries over for the same rules; the mods added or changed since are
  // the only ones that can newly match a member it left unresolved (keyed by mod id)
  const prior = previous?.rules === rules ? previous : undefined;
  let changedMods: Record<string, IMod> | undefined;

  const byRule = new Map<string, IMod>();
  for (const rule of rules) {
    if (!isDependencyRule(rule)) {
      continue;
    }
    const id = modRuleId(rule);
    // Variants can share a tag or archive hash and have different install specs.
    const spec = ruleInstallSpec(rule);
    const { id: pinnedId, tag, fileMD5 } = rule.reference;
    const matches = (candidate: IMod) =>
      (pinnedId == null || candidate.id === pinnedId) && modMatchesInstallSpec(candidate, spec);
    let mod = tag !== undefined ? modsByTag.get(tag)?.find(matches) : undefined;
    if (mod === undefined && fileMD5 !== undefined) {
      mod = modsByMd5.get(fileMD5)?.find(matches);
    }
    // Neither index resolved the mod (e.g. a fuzzy/latest member whose tag drifted across
    // collections and has no fileMD5), so fall back to findModByRef.
    if (mod === undefined) {
      const priorMod = prior?.byRule.get(id);
      if (prior !== undefined && priorMod === undefined) {
        changedMods ??= modsChangedSince(prior.mods, mods);
        mod = findModByRef(rule.reference, changedMods, undefined, spec);
      } else if (priorMod !== undefined && mods[priorMod.id] === priorMod) {
        mod = priorMod;
      } else {
        // no prior result, or the mod it matched was changed or removed
        mod = findModByRef(rule.reference, mods, undefined, spec);
      }
    }
    if (mod !== undefined) {
      byRule.set(id, mod);
    }
  }
  return { rules, mods, byRule };
}

function indexMod(index: Map<string, IMod[]>, key: string, mod: IMod) {
  const candidates = index.get(key);
  if (candidates === undefined) {
    index.set(key, [mod]);
  } else {
    candidates.push(mod);
  }
}

/** the mods added or replaced since `before` */
function modsChangedSince(
  // keyed by mod id
  before: Record<string, IMod>,
  // keyed by mod id
  after: Record<string, IMod>,
): Record<string, IMod> {
  const changed: Record<string, IMod> = {};
  for (const modId of Object.keys(after)) {
    if (before[modId] !== after[modId]) {
      changed[modId] = after[modId];
    }
  }
  return changed;
}

/** resolveCollectionMods for any collection, remembering each one's last result */
export type CollectionModsResolver = (
  rules: IModRule[] | undefined,
  // keyed by mod id
  mods: Record<string, IMod>,
) => ResolvedMods;

const NO_RULES: IModRule[] = [];

/**
 * A resolver that threads each collection's last result back in, so a re-resolve only retests the
 * mods that changed. Keep one per source of mods: a prior result only saves work against the same
 * mod objects, and the Mods page's merged mod-with-state objects are not the persistent ones.
 */
export function makeCollectionModsResolver(): CollectionModsResolver {
  // keyed by the collection's rules array, which a collection keeps until its rules change
  const last = new WeakMap<IModRule[], ResolvedMods>();
  return (rules, mods) => {
    const key = rules ?? NO_RULES;
    const resolved = resolveCollectionMods(key, mods, last.get(key));
    last.set(key, resolved);
    return resolved;
  };
}
