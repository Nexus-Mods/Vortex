import { unknownToError } from "@vortex/shared";
import React from "react";
import type { WithTranslation } from "react-i18next";
import { withTranslation } from "react-i18next";
import { connect } from "react-redux";

import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { joinClasses } from "@/ui/utils/joinClasses";

import Usage from "../../controls/Usage";
import type { IState } from "../../types/IState";
import { getGame } from "../gamemode_management/util/getGame";
import type { IHistoryEvent, IHistoryStack } from "./types";

interface IDialogProps {
  onClose: () => void;
  onReverted: (stack: string, event: IHistoryEvent) => void;
  onError: (err: Error, stack: string, event: IHistoryEvent) => void;
  stackToShow: string;
  stacks: { [key: string]: IHistoryStack };
  events: IHistoryEvent[];
}

function byAge(lhs: IHistoryEvent, rhs: IHistoryEvent) {
  return rhs.timestamp - lhs.timestamp;
}

interface IHistoryItemProps {
  evt: IHistoryEvent;
  stackId: string;
  stack: IHistoryStack;
  onReverted: (stackId: string, evt: IHistoryEvent) => void;
  onError: (err: Error, stack: string, event: IHistoryEvent) => void;
}

export function HistoryItem(props: IHistoryItemProps) {
  const { evt, onReverted, onError, stack, stackId } = props;
  const [busy, setBusy] = React.useState(false);
  const [confirm, setConfirm] = React.useState(false);
  const pending = React.useRef(false);
  const canRevert = evt.reverted || evt.expired ? "invalid" : stack.canRevert(evt);

  const onClick = async () => {
    if (pending.current || canRevert !== "yes") return;
    if (!confirm && ["mod-installed", "plugins-sorted", "mods-toggled", "deployment-checkpoint"].includes(evt.type)) {
      setConfirm(true);
      return;
    }
    pending.current = true;
    setBusy(true);
    try {
      if (stack.canRevert(evt) !== "yes") return;
      await stack.revert(evt);
      onReverted(stackId, evt);
    } catch (error) {
      onError(unknownToError(error), stackId, evt);
    } finally {
      pending.current = false;
      setBusy(false);
      setConfirm(false);
    }
  };

  const game = getGame(evt.gameId);

  const revertDescription = evt.data?.recoveryId ? undefined : stack.describeRevert(evt);

  return (
    <tr
      className={joinClasses(["h-10"], { "opacity-80": canRevert === "invalid" })}
      data-testid="history-event"
      key={evt.id}
    >
      <td className="min-w-40 pl-3">{evt.timestamp ? new Date(evt.timestamp).toLocaleString() : "—"}</td>
      <td className="min-w-40">{game !== undefined ? (game.shortName ?? game.name) : evt.gameId}</td>
      <td className="px-4">
        {stack.describe(evt)}
        {confirm && evt.type === "deployment-checkpoint" && evt.data.before && (
          <div className="my-2 rounded-lg border border-amber-500 p-3">
            {evt.data.before.purged ? "Purge managed files" : "Deploy the previous selection"} in {evt.data.profileName}?
            <div>Enable: {evt.data.before.enabled.filter((id: string) => !evt.data.after.enabled.includes(id)).join(", ") || "None"}</div>
            <div>Disable: {evt.data.after.enabled.filter((id: string) => !evt.data.before.enabled.includes(id)).join(", ") || "None"}</div>
          </div>
        )}
        {evt.type === "mods-toggled" && (
          <details open={confirm}>
            <summary className="cursor-pointer">View changes</summary>
            {evt.data.changes.map((change: { id: string; enabled: boolean; name: string }) => (
              <div key={change.id}>{change.enabled ? "Enabled" : "Disabled"} · {change.name}</div>
            ))}
          </details>
        )}
      </td>
      <td className="pr-3">
        {evt.reverted ? "Reverted" : evt.expired ? "Expired" : revertDescription ? (
          <>
          <Button
            className="w-full"
            data-testid="history-revert"
            disabled={busy || canRevert !== "yes"}
            size="sm"
            onClick={onClick}
          >
            {busy ? "Workingâ€¦" : confirm ? "Confirm " + revertDescription : revertDescription}
          </Button>
          {confirm && !busy && <button type="button" onClick={() => setConfirm(false)}>Cancel</button>}
          </>
        ) : null}
      </td>
    </tr>
  );
}

export function HistoryDialog(props: IDialogProps & WithTranslation) {
  const { t, events, onClose, onReverted, onError, stacks, stackToShow } = props;

  const stack = stacks[stackToShow];

  const sorted = (events ?? []).slice(0).sort(byAge);

  return (
    <Modal
      isOpen={stack !== undefined}
      showCloseButton={false}
      size="xl"
      title={t("Event history")}
      onClose={onClose}
    >
      <div className="space-y-4">
        <div className="max-h-[60vh] overflow-auto">
          <table className="w-full">
            <tbody>
              {sorted.map((evt) => (
                <HistoryItem
                  key={evt.id}
                  evt={evt}
                  stack={stack}
                  stackId={stackToShow}
                  onReverted={onReverted}
                  onError={onError}
                />
              ))}
            </tbody>
          </table>
        </div>
        <Usage infoId="event-history">
          <div className="p-2">
            {t(
              'Please note that this is not "Undo"! This screen allows you to revert ' +
                "specific actions but we make no promises that this actually returns " +
                "Vortex or your game to the state before that action. Not every " +
                "Action can be undone.",
            )}
          </div>
        </Usage>
      </div>

      <div className="mt-4 flex justify-end">
        <Button appearance="moderate" brand="neutral" data-testid="history-close" onClick={onClose}>
          {t("Close")}
        </Button>
      </div>
    </Modal>
  );
}

function mapPropsToState(state: IState) {
  const { stackToShow } = state.session.history;

  return {
    stackToShow,
    events:
      stackToShow !== undefined ? state.persistent.history.historyStacks[stackToShow] : undefined,
  };
}

export default connect(mapPropsToState)(withTranslation(["common"])(HistoryDialog as any));
