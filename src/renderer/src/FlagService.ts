import type { FeatureFlag, KnownFlagName } from "@vortex/shared/flags";
import type { FlagMetricsBucket } from "@vortex/shared/ipc";
import { dequal } from "dequal";

export const METRICS_INTERVAL_MS = 1000 * 60 * 15; // 15 minutes

type EvalEntry = { yes: number; no: number; variants: Record<string, number> };
type EvalCounts = Record<string, EvalEntry>;
type FlagByName<N extends KnownFlagName> = Extract<FeatureFlag, { name: N }>;

export type SubscribeCallback = (flags: ReadonlyMap<KnownFlagName, FeatureFlag>) => void;

/**
 * Renderer-side singleton that owns the feature flag lifecycle:
 * - Subscribes to flag pushes from main via window.api.featureFlags.onSynchronize
 * - Tracks evaluation metrics for every getFlag call
 * - Periodically flushes metrics to main via window.api.featureFlags.reportMetrics
 *
 * Initialize once near app startup with FlagService.init(), destroy on quit
 * with FlagService.instance.destroy(). destroy() resets the instance so
 * re-initialization is possible (useful in tests).
 */
export class FlagService {
  /** the flags main pushed last */
  #pushed: ReadonlyMap<KnownFlagName, FeatureFlag> = new Map();
  /** whether each overridden flag is on, whatever main pushes */
  readonly #overrides: Map<KnownFlagName, boolean>;
  /** the pushed flags with the overrides applied: the flags served */
  #flags: ReadonlyMap<KnownFlagName, FeatureFlag> = new Map();
  #evalCounts: EvalCounts = {};
  #bucketStart: number;
  #subscribers: Set<SubscribeCallback> = new Set();
  #flagSubscribers: Map<
    KnownFlagName,
    Set<(prev: FeatureFlag | undefined, next: FeatureFlag | undefined) => void>
  > = new Map();
  #unsubscribeIpc: () => void;
  #intervalId: ReturnType<typeof setInterval>;

  static #instance: FlagService | undefined = undefined;

