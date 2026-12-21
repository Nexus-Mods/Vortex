import { SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH } from "@vortex/shared";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Alert } from "@/ui/components/alert/Alert";
import { Button } from "@/ui/components/button/Button";
import { TextAreaField } from "@/ui/components/form/text_area_field/TextAreaField";
import { Icon } from "@/ui/components/icon/Icon";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";
import { TypographyLink } from "@/ui/components/typography/TypographyLink";
import { nxmDiscord } from "@/ui/icon-paths";

import { usePrepareSupportBundle } from "../hooks/usePrepareSupportBundle";
import { useSendSupportBundle } from "../hooks/useSendSupportBundle";

export interface ISupportBundleDialogProps {
  visible: boolean;
  onHide: () => void;
}

/** Where a user can hand the archive to the team. Same forum the feedback extension points at. */
export const SUPPORT_FORUM_URL =
  "https://forums.nexusmods.com/index.php?/forum/4306-vortex-support";
/** The #vortex-support channel in the Nexus Mods server. */
export const SUPPORT_DISCORD_URL =
  "https://discord.com/channels/215154001799413770/1481578064478736537";

export const SupportBundleDialog = ({ visible, onHide }: ISupportBundleDialogProps) => {
  const { t } = useTranslation(["support_bundle", "common"]);
  const { state, open, retry } = usePrepareSupportBundle(visible);
  const upload = useSendSupportBundle(visible);
  const [message, setMessage] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (visible) {
      setMessage("");
      setCopied(false);
    }
  }, [visible]);

  const sendState = upload.state;
  const isLoggedOut = upload.identity === undefined;
  const canSend =
    state.status === "ready" &&
    !isLoggedOut &&
    message.trim() !== "" &&
    (sendState.status === "idle" || sendState.status === "failed");

  const send = () => {
    if (state.status === "ready") {
      upload.send(state.archivePath, message.trim());
    }
  };

  const copyReference = (reference: string) => {
    void window.api.clipboard.writeText(reference).then(() => setCopied(true));
  };

  const secondaryLabel =
    state.status === "preparing" ? t("dialog::buttons::cancel") : t("dialog::buttons::close");

  return (
    <Modal isOpen={visible} size="lg" title={t("dialog::title")} onClose={onHide}>
      {state.status === "failed" ? (
        <Alert data-testid="support-bundle-error" severity="danger">
          {`${t("dialog::failed")} ${state.message}`}
        </Alert>
      ) : (
        <>
          <Typography appearance="moderate" as="p">
            {t("dialog::intro")}
          </Typography>

          <Typography appearance="moderate" as="p" className="mt-2">
            {t("dialog::sendTo")}
          </Typography>

          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
            <TypographyLink
              brand="primary"
              data-testid="support-bundle-link-forums"
              rightIcon="open_in_new"
              onClick={() => window.api.shell.openUrl(SUPPORT_FORUM_URL)}
            >
              {t("dialog::links::forums")}
            </TypographyLink>

            <TypographyLink
              brand="primary"
              data-testid="support-bundle-link-discord"
              leftIcon={{ path: nxmDiscord }}
              rightIcon="open_in_new"
              onClick={() => window.api.shell.openUrl(SUPPORT_DISCORD_URL)}
            >
              {t("dialog::links::discord")}
            </TypographyLink>
          </div>

          {upload.available && (
            <TextAreaField
              data-testid="support-bundle-message"
              disabled={
                isLoggedOut || sendState.status === "sending" || sendState.status === "sent"
              }
              fieldClassName="mt-4"
              hints={isLoggedOut ? t("dialog::loginToSend") : undefined}
              label={t("dialog::whatHappened")}
              maxLength={SUPPORT_BUNDLE_MESSAGE_MAX_LENGTH}
              placeholder={t("dialog::whatHappenedPlaceholder")}
              rows={4}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
            />
          )}

          {state.status === "preparing" ? (
            <div className="mt-4 flex items-center gap-x-2" data-testid="support-bundle-status">
              <Icon className="animate-spin" name="progress_activity" size="sm" />

              <Typography as="p" typographyType="body-sm">
                {state.percent === undefined
                  ? t("dialog::building")
                  : `${t("dialog::building")} ${state.percent}%`}
              </Typography>
            </div>
          ) : (
            <Typography as="p" className="mt-4" typographyType="body-sm">
              {t("dialog::archiveReady")}
            </Typography>
          )}

          {upload.available && sendState.status === "failed" && (
            <Alert className="mt-4" data-testid="support-bundle-send-error" severity="danger">
              {`${t("dialog::sendFailed")} ${sendState.message}`}
            </Alert>
          )}

          {upload.available && sendState.status === "sent" && (
            <div className="mt-4" data-testid="support-bundle-sent">
              <Typography as="p" typographyType="body-sm">
                {t("dialog::sent")}
              </Typography>

              <div className="mt-1 flex items-center gap-x-2">
                <Typography
                  as="p"
                  className="font-mono select-text"
                  data-testid="support-bundle-reference"
                >
                  {sendState.reference}
                </Typography>

                <Button
                  appearance="subdued"
                  brand="neutral"
                  data-testid="support-bundle-copy-reference"
                  size="sm"
                  onClick={() => copyReference(sendState.reference)}
                >
                  {copied ? t("dialog::buttons::copied") : t("dialog::buttons::copyReference")}
                </Button>
              </div>
            </div>
          )}
        </>
      )}

      <div className="mt-6 flex justify-end gap-2">
        <Button
          appearance="subdued"
          brand="neutral"
          data-testid="support-bundle-cancel"
          onClick={onHide}
        >
          {secondaryLabel}
        </Button>

        {state.status === "failed" ? (
          <Button data-testid="support-bundle-retry" onClick={retry}>
            {t("dialog::buttons::tryAgain")}
          </Button>
        ) : (
          <Button
            appearance={upload.available ? "subdued" : undefined}
            data-testid="support-bundle-open"
            disabled={state.status !== "ready"}
            onClick={open}
          >
            {t("dialog::buttons::open")}
          </Button>
        )}

        {upload.available && state.status !== "failed" && (
          <Button
            data-testid="support-bundle-send"
            disabled={!canSend}
            isLoading={sendState.status === "sending"}
            onClick={send}
          >
            {t("dialog::buttons::send")}
          </Button>
        )}
      </div>
    </Modal>
  );
};
