import { VortexGameId } from "@vortex/shared";
import * as _ from "lodash";
import type * as Redux from "redux";

import * as actions from "../../actions";
import { log } from "../../logging";
import type { IExtensionApi } from "../../types/IExtensionContext";
import { batchDispatch, toPromise } from "../../util/util";
import type { IMod, IModReference, IModRule } from "../mod_management/types/IMod";
import { findModByRef } from "../mod_management/util/findModByRef";
import { isFuzzyVersion } from "../mod_management/util/isFuzzyVersion";
import testModReference, { isDependencyRule } from "../mod_management/util/testModReference";
import type { ICollection, ICollectionModRule } from "./types/ICollection";
import type { IExtensionFeature } from "./util/extension";
import { findExtensions } from "./util/extension";
import { parseGameSpecifics } from "./util/gameSupport";

/**
 * The references a collection mod requires its members by. Unlike the ends of its mod rules,
 * which carry only a file hash, a version range and a logical file name, these also name each
 * member's mod page and tag.
 */
export function collectionMemberReferences(collectionMod: IMod | undefined): IModReference[] {
  return (collectionMod?.rules ?? []).filter(isDependencyRule).map((rule) => rule.reference);
}

/**
 * A mod rule end pinned to the collection member with the same file hash, by adding that member's
 * mod page and tag. A fuzzy end is otherwise matched by logical file name alone when its exact
 * file isn't installed, and a different Nexus mod can use the same name.
 */
function memberReference(ref: IModReference, members: IModReference[]): IModReference {
  if (ref.fileMD5 === undefined || !isFuzzyVersion(ref.versionMatch)) {
    return ref;
  }
  const matching = members.filter((member) => member.fileMD5 === ref.fileMD5);
  if (matching.length !== 1) {
    return ref;
  }
  const { repo, tag } = matching[0];
  const pinned = { ...ref };
  if (repo !== undefined) {
    pinned.repo = repo;
  }
  if (tag !== undefined) {
    pinned.tag = tag;
  }
  return pinned;
}

/** The actions that put one collection rule on its (installed) source mod. */
function collectionRuleActions(
  gameId: VortexGameId,
  collectionRule: ICollectionModRule,
  sourceMod: IMod,
  mods: { [modId: string]: IMod },
  members: IModReference[],
): Redux.Action[] {
  const result: Redux.Action[] = [];
  // copied so a rule list shared with a cache is never rewritten. A target that isn't installed
  // keeps the member reference, so it can't later resolve to a mod that only shares its name
  const rule = { ...collectionRule, reference: memberReference(collectionRule.reference, members) };
  const destMod = findModByRef(rule.reference, mods);
  if (destMod?.id === sourceMod.id) {
    // both ends matched the same mod (some ends can't be pinned to a member); ordering a mod
    // relative to itself is never meant, and makes every sort fail as a cycle
    log("warn", "collection rule resolves to one mod at both ends, skipped", {
      gameId,
      modId: sourceMod.id,
    });
    return [];
  }

  let exists: boolean = false;
  if (destMod !== undefined) {
    // replace existing rules between these two mods
    const exSourceRules = (sourceMod.rules ?? []).filter(
      (iter: IModRule) =>
        ["before", "after"].includes(iter.type) && testModReference(destMod, iter.reference),
    );
    exSourceRules.forEach((exSourceRule: IModRule) => {
      const copy = JSON.parse(JSON.stringify(exSourceRule));
      delete copy.reference.idHint;
      if (!exists && _.isEqual(copy, rule)) {
        exists = true;
      } else {
        result.push(actions.removeModRule(gameId, sourceMod.id, exSourceRule));
      }
    });
    const exDestRules = (destMod.rules ?? []).filter(
      (iter: IModRule) =>
        ["before", "after"].includes(iter.type) && testModReference(sourceMod, iter.reference),
    );
    exDestRules.forEach((exDestRule: IModRule) => {
      result.push(actions.removeModRule(gameId, destMod.id, exDestRule));
    });
    rule.reference = {
      id: destMod.id,
      idHint: destMod.id,
      archiveId: destMod.archiveId,
    };
  }

  if (!exists) {
    log("info", "add collection rule", {
      gameId,
      sourceMod: sourceMod.id,
      rule: JSON.stringify(rule),
    });
    result.push(actions.addModRule(gameId, sourceMod.id, rule));
  }
  return result;
}

