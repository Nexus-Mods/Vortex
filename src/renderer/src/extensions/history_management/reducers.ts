import { actionsToReducerSpec } from "../../reducers/builder";
import { addHistoryEvent, markHistoryReverted, setHistoryEvent, showHistory } from "./actions";
import { appendEvent, addOperation } from "./timeline";
import type { IHistoryEvent } from "./types";

export interface IHistoryPersistent {
  historyStacks: { [key: string]: IHistoryEvent[] };
}

const persistentActions = { addHistoryEvent, setHistoryEvent, markHistoryReverted };
const sessionActions = { showHistory };

const persistentReducer = actionsToReducerSpec<IHistoryPersistent, typeof persistentActions>(
  {
    historyStacks: {},
  },
  persistentActions,
  {
    addHistoryEvent: (state, payload) => {
      const { stack, event, limit } = payload;
      const entries = state.historyStacks?.[stack] ?? [];
      if (stack === "mods" || stack === "plugins") {
        return { ...state, historyStacks: addOperation(state.historyStacks, stack, event) };
      }
      const next = appendEvent(entries, event, limit);
      return { ...state, historyStacks: { ...state.historyStacks, [stack]: next } };
    },
    setHistoryEvent: (state, payload) => {
      const { stack, event } = payload;
      const events = state.historyStacks[stack].slice();
      const idx = events.findIndex((evt) => evt.id === event.id);
      if (idx < 0) return state;
      events[idx] = event;
      return { ...state, historyStacks: { ...state.historyStacks, [stack]: events } };
    },
    markHistoryReverted: (state, payload) => {
      const { stack, event } = payload;
      const events = state.historyStacks[stack].slice();
      const idx = events.findIndex((evt) => evt.id === event.id);
      if (idx < 0) return state;
      events[idx] = { ...events[idx], reverted: true };
      return { ...state, historyStacks: { ...state.historyStacks, [stack]: events } };
    },
  },
);

export interface IHistoryState {
  stackToShow: string;
}

const sessionReducer = actionsToReducerSpec<IHistoryState, typeof sessionActions>(
  {
    stackToShow: undefined,
  },
  sessionActions,
  {
    showHistory: (state, payload) => ({ ...state, stackToShow: payload }),
  },
);

export { persistentReducer, sessionReducer };
