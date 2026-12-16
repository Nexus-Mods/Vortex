import type { GameStoreId } from "@vortex/shared";

export interface IGameStoreEntry {
  appid: string;
  name: string;
  gamePath: string;
  gameStoreId: GameStoreId | undefined;
  priority?: number;
  lastUpdated?: Date;
  lastUser?: string;
}
