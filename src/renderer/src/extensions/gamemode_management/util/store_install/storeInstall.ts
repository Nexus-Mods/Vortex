import type { StoreGameVersionPayload } from "@vortex/nexus-api-v3";
import { GameStoreId } from "@vortex/shared";

import type { IGameStoreEntry } from "@/types/IGameStoreEntry";
import { normPath } from "@/util/normPath";

import type { IDiscoveryResult } from "../../types/IDiscoveryResult";
import { getGame, getGameStoresSafe } from "../getGame";
import { scanGogInstall } from "./gogInstall";
import { scanSteamInstall } from "./steamInstall";

export type SteamInstallBlock = Extract<StoreGameVersionPayload, { store: "steam" }>["steam"];
export type GogInstallBlock = Extract<StoreGameVersionPayload, { store: "gog" }>["gog"];
export type InstallBlock = SteamInstallBlock | GogInstallBlock;
/** The stores whose install files Vortex reads for the store_game_version event. */
export type StoreId = typeof GameStoreId.Steam | typeof GameStoreId.Gog;

export const isInstallStore = (store: GameStoreId | undefined): store is StoreId =>
  store === GameStoreId.Steam || store === GameStoreId.Gog;

/** Everything a game's store install contributes except the two game versions,
    the only expensive fields: failures carry their reason and `install` is null. */
export interface InstallRecord {
  storeId: StoreId;
  install: InstallBlock | null;
  failureReason: string | null;
}

const inFolder = (entry: IGameStoreEntry, folder: string): boolean =>
  entry.gamePath !== undefined && normPath(entry.gamePath) === normPath(folder);

/** Collect the store install identity for one game, from the store's own files (the
    Steam appmanifest, the GOG .info), read again only when they changed. */
export async function scanInstall(
  internalGameId: string,
  discovery: IDiscoveryResult,
  storeId: StoreId,
): Promise<InstallRecord> {
  const entries =
    getGameStoresSafe()
      .find((store) => store.id === storeId)
      ?.snapshot().entries ?? [];
  const atPath = entries.filter((iter) => inFolder(iter, discovery.path));
  if (storeId === GameStoreId.Gog) {
    return scanGogInstall(discovery.path, atPath);
  }
  return scanSteamInstall(getGame(internalGameId), atPath, entries);
}
