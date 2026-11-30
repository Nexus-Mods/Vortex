import React, { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";

interface ICategoryMenuProps {
  /** The active game's categories. */
  categories: ICategoryDictionary;
  /** The category the mods share, "" for none; unset while they differ, which checks nothing. */
  value: string | undefined;
  /** Saves a pick to the mods: a category's id, or "" for none. */
  onPick: (categoryId: string) => void;
  /** A row was picked: puts away this menu and every one it was opened from. */
  onSelect: () => void;
  /** Puts away this menu alone, for one opened from another's row. */
  onClose?: () => void;
  /**
   * The side every submenu opens on, the right unless it says the left: the left for a menu
   * against the window's right edge, so deeper levels don't flip back over the ones before.
   */
  side?: "left" | "right";
}

interface ILevelProps extends Omit<ICategoryMenuProps, "categories"> {
  /** The categories under each, by its id, "" for the top level's. */
  childIds: Map<string, string[]>;
  categories: ICategoryDictionary;
  /** The category this level is the submenu of; unset for the top level. */
  parentId?: string;
}

/**
 * The categories under each category, in the order the user arranged them, "" holding the top
 * level's. One whose parent has gone is at the top level, so it can still be picked.
 */
const childrenOf = (categories: ICategoryDictionary): Map<string, string[]> => {
  const children = new Map<string, string[]>();
  Object.keys(categories)
    .sort((lhs, rhs) => categories[lhs].order - categories[rhs].order)
    .forEach((id) => {
      const parent = categories[id].parentCategory;
      const key = parent !== undefined && categories[parent] !== undefined ? parent : "";
      children.set(key, [...(children.get(key) ?? []), id]);
    });
  return children;
};

/** One level of the menu, each category with children opening the next as a submenu. */
const CategoryMenuLevel = ({
  categories,
  childIds,
  parentId,
  side,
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
    onClick: () => onPick(categoryId),
  });

  const row = (categoryId: string): IMenuAction => {
    const name = categories[categoryId].name;
    if (!childIds.has(categoryId)) {
      return pick(categoryId, name);
    }

    return {
      label: name,
      panelRole: "menu",
      panelSide: side,
      panel: ({ close, dismiss }) => (
        <CategoryMenuLevel
          categories={categories}
          childIds={childIds}
          parentId={categoryId}
          side={side}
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

  return (
    <PopoverMenu
      actions={[[first, ...(childIds.get(parentId ?? "") ?? []).map(row)]]}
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
 * by the category itself, as deep as the user nested them. The mods' category is checked.
 */
export const CategoryMenu = ({ categories, ...props }: ICategoryMenuProps) => {
  const childIds = useMemo(() => childrenOf(categories), [categories]);
  return <CategoryMenuLevel categories={categories} childIds={childIds} {...props} />;
};
