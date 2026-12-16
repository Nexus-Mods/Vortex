import { batch } from "redux-act";
import { generate as shortid } from "shortid";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import { setDeploymentNecessary } from "../mod_management/actions/deployment";
import { setModEnabled } from "../profile_management/actions/profiles";
import { addHistoryEvent } from "./actions";
import { canRestoreDeployment, type Checkpoint } from "./deploymentCheckpoint";
import type { IHistoryEvent } from "./types";

function latest(state: IState, game: IHistoryEvent["gameId"]) {
  const events = state.persistent.history?.historyStacks?.mods ?? [];
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].gameId === game && events[i].type === "deployment-checkpoint") return events[i];
  }
  return undefined;
}

export function recordDeployment(api: IExtensionApi, game: IHistoryEvent["gameId"], after?: Checkpoint) {
  if (!after) return;
  const previous = latest(api.getState(), game);
  const before: Checkpoint | undefined = previous?.expired ? undefined : previous?.data.after;
  if (before && before.profileId === after.profileId && before.fingerprint === after.fingerprint &&
      before.manifest === after.manifest && before.purged === after.purged) return;
  api.store.dispatch(addHistoryEvent("mods", {
    id: shortid(), gameId: game, timestamp: Date.now(), type: "deployment-checkpoint",
    data: { before, after, profileName: after.profileName, fileCount: after.fileCount, purged: after.purged },
  }, 20));
}

let restoring = false;

export function eligible(state: IState, event: IHistoryEvent) {
  const current = latest(state, event.gameId);
  return !restoring && !!current && current.id === event.id && !current.expired &&
    !state.session.base.activity?.mods?.length && !Object.keys(state.session.base.toolsRunning ?? {}).length &&
    canRestoreDeployment(state, event.data.before, event.data.after);
}

export async function restoreDeployment(api: IExtensionApi, event: IHistoryEvent) {
  if (!eligible(api.getState(), event)) throw new Error("The current deployment changed.");
  const target: Checkpoint = event.data.before;
  const current: Checkpoint = event.data.after;
  const desired = new Set(target.enabled);
  const existing = new Set(current.enabled);
  const changed = [...new Set([...desired, ...existing])].filter(id => desired.has(id) !== existing.has(id));
  restoring = true;
  try {
    api.store.dispatch(batch([
      ...changed.map(id => setModEnabled(target.profileId, id, desired.has(id))),
      setDeploymentNecessary(event.gameId, true),
    ]));
    await new Promise<void>((resolve, reject) => {
      const done = (error?: Error) => error ? reject(error) : resolve();
      const handled = target.purged
        ? api.events.emit("purge-mods", false, done)
        : api.events.emit("deploy-mods", done, target.profileId, undefined, { manual: true });
      if (!handled) reject(new Error("Deployment service unavailable"));
    });
    const result = latest(api.getState(), event.gameId);
    const actual: Checkpoint | undefined = result?.data.after;
    if (!actual || result?.id === event.id || actual.profileId !== target.profileId ||
        actual.manifest !== target.manifest || actual.fingerprint !== target.fingerprint ||
        actual.purged !== target.purged) {
      throw new Error("Deployment did not match the saved file mapping. Review pending changes.");
    }
  } catch (error) {
    api.store.dispatch(setDeploymentNecessary(event.gameId, true));
    throw error;
  } finally {
    restoring = false;
  }
}

