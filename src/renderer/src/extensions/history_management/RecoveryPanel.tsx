import * as path from "path";
import React, { useEffect, useState } from "react";
import { useStore } from "react-redux";

import type { IExtensionApi } from "../../types/IExtensionContext";
import type { IState } from "../../types/IState";
import getVortexPath from "../../util/getVortexPath";
import { batch } from "redux-act";
import { setDeploymentNecessary } from "../mod_management/actions/deployment";
import { addMod } from "../mod_management/actions/mods";
import { installPathForGame } from "../mod_management/selectors";
import { setModEnabled } from "../profile_management/actions/profiles";
import { activeGameId } from "../profile_management/selectors";
import { clearRecovery, listRecovery, recover, rollbackUpdate, type RecoveryBatch } from "./recoveryStore";

function size(bytes: number) {
  if (bytes < 1024) return bytes + " B";
  if (bytes < 1048576) return (bytes / 1024).toFixed(1) + " KiB";
  return (bytes / 1048576).toFixed(1) + " MiB";
}

export default function RecoveryPanel({ api }: { api: IExtensionApi }) {
  const store = useStore<IState>();
  const root = path.join(getVortexPath("userData"), "Recovery");
  const [records, setRecords] = useState<RecoveryBatch[]>([]);
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [revision, refresh] = useState(0);
  useEffect(() => {
    let current = true;
    const load = () => {
      void listRecovery(root).then((value) => {
        if (current) { setPending(""); setRecords(value); }
      }).catch((error: unknown) => { if (current) setMessage(String(error)); });
    };
    load();
    window.addEventListener("auraforge-recovery", load);
    return () => { current = false; window.removeEventListener("auraforge-recovery", load); };
  }, [root, revision]);
  const entries = records.flatMap(record => record.items);
  const bytes = entries.reduce((sum, item) => sum + item.bytes, 0);
  const available = records.flatMap(record => record.items.filter(item => !record.restored.includes(item.mod.id)));

  async function run(action: () => Promise<void>, success: string) {
    setBusy(true);
    setMessage("");
    try {
      await action();
      setMessage(success);
    } catch (error) {
      setMessage(String(error));
    } finally {
      setPending("");
      setBusy(false);
      refresh(v => v + 1);
    }
  }

  async function restore(record: RecoveryBatch, index: number, rollback = false): Promise<void> {
    const modId = record.items[index].mod.id;
    const current = () => store.getState().persistent.mods[record.game]?.[modId];
    if (rollback) {
      if (store.getState().session.base.activity?.mods?.length || Object.keys(store.getState().session.base.toolsRunning ?? {}).length) {
        throw new Error("Close running tools and wait for mod operations to finish.");
      }
      if (activeGameId(store.getState()) !== record.game) throw new Error("Switch to the original game first.");
      const folder = installPathForGame(store.getState(), record.game);
      await rollbackUpdate(root, record.id, folder, current, digest => new Promise<void>((resolve, reject) => {
        if (activeGameId(store.getState()) !== record.game || installPathForGame(store.getState(), record.game) !== folder) {
          reject(new Error("Active game or staging folder changed."));
          return;
        }
        const handled = api.events.emit("remove-mod", record.game, modId,
          (error: Error) => error ? reject(error) : resolve(),
          { expectedRecoveryDigest: digest, willBeReplaced: true });
        if (!handled) reject(new Error("Removal service unavailable"));
      }), () => restore(record, index));
      return;
    }
    const staging = installPathForGame(store.getState(), record.game);
    await recover(root, record.id, index, staging, (batch, { mod }) => {
      const state = store.getState();
      if (record.game !== batch.game || activeGameId(state) !== batch.game ||
        installPathForGame(state, batch.game) !== staging) {
        throw new Error("Switch to the original game and confirm its staging location first.");
      }
      const mods = state.persistent.mods[batch.game] ?? {};
      if (mods[mod.id] || Object.values(mods).some(other =>
        other.installationPath?.toLowerCase() === mod.installationPath.toLowerCase())) {
        throw new Error("A mod already occupies this ID or folder. No files replaced.");
      }
    }, ({ mod, enabledIn }) => {
      const profiles = Object.values(store.getState().persistent.profiles)
        .filter(profile => profile.gameId === record.game);
      store.dispatch(batch([
        addMod(record.game, mod),
        ...profiles.map(profile => setModEnabled(profile.id, mod.id, enabledIn.includes(profile.id))),
        setDeploymentNecessary(record.game, true),
      ]));
      if (!store.getState().persistent.mods[record.game]?.[mod.id]) {
        throw new Error("Files restored, but registration failed. Inspect the staging folder.");
      }
    });
  }

  return (
    <details className="rounded-xl border border-neutral-700 p-4" data-testid="recovery-cache">
      <summary className="cursor-pointer">Recovery cache · {size(bytes)} of mod files · {records.length} batches</summary>
      <p className="my-3">Backups share the latest 20 operations with mod, plugin and deployment history. Interrupted batches stay until reviewed.</p>
      <div className="flex gap-4">
        <button type="button" disabled={busy} onClick={() => {setPending(""); refresh(v => v + 1);}}>Refresh</button>
        <button type="button" disabled={busy || !records.length} onClick={() => setPending("clear")}>Clear cache</button>
      </div>
      {pending === "clear" && (
        <div className="my-3 rounded-lg border border-amber-500 p-3" role="alert">
          Delete {size(bytes)} of backups? These restores will no longer be possible from this cache.
          You may need to download the mods again. History and installed files stay in place.
          <div className="my-2 max-h-32 overflow-auto">{available.map(item => item.mod.id).join(", ")}</div>
          <button type="button" className="mr-4" disabled={busy}
            onClick={() => run(() => clearRecovery(root, records.map(r => r.id)), "Cache cleared.")}>Delete backups</button>
          <button type="button" disabled={busy} onClick={() => setPending("")}>Cancel</button>
        </div>
      )}
      <p role="status">{busy ? "Verifying recovery files…" : message}</p>
      {records.map(record => (
        <details key={record.id} className="mt-3 border-t border-neutral-700 pt-2">
          <summary className="cursor-pointer">{new Date(record.created).toLocaleString()} · {record.game} · {record.replacement ? "Replacement" : "Removal"} · {record.items.length} mods {record.status !== "removed" && "· Check incomplete operation"}</summary>
          {record.items.map((item, index) => {
            const id = record.id + "/" + index;
            const rollback = !!record.successor && !!store.getState().persistent.mods[record.game]?.[item.mod.id];
            return (
              <div key={id} className="my-2 flex flex-wrap items-center justify-between gap-3">
                <span>{item.mod.attributes?.modName ?? item.mod.id} {item.mod.attributes?.version} · {size(item.bytes)}</span>
                {record.restored.includes(item.mod.id) ? "Restored" : pending === id ? (
                  <div>
                    {rollback && <p>Back up and remove version {record.successor?.version ?? "currently installed"}, then restore {item.mod.attributes?.version ?? "the previous version"}?</p>}
                    <p>Restore staged files and enabled state in {item.enabledIn.length} profiles? Review deployment afterward.</p>
                    <button type="button" className="mr-4" disabled={busy} onClick={() =>
                      run(() => restore(record, index, rollback), "Restored. Review pending deployment changes.")}>Confirm restore</button>
                    <button type="button" disabled={busy} onClick={() => setPending("")}>Cancel</button>
                  </div>
                ) : <button type="button" disabled={busy} onClick={() => setPending(id)}>{rollback ? "Revert update" : "Restore files"}</button>}
              </div>
            );
          })}
        </details>
      ))}
    </details>
  );
}
