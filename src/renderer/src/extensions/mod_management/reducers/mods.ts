import { isClobberedKeySegment } from "@vortex/shared/state";
import * as _ from "lodash";
import type { IRule } from "modmeta-db";

import { actionsToReducerSpec } from "../../../reducers/builder";
import { VerifierDropParent } from "../../../types/IExtensionContext";
import type { IModTable } from "../../../types/IState";
import { modRuleId } from "../../../util/collectionInstallSession";
import { log } from "../../../util/log";
import * as actions from "../actions/mods";
import type { IMod, IModRule } from "../types/IMod";
import { referenceEqual, referenceIndex } from "../util/testModReference";

// A modId is unusable as a staging-folder name if it was clobbered by a bad
// state write: the installationPath self-heal uses this to tell a recoverable
// key from rubbish. Shares the "clobbered key" predicate with the main-process
// heal (healInvalidKeys) so both agree on what's recoverable.
function isUnusableModId(modId: string): boolean {
  return isClobberedKeySegment(modId);
}

// A mod record's map key is its mod id, so a lost leaf that mirrors it can be
// rebuilt from the key. A record whose key is itself unusable is dropped.
function modIdFromRecordKey(modId: string | undefined): string {
  if (typeof modId === "string" && modId.length > 0 && !isUnusableModId(modId)) {
    return modId;
  }
  throw new VerifierDropParent();
}

function reduceRule(input: IRule): IRule {
  if (input === undefined) {
    return undefined;
  }
  return {
    type: input.type,
    reference: _.omit(
      _.pickBy(input.reference, (i) => i !== undefined),
      ["archiveId", "description", "instructions"],
    ),
  };
}

function ruleEqual(lhs: IRule, rhs: IRule) {
  return _.isEqual(reduceRule(lhs), reduceRule(rhs));
}

const definedFields = (reference: IModRule["reference"]) =>
  _.omitBy(reference, (value) => value === undefined);

/** The rules after each replacement in turn, as REMOVE_MOD_RULE then ADD_MOD_RULE leave them. */
function replaceRules(
  rules: IModRule[],
  replacements: Array<{ oldRule: IModRule; newRule: IModRule }>,
): IModRule[] {
  // removed rules leave empty slots, so slot numbers stay valid
  const slots: Array<IModRule | undefined> = [...rules];
  const index = referenceIndex();
  slots.forEach((rule, slot) => index.add(slot, rule?.reference));

  for (const { oldRule, newRule } of replacements) {
    for (const slot of index.withTag(oldRule.reference?.tag)) {
      if (slots[slot] !== undefined && ruleEqual(slots[slot], oldRule)) {
        slots[slot] = undefined;
      }
    }

    const newReference = definedFields(newRule.reference);
    const firstMatch = index
      .candidates(newRule.reference)
      .find(
        (slot) =>
          slots[slot] !== undefined &&
          referenceEqual(newReference, definedFields(slots[slot].reference)),
      );
    if (firstMatch !== undefined) {
      slots[firstMatch] = newRule;
      index.add(firstMatch, newRule.reference);
    } else {
      index.add(slots.push(newRule) - 1, newRule.reference);
    }
  }

  return slots.filter((rule): rule is IModRule => rule !== undefined);
}

type ModTable = IModTable;

/** The table with one mod replaced, copying each level on the way down. */
function withMod(state: ModTable, gameId: string, modId: string, mod: IMod): ModTable {
  return { ...state, [gameId]: { ...state[gameId], [modId]: mod } };
}

/**
 * reducer for changes to the known mods
 */
