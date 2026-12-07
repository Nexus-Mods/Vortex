import React, { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { useDispatch, useSelector } from "react-redux";

import { allCategories } from "@/extensions/category_management/selectors";
import { hidesSoleTopLevel } from "@/extensions/category_management/util/category_choices/categoryChoices";
import type { IState } from "@/types/IState";
import type { IToolbarAction } from "@/ui/components/toolbar/ToolbarGroup";
import { activeGameId } from "@/util/selectors";

import { CategoryMenu } from "../../components/category_menu/CategoryMenu";
import type { IModWithState } from "../../types/IModProps";
import { modAttributeActions } from "../../util/mod_attribute_actions/modAttributeActions";
import { modCategory } from "../../util/mod_category/modCategory";
import { modsSharedValue } from "../../util/mods_shared_value/modsSharedValue";
import {
  DETAILS_SECTION,
  MOD_ROW_PINNING_ID,
  MOD_SELECTION_PINNING_ID,
} from "../use_mod_actions/useModActions.hook";
import {
  type CategoryAssignedVia,
  useModsTableAnalytics,
} from "../use_mods_table_analytics/useModsTableAnalytics.hook";

/** What Assign category's pin is stored against, on the rows and on the selected mods' bar. */
export const ASSIGN_CATEGORY = "Assign Category";

/** Where Assign category is offered: a row's menus and pin, or the selected mods' menu and bar. */
type AssignCategoryVia = Exclude<CategoryAssignedVia, "properties">;

/** Whether the user pinned Assign category where these pins are kept. */
const isPinnedIn = (state: IState, pinningId: string) =>
  state.settings.toolbars?.[pinningId]?.pinned?.[ASSIGN_CATEGORY] === true;

/** Whether the user pinned Assign category to the rows, where it's a button on every row. */
export const isAssignCategoryPinnedToRows = (state: IState) =>
  isPinnedIn(state, MOD_ROW_PINNING_ID);

/** Whether the user pinned Assign category to the selected mods' bar. */
const isPinnedToBar = (state: IState) => isPinnedIn(state, MOD_SELECTION_PINNING_ID);

/**
 * Makes Assign category for some mods: their category to pick from the active game's
 * categories, in cascading menus, saved to every one of them as the Properties panel saves it.
 * Both have an id to pin it by, the selected mods' on their bar and a row's on every row, and
 * neither is pinned until the user pins it. None while the game has no categories, unless the
 * user pinned it there: then it stays, greyed out, as other pinned actions do.
 */
export const useAssignCategoryAction = () => {
  const { t } = useTranslation("mod_management");
  const dispatch = useDispatch();
  const gameId = useSelector(activeGameId);
  const categories = useSelector(allCategories);
  const hideTopLevel = useSelector(hidesSoleTopLevel);
  const pinnedToBar = useSelector(isPinnedToBar);
  const pinnedToRows = useSelector(isAssignCategoryPinnedToRows);
  const analytics = useModsTableAnalytics();

  return useCallback(
    (mods: IModWithState[], via: AssignCategoryVia): IToolbarAction | undefined => {
      const isSelection = via === "selection";
      const hasCategories = Object.keys(categories).length > 0;
      const isPinned = isSelection ? pinnedToBar : pinnedToRows;
      if (mods.length === 0 || (!hasCategories && !isPinned)) {
        return undefined;
      }

      const { value, isVarious } = modsSharedValue(mods, modCategory);

      return {
        id: ASSIGN_CATEGORY,
        pinned: false,
        label: t("modsTable::actions::assignCategory"),
        icon: "label",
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
    [analytics, categories, dispatch, gameId, hideTopLevel, pinnedToBar, pinnedToRows, t],
  );
};
