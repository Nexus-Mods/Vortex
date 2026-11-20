import { getErrorMessageOrDefault } from "@vortex/shared";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";

import { userInfo } from "../../nexus_integration/selectors";

export type SendState =
  | { status: "idle" }
  | { status: "sending" }
  | { status: "sent"; reference: string }
  | { status: "failed"; message: string };

export interface ISendSupportBundleControls {
  /** False until main has answered, and in builds that may not upload. */
  available: boolean;
  /** Who the report is from. Undefined while logged out, and sending needs it. */
  identity: { nexusUsername: string; nexusUserId: number } | undefined;
  state: SendState;
  send: (archivePath: string, message: string) => void;
}

/**
 * Uploads the finished support bundle for as long as the dialog is open. Whether this build
 * may upload at all is main's call, asked once each time the dialog opens.
 */
export function useSendSupportBundle(visible: boolean): ISendSupportBundleControls {
  const info = useSelector(userInfo);
  const [available, setAvailable] = useState(false);
  const [state, setState] = useState<SendState>({ status: "idle" });

  // Bumped whenever the dialog opens or closes, so an answer that arrives for an earlier
  // opening is dropped instead of landing in this one.
  const sessionRef = useRef(0);

  useEffect(() => {
    if (!visible) {
      return;
    }

    const session = ++sessionRef.current;
    setState({ status: "idle" });
    setAvailable(false);

    window.api.supportBundle
      .isUploadAvailable()
      .then((isAvailable) => {
        if (sessionRef.current === session) {
          setAvailable(isAvailable);
        }
      })
      .catch(() => {
        // an unavailable upload leaves the dialog as it was before uploading existed
      });

    return () => {
      sessionRef.current++;
    };
  }, [visible]);

  const identity =
    info?.name !== undefined && info.name !== "" && info.userId !== undefined
      ? { nexusUsername: info.name, nexusUserId: info.userId }
      : undefined;

  const nexusUsername = identity?.nexusUsername;
  const nexusUserId = identity?.nexusUserId;
  const canSend = available && (state.status === "idle" || state.status === "failed");

  const send = useCallback(
    (archivePath: string, message: string) => {
      if (!canSend || nexusUsername === undefined || nexusUserId === undefined) {
        return;
      }

      const session = sessionRef.current;
      setState({ status: "sending" });

      window.api.supportBundle
        .send({ archivePath, message, nexusUsername, nexusUserId })
        .then(({ reference }) => {
          if (sessionRef.current === session) {
            setState({ status: "sent", reference });
          }
        })
        .catch((err: unknown) => {
          if (sessionRef.current === session) {
            setState({ status: "failed", message: getErrorMessageOrDefault(err) });
          }
        });
    },
    [canSend, nexusUsername, nexusUserId],
  );

  return { available, identity, state, send };
}
