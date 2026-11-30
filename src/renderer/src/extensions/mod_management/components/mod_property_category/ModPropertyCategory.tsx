import React, { useId } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/ui/components/button/Button";
import { Description } from "@/ui/components/form/field/Description";
import { Field } from "@/ui/components/form/field/Field";
import { Label } from "@/ui/components/form/field/Label";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { Tooltip } from "@/ui/components/tooltip/Tooltip";

import type { ModProperty } from "../../hooks/use_mod_properties/useModProperties.hook";
import { CategoryMenu } from "../category_menu/CategoryMenu";

interface IModPropertyCategoryProps {
  property: Extract<ModProperty, { kind: "category" }>;
}

/**
 * The mods' category, under its label with its hint, as a button that opens the categories as
 * cascading menus, the ones the Mods table's Assign category opens. It says "Various" while the
 * mods differ, and the category's path otherwise, cut short at the design's 240px. Picking the
 * category the mods already have saves nothing. Its action, if it has one, is an icon button
 * beside it.
 */
export const ModPropertyCategory = ({ property }: IModPropertyCategoryProps) => {
  const { t } = useTranslation("mod_management");
  const labelId = useId();
  const buttonId = useId();

  const shown = property.isVarious
    ? t("modsTable::properties::various")
    : property.value === ""
      ? t("modsTable::properties::none")
      : (property.valueLabel ?? property.value);

  return (
    <Field>
      <Label htmlFor={buttonId} id={labelId}>
        {property.label}
      </Label>

      {/* A field's control, as a select is, which spaces the label above it. */}
      <div className="nxm-field-control flex items-center gap-x-1">
        <Popover>
          <PopoverButton
            appearance="moderate"
            // Named by its label, then what it says, as the panel's dropdowns are.
            aria-labelledby={`${labelId} ${buttonId}`}
            aria-haspopup="menu"
            brand="neutral"
            className="w-60 justify-between [&>span]:truncate"
            data-testid={`mod-property-${property.id}-menu`}
            id={buttonId}
            rightIcon="unfold_more"
            size="sm"
          >
            {shown}
          </PopoverButton>

          <PopoverPanel
            anchor={{ gap: 4, to: "bottom start" }}
            className="nxm-popover-panel-dropdown"
          >
            {({ close }) => (
              <CategoryMenu
                categories={property.categories}
                // The panel is against the window's right edge, so the menus cascade away from it.
                side="left"
                value={property.isVarious ? undefined : property.value}
                onPick={(categoryId) => {
                  if (property.isVarious || categoryId !== property.value) {
                    property.onChange(categoryId);
                  }
                }}
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>

        {!!property.action && (
          <Tooltip content={property.action.label}>
            <Button
              appearance="subdued"
              aria-label={property.action.label}
              brand="neutral"
              data-testid={`mod-property-${property.id}-action`}
              leftIcon={property.action.icon}
              size="sm"
              onClick={property.action.onClick}
            />
          </Tooltip>
        )}
      </div>

      {!!property.hint && (
        <div className="nxm-field-footer mt-2">
          <div className="nxm-field-messages">
            <Description className="text-body-sm">{property.hint}</Description>
          </div>
        </div>
      )}
    </Field>
  );
};
