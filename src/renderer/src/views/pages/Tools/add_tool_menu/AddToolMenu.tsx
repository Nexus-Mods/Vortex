import { MenuButton } from "@headlessui/react";
import React from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Dropdown } from "@/ui/components/dropdown/Dropdown";
import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import { DropdownItem } from "@/ui/components/dropdown/DropdownItem";
import { DropdownItems } from "@/ui/components/dropdown/DropdownItems";
import type { IStarterInfo } from "@/util/StarterInfo";

export interface IAddToolMenuProps {
  hiddenTools: IStarterInfo[];
  onAddNew: () => void;
  onRestore: (starter: IStarterInfo) => void;
}

export const AddToolMenu = ({ hiddenTools, onAddNew, onRestore }: IAddToolMenuProps) => {
  const { t } = useTranslation();

  if (hiddenTools.length === 0) {
    return (
      <Button
        appearance="moderate"
        brand="neutral"
        data-testid="add-tool-button"
        leftIcon="add"
        title={t("Add tool")}
        onClick={onAddNew}
      />
    );
  }

  return (
    <Dropdown>
      <MenuButton
        appearance="moderate"
        as={Button}
        brand="neutral"
        data-testid="add-tool-button"
        leftIcon="add"
        title={t("Add tool")}
      />

      <DropdownItems>
        {hiddenTools.map((starter) => (
          <DropdownItem
            data-testid={`add-tool-restore-${starter.id}`}
            key={starter.id}
            onClick={() => onRestore(starter)}
          >
            {starter.name}
          </DropdownItem>
        ))}

        <DropdownDivider />

        <DropdownItem data-testid="add-tool-new" leftIcon="add" onClick={onAddNew}>
          {t("New tool...")}
        </DropdownItem>
      </DropdownItems>
    </Dropdown>
  );
};
