import type { VortexGameId } from "@vortex/shared";

import type { IGameStored } from "@/types/IState";

/** A game the spine shows, with its id branded once. */
export interface ISpineGame {
  gameId: VortexGameId;
  game: IGameStored;
}

/** One place up (-1) or down (1). */
export type MoveOffset = -1 | 1;

/** Moves a game before another, or to the bottom when `beforeId` is undefined. */
export type MoveSpineGame = (gameId: VortexGameId, beforeId: VortexGameId | undefined) => void;

export function reconcileSpineGameOrder(
  saved: VortexGameId[] | undefined,
  shown: VortexGameId[],
  profiled: ReadonlySet<VortexGameId>,
): VortexGameId[] | undefined {
  if (saved === undefined && shown.length === 0) {
    return undefined;
  }
  const order = [...new Set(saved)].filter((id) => profiled.has(id));
  const added = shown.filter((id) => !order.includes(id));
  if (saved !== undefined && added.length === 0 && order.length === saved.length) {
    return saved;
  }
  return [...order, ...added];
}

export function sortBySavedOrder(
  games: ISpineGame[],
  order: VortexGameId[] | undefined,
): ISpineGame[] {
  const saved = order ?? [];
  const position = new Map<VortexGameId, number>(saved.map((id, index) => [id, index]));
  return games
    .map((entry, index) => ({ entry, rank: position.get(entry.gameId) ?? saved.length + index }))
    .toSorted((lhs, rhs) => lhs.rank - rhs.rank)
    .map(({ entry }) => entry);
}

/** Where a dragged game lands: before the first game whose middle is below the cursor. */
export function dropSlot(midpoints: number[], cursorY: number): number {
  return midpoints.filter((midpoint) => midpoint < cursorY).length;
}

/** Moves a game before another, or to the bottom when there is none. */
export function moveSpineGame(
  order: VortexGameId[],
  gameId: VortexGameId,
  beforeId: VortexGameId | undefined,
): VortexGameId[] {
  const rest = order.filter((id) => id !== gameId);
  const at = beforeId === undefined ? -1 : rest.indexOf(beforeId);
  const moved = at === -1 ? [...rest, gameId] : [...rest.slice(0, at), gameId, ...rest.slice(at)];
  return moved.every((id, index) => id === order[index]) ? order : moved;
}
