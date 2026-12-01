import type { VortexGameId } from "@vortex/shared";
import * as _ from "lodash";
import type * as Redux from "redux";

import * as actions from "../../actions";
import { log } from "../../logging";
import type { IExtensionApi } from "../../types/IExtensionContext";
import { batchDispatch, toPromise } from "../../util/util";
import type { IMod, IModRule } from "../mod_management/types/IMod";
import { findModByRef } from "../mod_management/util/findModByRef";
import testModReference from "../mod_management/util/testModReference";
import type { ICollection, ICollectionModRule } from "./types/ICollection";
import type { IExtensionFeature } from "./util/extension";
import { findExtensions } from "./util/extension";
import { parseGameSpecifics } from "./util/gameSupport";

/** The actions that put one collection rule on its (installed) source mod. */
function collectionRuleActions(
  gameId: string,
  collectionRule: ICollectionModRule,
  sourceMod: IMod,
  mods: { [modId: string]: IMod },
): Redux.Action[] {
  const result: Redux.Action[] = [];
  // copied so a rule list shared with a cache is never rewritten
  const rule = { ...collectionRule };
  const destMod = findModByRef(rule.reference, mods);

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
  const batch = (collection.modRules ?? []).flatMap((rule) => {
    const sourceMod = findModByRef(rule.source, mods);
    return sourceMod !== undefined ? collectionRuleActions(gameId, rule, sourceMod, mods) : [];
  });

  batchDispatch(api.store, batch);
}

/**
 * Applies the collection rules whose source is one mod. The finishing step only applies rules
 * for mods installed at that moment, so a member that installs later (after a pause, a stall
 * timeout, or from outside the collection) gets its rules through this.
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
    .filter((rule) => testModReference(sourceMod, rule.source))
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
