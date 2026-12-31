import * as path from "node:path";

import {
  GameStoreId,
  type NexusGameDomain,
  type NexusGameId,
  type VortexGameId,
} from "@vortex/shared";
import PromiseBB from "bluebird";

import type { IGame } from "@/types/IGame";
import type { IGameStoreEntry } from "@/types/IGameStoreEntry";
import type { IState, ITierZeroGame } from "@/types/IState";
import type { IQueryArgEntry } from "@/util/storeQuery";

import { nexusGameId } from "../../nexus_integration/util/convertGameId";
import { getGameStore } from "../util/getGame";
import { tierZeroGameId } from "./tierZeroGameId";

type TierZeroStore = typeof GameStoreId.Steam | typeof GameStoreId.Gog | typeof GameStoreId.Epic;

const TIER_ZERO_STORES: readonly GameStoreId[] = [
  GameStoreId.Steam,
  GameStoreId.Gog,
  GameStoreId.Epic,
];

const isTierZeroStore = (store: string): store is TierZeroStore =>
  TIER_ZERO_STORES.some((iter) => iter === store);

/** game ids of games managed without a game extension. Provenance is kept here
 * and not on IGame so nothing about the synthesized object gives it away. */
const tierZeroGameIds = new Set<NexusGameId>();

export function isTierZeroGame(gameId: NexusGameId): boolean {
  return tierZeroGameIds.has(gameId);
}

/** Whether the internally managed game is one managed without an extension. Managed
 * tier 0 games register under the id derived from their persisted entry's numeric id. */
export function isTierZeroManagedGame(state: IState, gameId: VortexGameId): boolean {
  const entry = tierZeroGameFor(state, gameId);
  return entry !== undefined && isTierZeroGame(entry.gameId);
}

/** The persisted entry of an internally managed game, joined through the id it was
 * registered under. Returns the stored object, so the reference is stable. */
export function tierZeroGameFor(state: IState, gameId: VortexGameId): ITierZeroGame | undefined {
  return Object.values(state.persistent.gameMode?.tier0 ?? {}).find(
    (entry) => tierZeroGameId(entry.gameId) === gameId,
  );
}

/** the game object was dropped from the registry again (un-manage) */
export function unregisterTierZeroGame(gameId: NexusGameId): void {
  tierZeroGameIds.delete(gameId);
}

function snapshotEntries(storeId: GameStoreId): IGameStoreEntry[] {
  try {
    return getGameStore(storeId)?.snapshot()?.entries ?? [];
  } catch {
    // manager not attached yet; nothing can be resolved against snapshots then
    return [];
  }
}

/**
 * The AppName-style ids the epic launcher uses internally for the game's
 * catalog listings. The endpoint reports "catalogNamespace:catalogItemId"
 * strings which don't match anything in the snapshot by themselves; a listing
 * that matches no entry falls back to the game's exact display name.
 */
export function epicAppNames(entry: ITierZeroGame): string[] {
  const epicEntries = snapshotEntries(GameStoreId.Epic);
  return entry.storeIDs.epic.reduce<string[]>((prev, listing) => {
    const [namespace, itemId] = listing.split(":");
    const matched =
      epicEntries.find(
        (iter) =>
          "catalogNamespace" in iter &&
          iter.catalogNamespace === namespace &&
          "catalogItemId" in iter &&
          iter.catalogItemId === itemId,
      ) ?? epicEntries.find((iter) => iter.name === entry.name);
    return matched !== undefined ? [...prev, matched.appid] : prev;
  }, []);
}

function buildQueryArgs(entry: ITierZeroGame): { [storeId: string]: IQueryArgEntry } {
  const res: { [storeId: string]: IQueryArgEntry } = {};
  if (entry.storeIDs.steam.length > 0) {
    res.steam = entry.storeIDs.steam.map((id) => ({ id }));
  }

  if (entry.storeIDs.gog.length > 0) {
    res.gog = entry.storeIDs.gog.map((id) => ({ id }));
  }

  if (entry.storeIDs.epic.length > 0) {
    const appNames = epicAppNames(entry);
    res.epic = [
      ...appNames.map((id) => ({ id })),
      // exact-name query as fallback for listings the catalog ids didn't resolve
      { name: entry.name },
    ];
  }

  return res;
}

