import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { ModalPanel, ModalWrapper } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";
import type { IStarterInfo } from "@/util/StarterInfo";

export interface IRemoveToolDialogProps {
  tool: IStarterInfo | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}

/** Built-in tools can't be deleted, only hidden, so this says so before hiding one. */
export const RemoveToolDialog = ({ tool, onCancel, onConfirm }: IRemoveToolDialogProps) => {
  const { t } = useTranslation();

  return (
    <ModalWrapper isOpen={tool !== undefined} size="sm" onClose={onCancel}>
      <ModalPanel
        className="flex flex-col"
        showCloseButton={false}
        title={t("Remove {{name}}?", { name: tool?.name })}
      >
        <Typography appearance="moderate" typographyType="body-sm">
          {t("This is a built-in tool, so it isn't deleted. You can add it back from Add tool.")}
        </Typography>

        <div className="mt-4 flex shrink-0 flex-wrap justify-end gap-2">
          <Button
            appearance="moderate"
            brand="neutral"
            data-testid="remove-tool-cancel"
            onClick={onCancel}
          >
            {t("Cancel")}
          </Button>

          <Button data-testid="remove-tool-confirm" onClick={onConfirm}>
            {t("Remove")}
          </Button>
        </div>
      </ModalPanel>
    </ModalWrapper>
  );
};
