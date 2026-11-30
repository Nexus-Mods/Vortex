import React, { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import { allCategories } from "@/extensions/category_management/selectors";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { activeGameId } from "@/util/selectors";

import { CategoryMenu } from "../../components/category_menu/CategoryMenu";
import type { IModWithState } from "../../types/IModProps";
import { modAttributeActions } from "../../util/mod_attribute_actions/modAttributeActions";
import { modCategory } from "../../util/mod_category/modCategory";
import { modsSharedValue } from "../../util/mods_shared_value/modsSharedValue";

/** What Assign category's pin is stored against, on the selected mods' bar. */
export const ASSIGN_CATEGORY = "Assign Category";

/** The Mods table menus' section for managing what's known about mods: a category, Properties. */
export const DETAILS_SECTION = "details";

/**
 * Makes Assign category for some mods: their category to pick from the active game's
 * categories, in cascading menus, saved to every one of them as the Properties panel saves it.
 * None while the game has no categories. A pinnable one has an id to pin it by, on the selected
 * mods' bar, where it isn't pinned until the user pins it.
 */
export const useAssignCategoryAction = () => {
  const { t } = useTranslation("mod_management");
  const dispatch = useDispatch();
  const gameId = useSelector(activeGameId);
  const categories = useSelector(allCategories);

  return useCallback(
    (mods: IModWithState[], { pinnable }: { pinnable: boolean }): IToolbarAction | undefined => {
      if (mods.length === 0 || Object.keys(categories).length === 0) {
        return undefined;
      }

      const { value, isVarious } = modsSharedValue(mods, modCategory);

      return {
        ...(pinnable ? { id: ASSIGN_CATEGORY, pinned: false } : {}),
        label: t("modsTable::actions::assignCategory"),
        icon: "sell",
        section: DETAILS_SECTION,
        panelRole: "menu",
        panel: ({ close, dismiss }) => (
          <CategoryMenu
            categories={categories}
            value={isVarious ? undefined : value}
            onClose={close}
            onPick={(categoryId) =>
              modAttributeActions(gameId, mods, "category", categoryId).forEach((action) =>
                dispatch(action),
              )
            }
            onSelect={dismiss}
          />
        ),
      };
    },
    [categories, dispatch, gameId, t],
  );
};
