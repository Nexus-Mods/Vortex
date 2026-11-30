import React, { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import { allCategories, hideTopLevelCategory } from "@/extensions/category_management/selectors";
import type { IState } from "@/types/IState";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { activeGameId } from "@/util/selectors";

import { CategoryMenu } from "../../components/category_menu/CategoryMenu";
import type { IModWithState } from "../../types/IModProps";
import { modAttributeActions } from "../../util/mod_attribute_actions/modAttributeActions";
import { modCategory } from "../../util/mod_category/modCategory";
import { modsSharedValue } from "../../util/mods_shared_value/modsSharedValue";
import { DETAILS_SECTION, MOD_SELECTION_PINNING_ID } from "../use_mod_actions/useModActions.hook";
import {
  type CategoryAssignedVia,
  useModsTableAnalytics,
} from "../use_mods_table_analytics/useModsTableAnalytics.hook";

/** What Assign category's pin is stored against, on the selected mods' bar. */
export const ASSIGN_CATEGORY = "Assign Category";

/** Where Assign category is offered: a row's menu, or the selected mods' menu and bar. */
type AssignCategoryVia = Exclude<CategoryAssignedVia, "properties">;

/** Whether the user pinned Assign category to the selected mods' bar. */
const isPinnedToBar = (state: IState) =>
  state.settings.toolbars?.[MOD_SELECTION_PINNING_ID]?.pinned?.[ASSIGN_CATEGORY] === true;

/**
 * Makes Assign category for some mods: their category to pick from the active game's
 * categories, in cascading menus, saved to every one of them as the Properties panel saves it.
 * The selected mods' has an id to pin it by on their bar, where it isn't pinned until the user
 * pins it; a row's pins are its own actions'. None while the game has no categories, unless
 * the user pinned it: then it stays on the bar, greyed out, as other pinned actions do.
 */
export const useAssignCategoryAction = () => {
  const { t } = useTranslation("mod_management");
  const dispatch = useDispatch();
  const gameId = useSelector(activeGameId);
  const categories = useSelector(allCategories);
  const hideTopLevel = useSelector(hideTopLevelCategory);
  const pinnedToBar = useSelector(isPinnedToBar);
  const analytics = useModsTableAnalytics();

  return useCallback(
    (mods: IModWithState[], via: AssignCategoryVia): IToolbarAction | undefined => {
      const isSelection = via === "selection";
      const hasCategories = Object.keys(categories).length > 0;
      if (mods.length === 0 || (!hasCategories && !(isSelection && pinnedToBar))) {
        return undefined;
      }

      const { value, isVarious } = modsSharedValue(mods, modCategory);

      return {
        ...(isSelection ? { id: ASSIGN_CATEGORY, pinned: false } : {}),
        label: t("modsTable::actions::assignCategory"),
        icon: "sell",
        section: DETAILS_SECTION,
        disabled: !hasCategories,
        panelRole: "menu",
        panel: ({ close, dismiss }) => (
          <CategoryMenu
            categories={categories}
            hideTopLevel={hideTopLevel}
            value={isVarious ? undefined : value}
            onClose={close}
            onPick={(categoryId) => {
              modAttributeActions(gameId, mods, "category", categoryId).forEach((action) =>
                dispatch(action),
              );
              analytics.onCategoryAssigned(via, mods.length);
            }}
            onSelect={dismiss}
          />
        ),
      };
    },
    [analytics, categories, dispatch, gameId, hideTopLevel, pinnedToBar, t],
  );
};
