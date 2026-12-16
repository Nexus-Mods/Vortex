import type { IHistoryEvent } from "./types";

export function appendEvent(events: IHistoryEvent[], event: IHistoryEvent, limit: number) {
  const all = [...events, event];
  return all.slice(-Math.max(1, limit));
}

type Stacks = Record<string, IHistoryEvent[]>;

function expire(event: IHistoryEvent): IHistoryEvent {
  if (event.type === "deployment-checkpoint") {
    const { before, after, ...summary } = event.data;
    return { ...event, expired: true, data: summary };
  }
  return { ...event, expired: true };
}

// The two extensions persist separate arrays. Merge their newest entries by time,
// preserving arrival order for ties, without letting unrelated metadata evict undo.
export function addOperation(stacks: Stacks, stack: string, event: IHistoryEvent): Stacks {
  const result = { ...stacks, [stack]: [...(stacks[stack] ?? []), event] };
  if (event.type === "plugins-sorted") {
    let count = 0;
    const entries = result[stack];
    for (let i = entries.length - 1; i >= 0; --i) {
      const row = entries[i];
      if (row.expired || row.type !== event.type || row.gameId !== event.gameId ||
          row.data.profileId !== event.data.profileId) continue;
      if (++count > 10) entries[i] = { ...row, expired: true,
        data: { profileId: row.data.profileId, profileName: row.data.profileName } };
    }
    return result;
  }

  const notes = new Set(["mod-uninstalled", "mod-attribute-changed", "mod-version-changed",
    "will-deploy", "did-deploy", "plugins-sorted"]);
  if (notes.has(event.type)) return result;
  const recent = [];
  for (const kind of ["mods", "plugins"]) {
    const entries = result[kind] ?? [];
    for (let i = entries.length - 1; i >= 0; --i) {
      const row = entries[i];
      if (!row.expired && !notes.has(row.type)) recent.push({ kind, i, row });
    }
  }
  recent.sort((a, b) => (b.row.timestamp ?? 0) - (a.row.timestamp ?? 0) ||
    Number(b.row === event) - Number(a.row === event));
  const slots = new Set<string | IHistoryEvent>();
  for (const { kind, i, row } of recent) {
    const operation = row.data?.recoveryId ?? row;
    if (slots.has(operation)) continue;
    if (slots.size < 20) {
      slots.add(operation);
      continue;
    }
    if (result[kind] === stacks[kind]) result[kind] = [...result[kind]];
    result[kind][i] = expire(row);
  }
  return result;
}


export function sameOrder(left: string[] | undefined, right: string[]) {
  return left?.length === right.length && left.every((name, idx) => name === right[idx]);
}

export function reorderOnly(before: string[], after: string[]) {
  if (before.length < 2 || before.length !== after.length || sameOrder(before, after)) return false;
  const ids = new Set(before);
  return ids.size === before.length && new Set(after).size === after.length &&
    after.every((name) => ids.has(name));
}