  private constructor(overrides: Iterable<[KnownFlagName, boolean]>) {
    this.#bucketStart = Date.now();
    this.#overrides = new Map(overrides);
    this.#flags = this.#withOverrides();

    this.#unsubscribeIpc = window.api.featureFlags.onSynchronize((updated) => {
      const prev = this.#flags;
      this.#pushed = new Map(updated.map((f) => [f.name, f]));
      this.#flags = this.#withOverrides();
      this.#notify(prev);
    });

    this.#intervalId = setInterval(() => this.#flush(), METRICS_INTERVAL_MS);
  }

  /** The pushed flags with the overrides applied. */
  #withOverrides(): ReadonlyMap<KnownFlagName, FeatureFlag> {
    const served = new Map(this.#pushed);
    for (const [name, on] of this.#overrides) {
      if (!on) {
        served.delete(name);
      } else if (!served.has(name)) {
        served.set(name, { name });
      }
    }
    return served;
  }

  /** Tells the subscribers the flags served, and each flag's subscribers when it changed. */
  #notify(prev: ReadonlyMap<KnownFlagName, FeatureFlag>): void {
    for (const cb of this.#subscribers) {
      cb(this.#flags);
    }

    for (const [name, subs] of this.#flagSubscribers) {
      const prevFlag = prev.get(name);
      const nextFlag = this.#flags.get(name);
      // by value: IPC structured-clones the payload, so object identity
      // never survives a push
      if (dequal(prevFlag, nextFlag)) continue;
      for (const cb of subs) {
        cb(prevFlag, nextFlag);
      }
    }
  }

  /** Whether each overridden flag is on, whatever main pushes. */
  get overrides(): ReadonlyMap<KnownFlagName, boolean> {
    return this.#overrides;
  }

  /**
   * Turns a flag on or off whatever main pushes, until cleared with undefined; for dev tools. A
   * flag turned on keeps the variant main pushed for it. Returns whether the overrides changed.
   */
  overrideFlag(name: KnownFlagName, on: boolean | undefined): boolean {
    if (this.#overrides.get(name) === on) {
      return false;
    }
    if (on === undefined) {
      this.#overrides.delete(name);
    } else {
      this.#overrides.set(name, on);
    }
    const next = this.#withOverrides();
    if (!dequal(this.#flags, next)) {
      const prev = this.#flags;
      this.#flags = next;
      this.#notify(prev);
    }
    return true;
  }

  /**
   * Initialize the singleton, with flag overrides to start with. Throws if already initialized
   * without a prior destroy().
   */
  static init(overrides: Iterable<[KnownFlagName, boolean]> = []): FlagService {
    if (this.#instance !== undefined) {
      throw new Error("FlagService is already initialized!");
    }

    this.#instance = new FlagService(overrides);
    return this.#instance;
  }

  /** Returns the initialized instance or undefined if not initialized. */
  static get instance(): FlagService | undefined {
    return this.#instance;
  }

  /** Destroys the instance if one exists. No-op if not yet initialized. Safe to call from beforeunload. */
  static destroyIfInitialized(): void {
    this.#instance?.destroy();
  }

  /**
   * Unsubscribes from IPC, clears the flush interval, and flushes any
   * remaining metrics. Resets the singleton so init() can be called again.
   */
  destroy(): void {
    this.#unsubscribeIpc();
    clearInterval(this.#intervalId);
    this.#flush();
    FlagService.#instance = undefined;
  }

  /**
   * Returns the current flag map. Primarily for React context providers that
   * need to expose the full map to consumers.
   */
  get flags(): ReadonlyMap<KnownFlagName, FeatureFlag> {
    return this.#flags;
  }

  /**
   * Returns the flag for the given name if it is enabled, or undefined if it
   * is absent. Records a yes/no evaluation count (and variant count) for
   * metrics reporting regardless of where the call originates.
   */
  getFlag<N extends KnownFlagName>(name: N): FlagByName<N> | undefined {
    const flag = this.#flags.get(name) as FlagByName<N> | undefined;
    const entry = (this.#evalCounts[name] ??= { yes: 0, no: 0, variants: {} });
    if (flag !== undefined) {
      entry.yes++;
      if (flag.variant) {
        entry.variants[flag.variant.name] = (entry.variants[flag.variant.name] ?? 0) + 1;
      }
    } else {
      entry.no++;
    }
    return flag;
  }

  /**
   * Subscribes to flag map changes. The callback is invoked immediately with
   * the current flags, then again synchronously inside the onSynchronize handler
   * each time main pushes updated flags. Returns an unsubscribe function.
   *
   * Does not count towards metrics.
   */
  subscribe(callback: SubscribeCallback): () => void {
    this.#subscribers.add(callback);
    callback(this.#flags);
    return () => {
      this.#subscribers.delete(callback);
    };
  }

  /**
   * Subscribes to value changes for a single named flag. The callback is invoked
   * immediately with prev=undefined and next=current flag (or undefined if absent),
   * then again only when the value actually changes between synchronizations.
   * Returns an unsubscribe function.
   *
   * Does not count towards metrics.
   */
  subscribeToFlag<N extends KnownFlagName>(
    name: N,
    callback: (prev: FlagByName<N> | undefined, next: FlagByName<N> | undefined) => void,
  ): () => void {
    let subs = this.#flagSubscribers.get(name);
    if (subs === undefined) {
      subs = new Set();
      this.#flagSubscribers.set(name, subs);
    }

    subs.add(callback);
    const currentFlag = this.#flags.get(name) as FlagByName<N> | undefined;
    callback(undefined, currentFlag);
    return () => {
      subs.delete(callback);
      if (subs.size === 0) {
        this.#flagSubscribers.delete(name);
      }
    };
  }

  #flush(): void {
    const counts = this.#evalCounts;
    const start = this.#bucketStart;
    const stop = Date.now();

    this.#evalCounts = {};
    this.#bucketStart = stop;

    if (Object.keys(counts).length === 0) return;

    const toggles: FlagMetricsBucket["toggles"] = {};
    for (const [name, entry] of Object.entries(counts)) {
      toggles[name] = {
        yes: entry.yes,
        no: entry.no,
        ...(Object.keys(entry.variants).length > 0 && { variants: entry.variants }),
      };
    }
    window.api.featureFlags.reportMetrics({ start, stop, toggles });
  }
}
