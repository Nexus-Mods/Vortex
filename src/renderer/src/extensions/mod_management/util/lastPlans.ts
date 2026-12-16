import type { PlannedDestination } from "@nexusmods/mod-pipeline";
import type { VortexGameId } from "@vortex/shared";

/** A game's last plan run: every destination as the planner left it. */
export interface LastPlan {
  plannedAt: Temporal.Instant;
  destinations: readonly PlannedDestination[];
}

/** The runs a game's plan is kept for. */
export const PlanRun = {
  Deployment: "deployment",
  GeneratedFiles: "generated-files",
} as const;
export type PlanRun = (typeof PlanRun)[keyof typeof PlanRun];

// by game, then run, in memory only: a plan lists every destination of a setup, too many to persist
const lastPlansByGame = new Map<VortexGameId, Partial<Record<PlanRun, LastPlan>>>();
const listeners = new Set<() => void>();

/** Notifies `listener` whenever a game's last plan is replaced; returns the unsubscribe. */
export function subscribeToLastPlans(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function lastPlanOf(gameId: VortexGameId, run: PlanRun): LastPlan | undefined {
  return lastPlansByGame.get(gameId)?.[run];
}

export function keepLastPlan(gameId: VortexGameId, run: PlanRun, lastPlan: LastPlan): void {
  lastPlansByGame.set(gameId, { ...lastPlansByGame.get(gameId), [run]: lastPlan });
  listeners.forEach((listener) => listener());
}
