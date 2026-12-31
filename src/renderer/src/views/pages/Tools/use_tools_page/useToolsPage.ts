import { VortexGameId } from "@vortex/shared";
import { useCallback, useContext, useState } from "react";
import { useDispatch } from "react-redux";
import { generate as shortid } from "shortid";

import { hideBuiltInTool, setToolVisible } from "@/extensions/gamemode_management/actions/settings";
import { setPrimaryTool, setToolOrder, setToolPinned } from "@/extensions/starter_dashlet/actions";
import type { IGameStored } from "@/types/IState";
import { showError } from "@/util/message";
import type { IStarterInfo } from "@/util/StarterInfo";
import StarterInfo from "@/util/StarterInfo";
import { MainContext } from "@/views/MainWindow";

import { useToolsData } from "../use_tools_data/useToolsData";

function swapInOrder(ids: string[], fromIdx: number, toIdx: number): string[] {
  const copy = [...ids];
  [copy[fromIdx], copy[toIdx]] = [copy[toIdx], copy[fromIdx]];
  return copy;
}

export const useToolsPage = () => {
  const context = useContext(MainContext);
  const reduxDispatch = useDispatch();

  const data = useToolsData();
  const {
    gameMode,
    tools,
    knownGames,
    discoveredGames,
    discoveredTools,
    primaryTool,
    isToolHidden,
    isToolBuiltIn,
  } = data;

  // ── Edit dialog state ─────────────────────────────────────────────────
  const [toolBeingEdited, setToolBeingEdited] = useState<StarterInfo>(undefined);
  const [counter, setCounter] = useState(1);

  const closeEditDialog = useCallback(() => {
    setToolBeingEdited(undefined);
    setCounter((c) => c + 1);
  }, []);

  const editTool = useCallback((starter: StarterInfo) => {
    setToolBeingEdited(starter);
  }, []);

  const addNewTool = useCallback(() => {
    const game = knownGames.find((g: IGameStored) => g.id === gameMode);
    const empty = new StarterInfo(game, discoveredGames[gameMode], undefined, {
      id: shortid(),
      path: "",
      hidden: false,
      custom: true,
      workingDirectory: "",
      name: "",
      executable: undefined,
      requiredFiles: [],
      logo: undefined,
      shell: false,
    });
    setToolBeingEdited(empty);
    context.api.events.emit("analytics-track-click-event", "Tools", "Add tool");
  }, [knownGames, discoveredGames, gameMode]);

  // ── Tool actions ──────────────────────────────────────────────────────

  const onShowError = useCallback(
    (message: string, details?: unknown, allowReport?: boolean) =>
      showError(reduxDispatch, message, details, { allowReport }),
    [reduxDispatch],
  );

  const startTool = useCallback(
    (info: StarterInfo) => {
      if (info?.exePath === undefined) {
        onShowError(
          "Tool missing/misconfigured",
          "Please ensure that the tool/game is configured correctly and try again",
          false,
        );
        return;
      }
      context.api.events.emit("analytics-track-click-event", "Tools", "Manually ran tool");
      StarterInfo.run(info, context.api, onShowError);
    },
    [onShowError],
  );

  const setToolPrimary = useCallback(
    (starter: StarterInfo) => {
      if (starter.id === primaryTool) {
        reduxDispatch(setPrimaryTool(starter.gameId, null));
      } else {
        context.api.events.emit(
          "analytics-track-click-event",
          "Tools",
          "Selected new primary tool",
        );
        reduxDispatch(setPrimaryTool(starter.gameId, starter.isGame ? null : starter.id));
      }
    },
    [reduxDispatch, primaryTool],
  );

  const [toolBeingRemoved, setToolBeingRemoved] = useState<StarterInfo>(undefined);

  const removeTool = useCallback(
    (starter: StarterInfo) => {
      if (isToolBuiltIn(starter)) {
        setToolBeingRemoved(starter);
      } else {
        context.api.events.emit("analytics-track-click-event", "Tools", "Removed tool");
        reduxDispatch(setToolVisible(gameMode, starter.id, false));
      }
    },
    [isToolBuiltIn, reduxDispatch, gameMode],
  );

  const confirmRemove = useCallback(() => {
    if (toolBeingRemoved !== undefined) {
      context.api.events.emit("analytics-track-click-event", "Tools", "Removed tool");
      // the tool's own game, since the active game can change while the dialog is open
      reduxDispatch(hideBuiltInTool(VortexGameId(toolBeingRemoved.gameId), toolBeingRemoved.id));
    }
    setToolBeingRemoved(undefined);
  }, [toolBeingRemoved, reduxDispatch]);

  const cancelRemove = useCallback(() => setToolBeingRemoved(undefined), []);

  const restoreTool = useCallback(
    (starter: IStarterInfo) => {
      context.api.events.emit("analytics-track-click-event", "Tools", "Restored tool");
      // Hidden tools don't count toward the pin limit, so a restored one may not fit.
      if (data.maxPinnedReached && starter.id !== primaryTool && data.isToolPinned(starter)) {
        reduxDispatch(setToolPinned(gameMode, starter.id, false));
      }
      reduxDispatch(setToolVisible(gameMode, starter.id, true));
    },
    [reduxDispatch, gameMode, primaryTool, data.maxPinnedReached, data.isToolPinned],
  );

  const togglePin = useCallback(
    (starter: IStarterInfo) => {
      const currentlyPinned = data.otherPinnedTools.some((s) => s.id === starter.id);
      reduxDispatch(setToolPinned(gameMode, starter.id, !currentlyPinned));
    },
    [reduxDispatch, gameMode, data.otherPinnedTools],
  );

  // ── Reordering ────────────────────────────────────────────────────────

  const applyOrder = useCallback(
    (ordered: string[]) => {
      const names = ordered.map((id) => tools.find((t) => t.id === id)?.name).filter(Boolean);
      context.api.events.emit(
        "analytics-track-event",
        "Tools",
        "Drag above/below",
        "Rearranged tools",
        names.join(),
      );
      reduxDispatch(setToolOrder(gameMode, ordered));
    },
    [reduxDispatch, gameMode, tools],
  );

  const getVisibleIds = useCallback(() => {
    return tools
      .filter((s) => s.isGame || discoveredTools[s.id] === undefined || !isToolHidden(s))
      .map((s) => s.id);
  }, [tools, discoveredTools, isToolHidden]);

  const moveToolUp = useCallback(
    (starter: IStarterInfo) => {
      const ids = getVisibleIds();
      const idx = ids.indexOf(starter.id);
      if (idx > 0) {
        applyOrder(swapInOrder(ids, idx - 1, idx));
      }
    },
    [applyOrder, getVisibleIds],
  );

  const moveToolDown = useCallback(
    (starter: IStarterInfo) => {
      const ids = getVisibleIds();
      const idx = ids.indexOf(starter.id);
      if (idx < ids.length - 1) {
        applyOrder(swapInOrder(ids, idx, idx + 1));
      }
    },
    [applyOrder, getVisibleIds],
  );

  return {
    ...data,
    toolBeingEdited,
    counter,
    addNewTool,
    editTool,
    removeTool,
    toolBeingRemoved,
    confirmRemove,
    cancelRemove,
    restoreTool,
    startTool,
    setToolPrimary,
    togglePin,
    moveToolUp,
    moveToolDown,
    closeEditDialog,
  };
};
