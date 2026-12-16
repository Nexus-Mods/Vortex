import * as _ from "lodash";
import type { IRule } from "modmeta-db";

import { log } from "../../../logging";
import type { IModRule } from "../types/IMod";

/** Where a load-order rule came from, as far as the saved rule shows. */
export const RuleOrigin = {
  Metadata: "metadata",
  Collection: "collection",
  UserOrExtension: "user or extension",
} as const;
export type RuleOrigin = (typeof RuleOrigin)[keyof typeof RuleOrigin];

/** A load-order rule with the mod it is saved on and the mod it resolved to. */
export interface IOrderRule {
  mod: string;
  rule: IRule;
  target: string;
  origin: RuleOrigin;
}

interface ICycle {
  // the mods in the cycle, sorted
  mods: string[];
  rules: IOrderRule[];
}

// a collection rule carries its source or extra.fromCollection
export const savedRuleOrigin = (rule: IModRule): RuleOrigin =>
  "source" in rule || rule.extra?.fromCollection !== undefined
    ? RuleOrigin.Collection
    : RuleOrigin.UserOrExtension;

// a cycle's identity, without the hints matching adds to references
const cycleIdentity = ({ mods, rules }: ICycle) => ({
  mods,
  rules: rules.map(({ mod, rule, target, origin }) => ({ mod, type: rule.type, target, origin })),
});

/** Logs mod rule cycles when they appear, change or are resolved. */
export class CycleLog {
  // the identities of the cycles last logged, keyed by game id
  private readonly mLogged = new Map<string, Array<ReturnType<typeof cycleIdentity>>>();

  /** Logs the cycles a sort found, with their rules, when they changed. */
  public cyclesFound(gameId: string, cycles: string[][], orderRules: IOrderRule[]): void {
    const found = cycles
      .map((cycle) => {
        const members = new Set(cycle);
        return {
          mods: [...cycle].sort(),
          rules: orderRules.filter((rule) => members.has(rule.mod) && members.has(rule.target)),
        };
      })
      .sort((lhs, rhs) => lhs.mods[0].localeCompare(rhs.mods[0]));
    const identities = found.map(cycleIdentity);
    if (!_.isEqual(this.mLogged.get(gameId), identities)) {
      this.mLogged.set(gameId, identities);
      log("warn", "mod rules contain cycles", { gameId, cycles: found });
    }
  }

  /** Logs the game's cycles as resolved once a sort including all their mods succeeds. */
  public sorted(gameId: string, sortedModIds: ReadonlySet<string>): void {
    const cycles = this.mLogged.get(gameId);
    if (cycles?.every((cycle) => cycle.mods.every((modId) => sortedModIds.has(modId))) === true) {
      this.mLogged.delete(gameId);
      log("info", "mod rule cycles resolved", { gameId });
    }
  }
}

export const cycleLog = new CycleLog();