export const modsReducer = actionsToReducerSpec<ModTable, typeof actions>(
  {},
  actions,
  {
    addMod: (state, { gameId, mod }) => withMod(state, gameId, mod.id, mod),
    addMods: (state, { gameId, mods }) => {
      const modDict = mods.reduce((prev: { [key: string]: IMod }, value: IMod) => {
        prev[value.id] = value;
        return prev;
      }, {});
      return { ...state, [gameId]: { ...state[gameId], ...modDict } };
    },
    // a mod or game that isn't there leaves the state as it was
    removeMod: (state, { gameId, modId }) => {
      const game = state[gameId];
      if (game == null || !Object.hasOwn(game, modId)) {
        return state;
      }
      const { [modId]: _removed, ...rest } = game;
      return { ...state, [gameId]: rest };
    },
    setModArchiveId: (state, { gameId, modId, archiveId }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, { ...mod, archiveId });
    },
    setModInstallationPath: (state, { gameId, modId, installPath }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, { ...mod, installationPath: installPath });
    },
    setModState: (state, { gameId, modId, modState }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, { ...mod, state: modState });
    },
    setModAttribute: (state, { gameId, modId, attribute, value }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      if (value === undefined) {
        // removing an attribute the mod doesn't have leaves the state as it was
        if (mod.attributes == null || !Object.hasOwn(mod.attributes, attribute)) {
          return state;
        }
        const { [attribute]: _removed, ...attributes } = mod.attributes;
        return withMod(state, gameId, modId, { ...mod, attributes });
      }
      return withMod(state, gameId, modId, {
        ...mod,
        attributes: { ...mod.attributes, [attribute]: value },
      });
    },
    setModAttributes: (state, { gameId, modId, attributes }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, {
        ...mod,
        attributes: { ...mod.attributes, ...attributes },
      });
    },
    setModType: (state, { gameId, modId, type }) => {
      const mod = state[gameId]?.[modId];
      if (mod == null) {
        return state;
      }
      return withMod(state, gameId, modId, { ...mod, type });
    },
    clearModRules: (state, { gameId, modId }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, { ...mod, rules: [] });
    },
    addModRule: (state, { gameId, modId, rule }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        log("warn", "tried to add mod rule to mod that isn't installed", {
          gameId,
          modId,
        });
        return state;
      }
      const filteredRef = _.omitBy(rule.reference, _.isUndefined);

      // mutually exclusive types replace each other, so if we add a "before"
      // rule we first remove any existing "after" rule with the same reference
      const typeGroups = [
        ["after", "before"],
        ["requires", "recommends"],
      ];
      let group = typeGroups.find((grp) => grp.indexOf(rule.type) !== -1);
      if (group === undefined) {
        group = [rule.type];
      }

      const rules: IModRule[] = Array.isArray(mod.rules) ? mod.rules : [];
      const idx = rules.findIndex((iterRule: IRule) => {
        const typeMatch = group.indexOf(rule.type) !== -1;
        const filteredIter = _.omitBy(iterRule.reference, _.isUndefined);
        return typeMatch && referenceEqual(filteredRef, filteredIter);
      });

      return withMod(state, gameId, modId, {
        ...mod,
        rules: idx !== -1 ? rules.with(idx, rule) : [...rules, rule],
      });
    },
    ignoreCollectionRuleById: (state, { gameId, modId, ruleId }) => {
      const mod = state[gameId]?.[modId];
      if (!Array.isArray(mod?.rules)) {
        return state;
      }
      const rules = mod.rules;
      const index = rules.findIndex((rule) => modRuleId(rule) === ruleId);
      if (index === -1 || rules[index].ignored === true) {
        return state;
      }
      return withMod(state, gameId, modId, {
        ...mod,
        rules: rules.with(index, { ...rules[index], ignored: true }),
      });
    },
    removeModRule: (state, { gameId, modId, rule }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, {
        ...mod,
        rules: (mod.rules ?? []).filter((iterRule: IRule) => !ruleEqual(iterRule, rule)),
      });
    },
    modRulesReplaced: (state, { gameId, modId, replacements }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      return withMod(state, gameId, modId, {
        ...mod,
        rules: replaceRules(mod.rules ?? [], replacements),
      });
    },
    // when no rule references the mod, the state stays as it was
    cacheModReference: (state, { gameId, modId, reference, refModId }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      let changed = false;
      const rules = (mod.rules ?? []).map((rule) => {
        if (!referenceEqual(rule.reference, reference)) {
          return rule;
        }
        changed = true;
        return { ...rule, reference: { ...rule.reference, idHint: refModId } };
      });
      return changed ? withMod(state, gameId, modId, { ...mod, rules }) : state;
    },
    setINITweakEnabled: (state, { gameId, modId, tweak, enabled }) => {
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      const tweaks = Array.isArray(mod.enabledINITweaks) ? mod.enabledINITweaks : [];
      if (enabled) {
        return withMod(state, gameId, modId, { ...mod, enabledINITweaks: [...tweaks, tweak] });
      }
      // disabling a tweak that isn't enabled leaves the state as it was
      const idx = tweaks.indexOf(tweak);
      if (idx === -1) {
        return state;
      }
      return withMod(state, gameId, modId, {
        ...mod,
        enabledINITweaks: tweaks.toSpliced(idx, 1),
      });
    },
    setFileOverride: (state, { gameId, modId, files }) => {
      if (!Array.isArray(files)) {
        // this should never happen
        return state;
      }
      const mod = state[gameId]?.[modId];
      if (mod === undefined) {
        return state;
      }
      const hasInvalidEntry = files.find((file) => typeof file !== "string") !== undefined;
      if (hasInvalidEntry) {
        return state;
      }
      return withMod(state, gameId, modId, { ...mod, fileOverrides: files });
    },
  },
  {
    _: {
      type: "object",
      description: () => "Severe! Corrupted mod list",
      // only delete the individual corrupt game entry, never propagate upward
      // to avoid wiping the entire persistent.mods tree
      deleteBroken: true,
      elements: {
        _: {
          type: "object",
          description: () => "Corrupted mod info will be reset",
          deleteBroken: true,
          elements: {
            installationPath: {
              type: "string",
              description: () =>
                "Mod with invalid installationPath will be self-healed from its id.",
              noUndefined: true,
              noNull: true,
              noEmpty: true,
              required: true,
              // Self-heal instead of discarding the whole mod (GH#23363/#23355).
              // installationPath is the staging-folder name, which by convention
              // equals the modId - and the modId is this record's map key, still
              // present even when the installationPath leaf was lost to a partial
              // write. Recovering it preserves the mod's archiveId, attributes and
              // rules instead of orphaning the staging folder and splitting the
              // mod from its download. Only drop the record if the modId itself is
              // unusable - i.e. missing/empty, or corrupted by an external state
              // clobber into a name that can't name a real staging folder (a torn
              // write / bit-rot leaves U+FFFD replacement chars or control chars,
              // producing a phantom that would otherwise nag "Mods changed on
              // disk" every launch.
              repair: (_input, _def, context) => modIdFromRecordKey(context?.parentKey),
            },
            id: {
              type: "string",
              description: () => "Mod with invalid id will be self-healed from its record key.",
              noUndefined: true,
              noNull: true,
              noEmpty: true,
              required: true,
              // The id leaf can be lost to the same partial write as installationPath.
              // Code that brands mod.id throws on such a record, which fails every
              // deploy and conflict check until it is repaired.
              repair: (_input, _def, context) => modIdFromRecordKey(context?.parentKey),
            },
            attributes: {
              type: "object",
              description: () => "",
              elements: {
                newestChangelog: {
                  type: "object",
                  description: () => "Corrupted mod changelog will be reset",
                  deleteBroken: true,
                },
                version: {
                  type: "string",
                  description: () => "Corrupted mod version will be reset",
                  deleteBroken: true,
                },
                downloadGame: {
                  type: "string",
                  description: () => "Invalid download game id will be fixed",
                  repair: (input) => (Array.isArray(input) ? input[0] : undefined),
                },
              },
            },
          },
        },
      },
    },
  },
);
