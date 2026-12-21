import type { VortexGameId } from "@vortex/shared";

export function reconcileSpineGameOrder(
  saved: VortexGameId[] | undefined,
  shown: VortexGameId[],
  profiled: ReadonlySet<VortexGameId>,
): VortexGameId[] | undefined {
  if (saved === undefined && shown.length === 0) {
    return undefined;
  }
  const order = (saved ?? []).filter((id) => profiled.has(id));
  const added = shown.filter((id) => !order.includes(id));
  if (saved !== undefined && added.length === 0 && order.length === saved.length) {
    return saved;
  }
  return [...order, ...added];
}

export function sortBySavedOrder<T extends { id: string }>(
  games: T[],
  order: VortexGameId[] | undefined,
): T[] {
  const saved = order ?? [];
  const position = new Map<string, number>(saved.map((id, index) => [id, index]));
  return games
    .map((game, index) => ({ game, rank: position.get(game.id) ?? saved.length + index }))
    .toSorted((lhs, rhs) => lhs.rank - rhs.rank)
    .map(({ game }) => game);
}
