import * as path from "path";

import type { VortexModId } from "@vortex/shared";
import { CycleError } from "@vortex/shared/errors";
import { alg, Graph } from "graphlib";
import * as _ from "lodash";
import type { ILookupResult, IRule } from "modmeta-db";

import { log } from "../../../logging";
import type { IExtensionApi } from "../../../types/IExtensionContext";
import { downloadPathForGame } from "../../download_management/selectors";
import type { IProfile, IProfileMod } from "../../profile_management/types/IProfile";
import { setModAttribute } from "../actions/mods";
import type { IMod } from "../types/IMod";
import { cycleLog, type IOrderRule, RuleOrigin, savedRuleOrigin } from "./CycleLog";
import { DEPLOYMENT_BLOCKED_NOTIFICATION_ID } from "./cycleNotifications";
import { findModByRef } from "./findModByRef";

let sortModsCache: {
  id: { gameId: string; mods: IMod[] };
  sorted: Promise<IMod[]>;
} = {
  id: { gameId: undefined, mods: [] },
  sorted: Promise.resolve([]),
};

function sortMods(gameId: string, mods: IMod[], api: IExtensionApi): Promise<IMod[]> {
  if (mods.length === 0) {
    // don't flush the cache if the input is empty
    return Promise.resolve([]);
  }

  if (sortModsCache.id.gameId === gameId && _.isEqual(sortModsCache.id.mods, mods)) {
    return sortModsCache.sorted;
  }

  const startTime = Date.now();
  log("info", "sorting mods", { modCount: mods.length });

  // if the graphlib library throws a custom exception it may not contain a stack trace, so prepare
  // one we can use
  const stackErr = new Error();

  const dependencies = new Graph();
  // counting only effective rules, for mods that are actually installed
  let numRules: number = 0;
  // the load-order rules behind the graph's edges
  const orderRules: IOrderRule[] = [];

  // keyed by mod id so each rule resolves its target through the shared findModByRef (with its
  // idHint/md5Hint fast-paths) instead of an O(mods) scan per rule. Reused for the final lookup.
  const modsById: { [modId: string]: IMod } = {};
  for (const mod of mods) {
    modsById[mod.id] = mod;
  }

  const modMapper = (mod: IMod) => {
    let downloadGame = mod.attributes?.downloadGame ?? gameId;
    if (Array.isArray(downloadGame)) {
      downloadGame = downloadGame[0];
    }

    const state = api.getState();
    const downloadPath = downloadPathForGame(state, downloadGame);
    const fileName = mod.attributes?.fileName;
    const filePath = fileName !== undefined ? path.join(downloadPath, fileName) : undefined;
    const effectiveGameId = mod.attributes?.downloadGame || gameId;

    return api
      .lookupModMeta({
        fileMD5: mod.attributes?.fileMD5,
        fileSize: mod.attributes?.fileSize,
        filePath,
        gameId: effectiveGameId,
      })
      .catch(() => [])
      .then((metaInfo: ILookupResult[]) => {
        if (metaInfo.length > 0 && mod.attributes.fileMD5 === undefined) {
          api.store.dispatch(setModAttribute(gameId, mod.id, "fileMD5", metaInfo[0].value.fileMD5));
        }
        const metaRules: IRule[] = metaInfo[0]?.value?.rules ?? [];
        const rules = [
          ...metaRules.map((rule) => ({ rule, origin: RuleOrigin.Metadata })),
          ...(mod.rules ?? []).map((rule) => ({ rule, origin: savedRuleOrigin(rule) })),
        ];
        rules.forEach(({ rule, origin }) => {
          const ref = findModByRef(rule.reference, modsById, { gameId, modId: mod.id });
          if (ref !== undefined) {
            ++numRules;
            if (rule.type === "before" || rule.type === "after") {
              const [first, second] = rule.type === "before" ? [mod.id, ref.id] : [ref.id, mod.id];
              dependencies.setEdge(first, second);
              orderRules.push({ mod: mod.id, rule, target: ref.id, origin });
            }
          }
        });
        return Promise.resolve();
      });
  };

  mods.forEach((mod) => {
    dependencies.setNode(mod.id);
  });

  const sorted = Promise.all(mods.map(modMapper))
    .catch((err: Error) => {
      log("error", "failed to sort mods", {
        msg: err.message,
        stack: err.stack,
      });
    })
    .then(() => {
      try {
        const res = alg.topsort(dependencies);
        api.dismissNotification("mod-cycle-warning");
        api.dismissNotification(DEPLOYMENT_BLOCKED_NOTIFICATION_ID);
        const elapsed = Math.floor((Date.now() - startTime) / 100) / 10;
        log("info", "done sorting mods", { elapsed, numRules });
        cycleLog.sorted(gameId, new Set(res));
        return Promise.resolve(res.map((id) => modsById[id]));
      } catch (err) {
        // exception type not included in typings
        if (err instanceof (alg.topsort as any).CycleException) {
          const cycles = alg.findCycles(dependencies);
          cycleLog.cyclesFound(gameId, cycles, orderRules);
          const res = new CycleError(cycles);
          res.stack = stackErr.stack;
          return Promise.reject(res);
        } else {
          return Promise.reject(err);
        }
      }
    });

  sortModsCache = { id: { gameId, mods }, sorted };

  return sorted;
}

export function doSortMods(
  api: IExtensionApi,
  profile: IProfile,
  mods: { [modId: string]: IMod },
  includeModId?: VortexModId,
) {
  // sort (all) mods based on their dependencies so the right files get activated
  const modState: { [id: string]: IProfileMod } = profile !== undefined ? profile.modState : {};
  const unsorted = Object.keys(mods)
    .map((key: string) => mods[key])
    .filter((mod: IMod) => mod.id === includeModId || modState?.[mod.id]?.enabled === true);

  return sortMods(profile.gameId, unsorted, api);
}

export default sortMods;
