import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { byCategoryOrder } from "@/extensions/category_management/util/by_category_order/byCategoryOrder";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";

interface ICategoryMenuProps {
  /** The active game's categories. */
  categories: ICategoryDictionary;
  /** The category the mods share, "" for none; unset while they differ, which checks nothing. */
  value: string | undefined;
  /**
   * Whether the user hides the top-level categories, as the Interface setting says: each
   * top-level one with categories under it then shows them in its place, headed by itself.
   */
  hideTopLevel?: boolean;
  /**
   * Saves a pick to the mods: a category's id, or "" for none. Not called for the category the
   * mods already share, as there's nothing to save.
   */
  onPick: (categoryId: string) => void;
  /** A row was picked: puts away this menu and every one it was opened from. */
  onSelect: () => void;
  /** Puts away this menu alone, for one opened from another's row. */
  onClose?: () => void;
}

interface ILevelProps extends ICategoryMenuProps {
  /** The categories under each, by its id, "" for the top level's. */
  childIds: Map<string, string[]>;
  /** The category this level is the submenu of; unset for the top level. */
  parentId?: string;
}

/**
 * Whether following a category's parents leads back to it: it's its own parent, or one of a loop
 * (A → B → A), as an extension's `setCategory` or older saved categories can leave it.
 */
const isInParentLoop = (categories: ICategoryDictionary, id: string): boolean => {
  const visited = new Set<string>();
  let parent = categories[id].parentCategory;
  while (parent !== undefined && categories[parent] !== undefined && !visited.has(parent)) {
    if (parent === id) {
      return true;
    }
    visited.add(parent);
    parent = categories[parent].parentCategory;
  }
  return false;
};

/**
 * The categories under each category, in the order the user arranged them, "" holding the top
 * level's. One whose parent has gone, or one of a loop of parents, is at the top level, as
 * nothing would reach it from there otherwise, so it can still be picked.
 */
const childrenOf = (categories: ICategoryDictionary): Map<string, string[]> => {
  const children = new Map<string, string[]>();
  Object.keys(categories)
    .sort(byCategoryOrder(categories))
    .forEach((id) => {
      const parent = categories[id].parentCategory;
      const key =
        parent !== undefined && categories[parent] !== undefined && !isInParentLoop(categories, id)
          ? parent
          : "";
      children.set(key, [...(children.get(key) ?? []), id]);
    });
  return children;
};

/** One level of the menu, each category with children opening the next as a submenu. */
const CategoryMenuLevel = ({
  categories,
  childIds,
  hideTopLevel,
  parentId,
  value,
  onClose,
  onPick,
  onSelect,
}: ILevelProps) => {
  const { t } = useTranslation("mod_management");

  // One of a choice: checked while it's the mods' category, keeping the check's room otherwise.
  const pick = (categoryId: string, label: string): IMenuAction => ({
    label,
    checked: value === categoryId,
    onClick: () => {
      if (value !== categoryId) {
        onPick(categoryId);
      }
    },
  });

  const row = (categoryId: string): IMenuAction => {
    const name = categories[categoryId].name;
    if (!childIds.has(categoryId)) {
      return pick(categoryId, name);
    }

    return {
      label: name,
      panelRole: "menu",
      panel: ({ close, dismiss }) => (
        <CategoryMenuLevel
          categories={categories}
          childIds={childIds}
          parentId={categoryId}
          value={value}
          onClose={close}
          onPick={onPick}
          onSelect={dismiss}
        />
      ),
    };
  };

  // A submenu's own category comes first, as its row opens the submenu rather than picking it.
  const first =
    parentId === undefined
      ? pick("", t("modsTable::categoryMenu::none"))
      : pick(parentId, categories[parentId].name);

  const levelIds = childIds.get(parentId ?? "") ?? [];
  // Hidden, a top-level category gives its place to what's under it, headed by itself, as the
  // submenu it would have opened lists them.
  const rows =
    hideTopLevel && parentId === undefined
      ? levelIds.flatMap((id) =>
          childIds.has(id)
            ? [pick(id, categories[id].name), ...(childIds.get(id) ?? []).map(row)]
            : [row(id)],
        )
      : levelIds.map(row);

  return (
    <PopoverMenu
      actions={[[first, ...rows]]}
      label={
        parentId === undefined ? t("modsTable::actions::assignCategory") : categories[parentId].name
      }
      onClose={onClose}
      onSelect={onSelect}
    />
  );
};

/**
 * The active game's categories to pick one for some mods from, as cascading menus: No category,
 * then the top-level categories, any with categories under it opening those as a submenu headed
 * by the category itself, as deep as the user nested them. The mods' category is checked, and
 * picking it again saves nothing. Where the user hides the top level, its categories' own rows
 * take their place.
 */
export const CategoryMenu = ({ categories, ...props }: ICategoryMenuProps) => {
  const childIds = useMemo(() => childrenOf(categories), [categories]);
  return <CategoryMenuLevel categories={categories} childIds={childIds} {...props} />;
};