function applyCollectionRules(
  api: IExtensionApi,
  gameId: string,
  collection: ICollection,
  mods: { [modId: string]: IMod },
  members: IModReference[],
) {
  const vortexGameId = VortexGameId(gameId);
  const batch = (collection.modRules ?? []).flatMap((rule) => {
    const sourceMod = findModByRef(memberReference(rule.source, members), mods);
    return sourceMod !== undefined
      ? collectionRuleActions(vortexGameId, rule, sourceMod, mods, members)
      : [];
  });

  batchDispatch(api.store, batch);
}

const isOrderRule = (rule: IModRule) => rule.type === "before" || rule.type === "after";

/**
 * Whether the mod already has a load-order rule for this collection rule's target: one between
 * the two mods in either direction, or, while the target isn't installed, one with the same
 * reference.
 */
function hasOrderRuleFor(
  sourceMod: IMod,
  collectionRule: ICollectionModRule,
  mods: { [modId: string]: IMod },
  members: IModReference[],
): boolean {
  if (!isOrderRule(collectionRule)) {
    return false;
  }
  const reference = memberReference(collectionRule.reference, members);
  const destMod = findModByRef(reference, mods);
  if (destMod === undefined) {
    // stored pinned, or bare by versions before pinning
    const wanted = [reference, collectionRule.reference].map(({ idHint: _hint, ...ref }) =>
      _.omitBy(ref, _.isUndefined),
    );
    return (sourceMod.rules ?? []).some((iter) => {
      if (!isOrderRule(iter)) {
        return false;
      }
      const { idHint: _iterHint, ...have } = iter.reference;
      return wanted.some((ref) => _.isEqual(_.omitBy(have, _.isUndefined), ref));
    });
  }
  return (
    (sourceMod.rules ?? []).some(
      (iter) => isOrderRule(iter) && testModReference(destMod, iter.reference),
    ) ||
    (destMod.rules ?? []).some(
      (iter) => isOrderRule(iter) && testModReference(sourceMod, iter.reference),
    )
  );
}

/**
 * Adds the collection rules whose source is one mod, for mod pairs that have no load-order rule
 * yet. The finishing step only applies rules for mods installed at that moment, so a member that
 * installs later (after a pause, a stall timeout, or from outside the collection) gets its rules
 * through this. Unlike the finishing step it never replaces a rule: a pair that already has one
 * may carry the user's own override, and a single mod install must not undo it.
 */
export function applyCollectionRulesForMod(
  api: IExtensionApi,
  gameId: VortexGameId,
  modRules: ICollectionModRule[],
  modId: string,
  members: IModReference[],
): void {
  const mods = api.getState().persistent.mods[gameId] ?? {};
  const sourceMod = mods[modId];
  if (sourceMod === undefined) {
    return;
  }
  const batch = (modRules ?? [])
    .filter(
      (rule) =>
        // resolved like the finishing step resolves it, so the exact file is found by its hash
        findModByRef(memberReference(rule.source, members), { [sourceMod.id]: sourceMod }) !==
          undefined && !hasOrderRuleFor(sourceMod, rule, mods, members),
    )
    .flatMap((rule) => collectionRuleActions(gameId, rule, sourceMod, mods, members));

  batchDispatch(api.store, batch);
}

/**
 * postprocess a collection. This is called after dependencies for the pack have been installed.
 * It may get called multiple times so it has to take care to not break if any data already
 * exists
 */
export async function postprocessCollection(
  api: IExtensionApi,
  gameId: string,
  collectionMod: IMod,
  collection: ICollection,
  mods: { [modId: string]: IMod },
) {
  log("info", "postprocess collection");
  applyCollectionRules(api, gameId, collection, mods, collectionMemberReferences(collectionMod));
  try {
    // TODO: replace this with a call to the awaitModsDeployment API extension method
    await toPromise((cb) =>
      api.events.emit("deploy-mods", cb, undefined, undefined, {
        isCollectionPostprocessCall: true,
      }),
    );
  } catch (err) {
    log("warn", "Failed to deploy during collection post processing");
  }

  const exts: IExtensionFeature[] = findExtensions(api.getState(), gameId);

  for (const ext of exts) {
    await ext.parse(gameId, collection, collectionMod);
  }

  await parseGameSpecifics(api, gameId, collection, collectionMod);
  api.events.emit("collection-postprocess-complete", gameId, collectionMod.id);
}
