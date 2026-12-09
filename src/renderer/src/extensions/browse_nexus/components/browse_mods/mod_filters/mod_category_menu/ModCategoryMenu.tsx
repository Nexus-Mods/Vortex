import React, { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { ModCategory } from "@/extensions/nexus_integration/queries/mod_categories/modCategories.query";
import {
  FilterChoicesMenu,
  type IFilterChoice,
  type IFilterChoicesReset,
} from "@/ui/components/filters/filter_choices_menu/FilterChoicesMenu";
import type { IFilterLoadStatus } from "@/ui/components/filters/filter_load_status/FilterLoadStatus";
import {
  GONE_CHOICE,
  useGoneChoice,
} from "@/ui/components/filters/use_gone_choice/useGoneChoice.hook";

import type { IModCategories } from "../../../../hooks/use_mod_search/useModSearch.hook";
import { MAX_CATEGORIES } from "../../../../util/mod_filters/category/category";
import {
  categoriesOverLimit,
  tickedCategoryIds,
  toggleCategory,
} from "../../../../util/mod_filters/category/category_ticks/categoryTicks";

interface IModCategoryMenuProps {
  /** The game's categories, as they load. */
  categories: IModCategories;
  /** The names ticked, each covering the categories under it. */
  names: string[];
  /** Takes the names ticked after a category's toggled. */
  onChange: (names: string[]) => void;
  /** Puts the filter back as the view has it, and what that says; offered while it differs. */
  reset?: IFilterChoicesReset;
  /** Goes back to the menu this one opened from, for a submenu. */
  onClose?: () => void;
  /** Dismisses the menu. */
  onSelect: () => void;
}

/** A category row's test id. */
const rowTestId = (id: string) => `browse-mods-category-${id}`;

/** What stands for a ticked name the game's categories don't have, apart from any category's id. */
const GONE_PREFIX = "name:";

/** Whether a ticked id stands for a name the game's categories don't have. */
const isGoneId = (id: string) => id.startsWith(GONE_PREFIX);

/**
 * The game's categories as choices, each heading those under it; one whose parent isn't listed is
 * top level, as is one in a loop of parents, so each shows once. Where the game's own top level is
 * the only one, what's under it takes its place: ticking it would match every mod.
 */
const choiceTree = (list: ModCategory[]): IFilterChoice[] => {
  const ids = new Set(list.map(({ id }) => id));
  const byParent = Map.groupBy(list, ({ parent_id }) => {
    if (!parent_id || !ids.has(parent_id)) {
      return "";
    }

    return parent_id;
  });
  const seen = new Set<string>();
  const node = ({ id, name }: ModCategory): IFilterChoice => {
    seen.add(id);
    const children = (byParent.get(id) ?? []).filter((child) => !seen.has(child.id)).map(node);
    return { id, label: name, testId: rowTestId(id), ...(!!children.length && { children }) };
  };
  const top = byParent.get("") ?? [];
  const isSoleTop = top.length === 1 && byParent.has(top[0].id);

  if (isSoleTop) {
    seen.add(top[0].id);
  }

  const tree = (isSoleTop ? (byParent.get(top[0].id) ?? []) : top).map(node);
  const looped = list.flatMap((each) => {
    if (seen.has(each.id)) {
      return [];
    }

    return [node(each)];
  });

  return [...tree, ...looped];
};

/** Choices, and those of them to turn off, saying why. */
interface IWithDisabledOptions {
  /** The choices, each with those under it. */
  choices: IFilterChoice[];
  /** The ids of those to turn off, however deep. */
  ids: Set<string>;
  /** Why they're off, for their tooltip. */
  reason: string;
}

/** The choices with those given turned off, however deep, each saying why. */
const withDisabled = ({ choices, ids, reason }: IWithDisabledOptions): IFilterChoice[] =>
  choices.map((choice) => ({
    ...choice,
    ...(ids.has(choice.id) && { disabledReason: reason }),
    ...(choice.children && {
      children: withDisabled({ choices: choice.children, ids, reason }),
    }),
  }));

/**
 * The categories' rows, ticks and load status, which take what's ticked as they mount: the menu
 * mounts them again once the categories come, to put what's ticked at the top.
 */
const CategoryChoices = ({
  categories,
  names,
  onChange,
  reset,
  onClose,
  onSelect,
}: IModCategoryMenuProps) => {
  const { t } = useTranslation();

  const overLimit = useMemo(
    () => categoriesOverLimit({ categories: categories.list, names, limit: MAX_CATEGORIES }),
    [categories.list, names],
  );
  const choices = useMemo(
    () =>
      withDisabled({
        choices: choiceTree(categories.list),
        ids: overLimit,
        reason: t("Browse can search at most {{max}} categories at once", { max: MAX_CATEGORIES }),
      }),
    [categories.list, overLimit, t],
  );
  const known = useMemo(() => new Set(categories.list.map(({ name }) => name)), [categories.list]);
  const tickedIds = useMemo(
    () => tickedCategoryIds({ categories: categories.list, names }),
    [categories.list, names],
  );
  const namedIds = useMemo(
    () => new Set(categories.list.filter(({ name }) => names.includes(name)).map(({ id }) => id)),
    [categories.list, names],
  );
  const goneIds =
    categories.status === "success"
      ? names.filter((name) => !known.has(name)).map((name) => `${GONE_PREFIX}${name}`)
      : [];
  const {
    gone,
    ticked,
    onChange: onTickedChange,
  } = useGoneChoice({
    ticked: [...tickedIds, ...goneIds],
    isGone: isGoneId,
    label: t("Unknown category"),
    testId: rowTestId(GONE_CHOICE),
    onChange: (next) => {
      const nextIds = next.filter((id) => !isGoneId(id));
      const id =
        nextIds.find((each) => !tickedIds.includes(each)) ??
        tickedIds.find((each) => !nextIds.includes(each));
      const kept = names.filter((name) => known.has(name));
      const stillGone = next.filter(isGoneId).map((each) => each.slice(GONE_PREFIX.length));
      let toggled = kept;

      if (id) {
        toggled = toggleCategory({ categories: categories.list, names: kept, id });
      }

      onChange([...toggled, ...stillGone]);
    },
  });

  const loadStatus: IFilterLoadStatus | undefined = {
    pending: { status: "loading" as const, label: t("Loading categories...") },
    error: { status: "error" as const, label: t("Categories couldn't be loaded") },
    success: undefined,
  }[categories.status];

  return (
    <FilterChoicesMenu
      choices={[...choices, ...gone.map(({ count: _count, ...row }) => row)]}
      emptyLabel={t("This game has no categories")}
      loadStatus={loadStatus}
      label={t("Category")}
      pinned={ticked.filter((id) => id === GONE_CHOICE || namedIds.has(id))}
      reset={reset}
      search={{
        label: t("Search categories"),
        placeholder: t("Search categories"),
        noMatchesLabel: t("No categories match"),
        readOnly: categories.status !== "success",
      }}
      ticked={ticked}
      onChange={onTickedChange}
      onClose={onClose}
      onSelect={onSelect}
    />
  );
};

/**
 * The category filter's choices: the game's categories as nested menus, as deep as the website
 * nests them, each parent heading its own submenu as a choice, with a search; a sole top level
 * leaves itself out. Ticking one ticks everything under it; unticking one under a ticked category
 * unticks that one too, leaving the rest under it ticked. A row whose toggle would leave more
 * names than a search takes, an untick under a ticked parent included, is off, saying why in a
 * tooltip. Then one row for any ticked the game no longer has, as the website renamed or removed them,
 * which unticks them all. Opening it, from the Filter menu or the chip, is what asks for the
 * categories; until they come it says they're loading, with a spinner, or that they couldn't be,
 * and the search can't be typed in, though it keeps focus.
 */
export const ModCategoryMenu = (props: IModCategoryMenuProps) => {
  const { status, load } = props.categories;

  useEffect(load, [load]);

  return (
    <div className="contents" data-state={status} data-testid="browse-mods-category-menu">
      <CategoryChoices key={status} {...props} />
    </div>
  );
};
