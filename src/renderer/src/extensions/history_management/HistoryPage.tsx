import React, { useState } from "react";
import { useSelector } from "react-redux";

import { Page } from "@/views/components/Page/Page";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import RecoveryPanel from "./RecoveryPanel";
import { HistoryItem } from "./HistoryDialog";
import type { IHistoryEvent, IHistoryStack } from "./types";

export default function HistoryPage(props: {
  active?: boolean;
  pageId?: string;
  api: IExtensionApi;
  stacks: Record<string, IHistoryStack>;
  onReverted: (stack: string, event: IHistoryEvent) => void;
  onError: (error: Error, stack: string, event: IHistoryEvent) => void;
}) {
  const events = useSelector((state: IState) => state.persistent.history.historyStacks);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [count, setCount] = useState(50);
  const rows = Object.entries(events ?? {})
    .filter(([key]) => (key === "mods" || key === "plugins") && props.stacks[key])
    .flatMap(([key, entries]) => entries.map((event) => ({ key, event })))
    .filter(({ key, event }) => {
      if (filter === "deployments" && event.type !== "deployment-checkpoint") return false;
      if (filter === "orders" && event.type !== "plugins-sorted") return false;
      if (filter === "mods" && key !== "mods") return false;
      if (filter === "plugins" && key !== "plugins") return false;
      return [event.gameId, event.data?.name, event.data?.profileName, event.type.replaceAll("-", " ")]
        .join(" ").toLowerCase().includes(query.trim().toLowerCase());
    })
    .sort((a, b) => (b.event.timestamp ?? 0) - (a.event.timestamp ?? 0));

  return (
    <Page
      active={props.active}
      pageId={props.pageId}
      isFullWidth
      className="flex flex-col gap-4 p-6"
      data-testid="auraforge-history"
    >
      <h1 className="text-2xl font-semibold">History</h1>
      <RecoveryPanel api={props.api} />
      <p>The latest 20 operations share one undo history. Each profile also keeps 10 load orders.</p>
      <div className="flex flex-wrap items-center gap-3">
        <input aria-label="Search history" className="grow rounded-lg border border-neutral-600 bg-neutral-900 px-3 py-2 text-white"
          placeholder="Search mods, games, profiles or actions" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="Filter history" className="rounded-lg bg-neutral-900 px-3 py-2 text-white"
          value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="all">All activity</option>
          <option value="mods">Mods</option>
          <option value="plugins">Plugins</option>
          <option value="deployments">Deployments</option>
          <option value="orders">Load orders</option>
        </select>
        <span>{rows.length} entries</span>
      </div>
      {rows.length === 0 ? (
        <div className="rounded-xl border border-neutral-700 p-6">
          {query || filter !== "all" ? "No matching changes." : "Your mod and plugin changes will appear here."}
        </div>
      ) : (
        <table className="w-full text-left">
          <thead><tr><th className="p-3">When</th><th>Game</th><th className="px-4">Change</th><th>Action</th></tr></thead>
          <tbody>{rows.slice(0, count).map(({ key, event }) => (
            <HistoryItem key={key + event.id} evt={event} stackId={key} stack={props.stacks[key]}
              onError={props.onError} onReverted={props.onReverted} />
          ))}</tbody>
        </table>
      )}
      {rows.length > count && <button type="button" onClick={() => setCount(count + 50)}>Show more</button>}
    </Page>
  );
}