/**
 * the id of the store entry to launch, from the store the game was discovered
 * through. With several listings (e.g. editions) the discovered install decides,
 * falling back to the first recorded listing.
 */
function launchId(
  entry: ITierZeroGame,
  store: TierZeroStore,
  gamePath: string,
): string | undefined {
  const ids = store === GameStoreId.Epic ? epicAppNames(entry) : entry.storeIDs[store];

  if (ids.length <= 1) {
    return ids[0];
  }

  const norm = (p: string) =>
    path
      .normalize(p ?? "")
      .replace(/[\\/]+$/, "")
      .toLowerCase();
  const matched = snapshotEntries(store).find(
    (iter) => iter.gamePath !== undefined && norm(iter.gamePath) === norm(gamePath),
  );

  return matched?.appid ?? ids[0];
}

/**
 * synthesize the game object for a Tier 0 entry; the id is derived from the
 * entry's numeric game id and the nexus domain is kept in `details.nexusPageId`.
 * Pure factory: deciding whether the entry should become a game at all (an
 * extension may own the domain) is the caller's job.
 */
export function makeTierZeroGame(entry: ITierZeroGame): IGame {
  tierZeroGameIds.add(entry.gameId);

  return {
    id: tierZeroGameId(entry.gameId),
    name: entry.name,
    details: { nexusPageId: entry.domain },
    // mods install to the game root
    queryModPath: () => ".",
    requiredFiles: [],
    // no exe is known: launching goes through the store (requiresLauncher) and
    // the version stays "unknown" unless the user picks an executable
    executable: () => "",
    getGameVersion: () => Promise.resolve("unknown"),
    // mandatory: game mode activation calls getInstalledVersion and the stock
    // resolver rejects for the empty placeholder exe
    getInstalledVersion: () => PromiseBB.resolve("unknown"),
    // evaluated on access, not at synthesis: the store snapshots reload after
    // this object exists, so a static value would go stale (epic especially,
    // whose ids only exist after the snapshot has been parsed)
    get queryArgs() {
      return buildQueryArgs(entry);
    },
    requiresLauncher: (gamePath, store) => {
      if (store !== undefined && isTierZeroStore(store)) {
        return PromiseBB.resolve({
          launcher: store,
          addInfo: launchId(entry, store, gamePath),
        });
      }

      return PromiseBB.resolve(undefined);
    },
  } satisfies IGame;
}

/**
 * synthesize the games for every persisted Tier 0 entry and register them via
 * `addGames`. Runs on every startup so the map stays the single source of
 * truth: an extension that has since appeared owns the domain and wins, and a
 * removed entry simply no longer synthesizes.
 */
export function synthesizePersistedTierZeroGames(
  tier0: Record<NexusGameId, ITierZeroGame>,
  knownGames: IGame[],
  addGames: (games: IGame[]) => void,
): void {
  // the domain query rather than a comparison with the id: extension games name their
  // domain in details or, without it, by their id, and Tier 0 games by details
  const ownsDomain = (domain: NexusGameDomain, games: IGame[]) =>
    games.some((game) => nexusGameId(game) === domain);

  const synthesized: IGame[] = [];
  for (const entry of Object.values(tier0)) {
    // two entries can share a domain; also compare against what this pass
    // has already synthesized, not just the extension games
    if (ownsDomain(entry.domain, knownGames) || ownsDomain(entry.domain, synthesized)) {
      continue;
    }
    synthesized.push(makeTierZeroGame(entry));
  }

  if (synthesized.length > 0) {
    addGames(synthesized);
  }
}
