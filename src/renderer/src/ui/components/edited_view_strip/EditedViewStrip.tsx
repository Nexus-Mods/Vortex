import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Icon } from "@/ui/components/icon/Icon";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";
import { Typography } from "@/ui/components/typography/Typography";

interface IEditedViewStripProps {
  /** The edited view's name, as the picker shows it. */
  viewLabel: string;
  /** Whether the view is one the user made, which is cleared and updated rather than reset and saved anew. */
  isOwnView?: boolean;
  /** The reset's tooltip: what going back to the defaults, or the saved view, discards. */
  resetHint: string;
  /** The save's tooltip: what the new view, or the updated one, keeps. */
  saveHint: string;
  /** Puts the view back as it comes, or as the user last saved it. */
  onReset: () => void;
  /** Saves what's showing as a view of the user's own, or to the user's own view. */
  onSave: () => void;
}

/**
 * Says the open view has been edited. A built-in view can be reset to default or saved as a new
 * view of the user's own; one the user made can have its changes cleared or be updated with them.
 * The page gives it its band and place.
 */
export const EditedViewStrip = ({
  viewLabel,
  isOwnView,
  resetHint,
  saveHint,
  onReset,
  onSave,
}: IEditedViewStripProps) => {
  const { t } = useTranslation();

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Typography
        appearance="subdued"
        as="span"
        brand="neutral-translucent"
        className="flex items-center gap-x-1.5"
        typographyType="body-sm"
      >
        <Icon name="info" size="sm" />

        {t("{{view}} view has been edited", { view: viewLabel })}
      </Typography>

      <span className="flex items-center gap-x-2">
        <Tooltip content={resetHint}>
          <Button
            appearance="subdued"
            brand="neutral"
            data-testid="edited-view-reset"
            size="sm"
            onClick={onReset}
          >
            {isOwnView ? t("Clear changes") : t("Reset to default")}
          </Button>
        </Tooltip>

        <Tooltip content={saveHint}>
          <Button
            appearance="moderate"
            brand="neutral"
            data-testid="edited-view-save"
            leftIcon={isOwnView ? "check" : "add"}
            size="sm"
            onClick={onSave}
          >
            {isOwnView ? t("Update view") : t("Save as new view")}
          </Button>
        </Tooltip>
      </span>
    </div>
  );
};
