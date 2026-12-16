import { VortexGameId } from "@vortex/shared";
import * as _ from "lodash";
import type * as Redux from "redux";

import * as actions from "../../actions";
import { log } from "../../logging";
import type { IExtensionApi } from "../../types/IExtensionContext";
import { batchDispatch, toPromise } from "../../util/util";
import type { IMod, IModReference, IModRule } from "../mod_management/types/IMod";
import { findModByRef } from "../mod_management/util/findModByRef";
import testModReference from "../mod_management/util/testModReference";
import type { ICollection, ICollectionModRule } from "./types/ICollection";
import type { IExtensionFeature } from "./util/extension";
import { findExtensions } from "./util/extension";
import { parseGameSpecifics } from "./util/gameSupport";

/** The installed mod a rule's reference names, never the rule's own source mod. */
function findRuleTarget(
  reference: IModReference,
  sourceMod: IMod,
  mods: { [modId: string]: IMod },
): IMod | undefined {
  return findModByRef(reference, _.omit(mods, sourceMod.id));
}

/** The actions that put one collection rule on its (installed) source mod. */
function collectionRuleActions(
  gameId: VortexGameId,
  collectionRule: ICollectionModRule,
  sourceMod: IMod,
  mods: { [modId: string]: IMod },
): Redux.Action[] {
  const result: Redux.Action[] = [];
  // copied so a rule list shared with a cache is never rewritten
  const rule = { ...collectionRule };
  const destMod = findRuleTarget(rule.reference, sourceMod, mods);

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
) {
  const vortexGameId = VortexGameId(gameId);
  const batch = (collection.modRules ?? []).flatMap((rule) => {
    const sourceMod = findModByRef(rule.source, mods);
    return sourceMod !== undefined
      ? collectionRuleActions(vortexGameId, rule, sourceMod, mods)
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
): boolean {
  if (!isOrderRule(collectionRule)) {
    return false;
  }
  const destMod = findRuleTarget(collectionRule.reference, sourceMod, mods);
  if (destMod === undefined) {
    // rules saved before references were pinned to a mod page carry no repo
    const { idHint: _hint, repo: _repo, ...wanted } = collectionRule.reference;
    return (sourceMod.rules ?? []).some((iter) => {
      if (!isOrderRule(iter)) {
        return false;
      }
      const { idHint: _iterHint, repo: _iterRepo, ...have } = iter.reference;
      return _.isEqual(_.omitBy(have, _.isUndefined), _.omitBy(wanted, _.isUndefined));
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
): void {
  const mods = api.getState().persistent.mods[gameId] ?? {};
  const sourceMod = mods[modId];
  if (sourceMod === undefined) {
    return;
  }
  const batch = (modRules ?? [])
    .filter(
      (rule) => testModReference(sourceMod, rule.source) && !hasOrderRuleFor(sourceMod, rule, mods),
    )
    .flatMap((rule) => collectionRuleActions(gameId, rule, sourceMod, mods));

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
  applyCollectionRules(api, gameId, collection, mods);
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
