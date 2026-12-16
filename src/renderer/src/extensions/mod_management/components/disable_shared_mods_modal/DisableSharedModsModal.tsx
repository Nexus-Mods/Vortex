import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Modal } from "@/ui/components/modal/Modal";
import { Typography } from "@/ui/components/typography/Typography";

interface IDisableSharedModsModalProps {
  /** Whether it's showing. */
  isOpen: boolean;
  /** How many of the group's mods other collections have too. */
  sharedCount: number;
  /** The names of those other collections. */
  collections: string[];
  /** How many of the group's mods other groups of the grouping have too. */
  inGroupsCount: number;
  /** The names of those other groups. */
  groups: string[];
  /** Disables the group's mods but the shared ones. */
  onKeepShared: () => void;
  /** Disables every mod in the group, the shared ones too. */
  onDisableAll: () => void;
  /** Leaves every mod as it is. */
  onClose: () => void;
}

/** Asks before disabling a group's mods that other collections or groups have as well. */
export const DisableSharedModsModal = ({
  isOpen,
  sharedCount,
  collections,
  inGroupsCount,
  groups,
  onKeepShared,
  onDisableAll,
  onClose,
}: IDisableSharedModsModalProps) => {
  const { t } = useTranslation("mod_management");
  return (
    <Modal isOpen={isOpen} size="sm" title={t("modsTable::disableShared::title")} onClose={onClose}>
      <div className="space-y-2">
        {!!sharedCount && (
          <>
            <Typography typographyType="body-sm">
              {t("modsTable::disableShared::shared", {
                count: sharedCount,
                collections: collections.join(", "),
              })}
            </Typography>

            <Typography appearance="subdued" typographyType="body-sm">
              {t("modsTable::disableShared::caution")}
            </Typography>
          </>
        )}

        {!!inGroupsCount && (
          <Typography typographyType="body-sm">
            {t("modsTable::disableShared::inGroups", {
              count: inGroupsCount,
              groups: groups.join(", "),
            })}
          </Typography>
        )}
      </div>

      <div className="mt-4 grid gap-y-2">
        <Button className="w-full" onClick={onKeepShared}>
          {t("modsTable::disableShared::keepShared")}
        </Button>

        <Button appearance="moderate" brand="neutral" className="w-full" onClick={onDisableAll}>
          {t("modsTable::disableShared::disableAll")}
        </Button>

        <Button appearance="weak" brand="neutral" className="w-full" onClick={onClose}>
          {t("modsTable::cancel")}
        </Button>
      </div>
    </Modal>
  );
};
