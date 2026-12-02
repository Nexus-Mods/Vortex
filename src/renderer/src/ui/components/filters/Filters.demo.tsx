/**
 * Filters Demo Component
 * Demonstrates multi-select filter menus: rows with counts, a long list that scrolls inside
 * FilterScrollArea, a static option above the scrolling list, and a box that filters the choices.
 */

import React, { type ComponentProps, useRef, useState } from "react";

import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import { Popover } from "@/ui/components/popover/Popover";
import {
  type IPopoverMenuHandle,
  PopoverMenu,
} from "@/ui/components/popover/popover_menu/PopoverMenu";
import type { IMenuAction } from "@/ui/components/popover/popover_menu/PopoverMenu.types";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { popoverPanelClass } from "@/ui/components/popover/popoverPanelClass";
import { Typography } from "@/ui/components/typography/Typography";

import { FilterChips, type IFilterChipsItem } from "./filter_chips/FilterChips";
import { FilterMenu, type IFilterMenuItem } from "./filter_menu/FilterMenu";
import { FilterNoMatches } from "./filter_no_matches/FilterNoMatches";
import { FilterScrollArea } from "./filter_scroll_area/FilterScrollArea";
import { FilterSearch } from "./filter_search/FilterSearch";
import { FilterReset } from "./FilterReset";
import { SearchChip } from "./search_chip/SearchChip";

/** A filter's choice, as the backend will send it. */
interface IDemoChoice {
  /** Its row's text. */
  label: string;
  /** How many mods it has; unset, as before the backend sends counts. */
  count?: number;
}

const statuses: IDemoChoice[] = [
  { label: "Installed", count: 123 },
  { label: "Downloaded", count: 206 },
  { label: "In download history" },
];

const categories: IDemoChoice[] = [
  "Alchemy",
  "Animation",
  "Armour - Shields",
  "Audio",
  "Body, Face, and Hair",
  "Bug fixes",
  "Buildings",
  "Cheats and God items",
  "Clothing and Accessories",
  "Collectables, Treasure Hunts, and Puzzles",
  "Combat",
  "Companions",
  "Crafting",
  "Creatures and Mounts",
  "Dungeons",
  "Environmental",
  "Gameplay",
  "Guilds/Factions",
  "Immersion",
  "Items and Objects - Player",
  "Lighting",
  "Locations - New",
  "Magic - Gameplay",
  "Modders Resources",
  "Models and Textures",
  "Overhauls",
  "Patches",
  "Quests and Adventures",
  "Skills and Leveling",
  "User Interface",
  "Utilities",
  "Visuals and Graphics",
  "Weapons",
].map((label, index) => ({ label, count: ((index + 3) * 7919) % 50000 }));

const hideTranslations: IDemoChoice[] = [{ label: "Hide translations", count: 11548 }];

const languages: IDemoChoice[] = [
  { label: "Arabic", count: 1 },
  { label: "Chinese (Simplified)", count: 3120 },
  { label: "Czech", count: 118 },
  { label: "Dutch", count: 10 },
  { label: "English", count: 49937 },
  { label: "French", count: 1619 },
  { label: "German", count: 1307 },
  { label: "Hindi", count: 1 },
  { label: "Hungarian", count: 20 },
  { label: "Italian", count: 876 },
  { label: "Japanese", count: 208 },
  { label: "Korean", count: 953 },
  { label: "Polish", count: 241 },
  { label: "Portuguese (Brazil)", count: 7 },
  { label: "Portuguese (Portugal)", count: 761 },
  { label: "Russian", count: 3483 },
  { label: "Spanish", count: 2210 },
  { label: "Swedish", count: 64 },
  { label: "Turkish", count: 192 },
  { label: "Ukrainian", count: 488 },
];

const TAG_WORDS = [
  "Armour",
  "Combat",
  "Compatible",
  "Dungeon",
  "Female",
  "Followers",
  "Immersion",
  "Lore-friendly",
  "Magic",
  "Male",
  "Overhaul",
  "Patch",
  "Quest",
  "Retexture",
  "Survival",
  "Textures",
  "UI",
  "VR",
  "Weapons",
  "Weather",
];

/** As many made-up tags as a big game has, to see how the menu copes with a list this long. */
const tags: IDemoChoice[] = [
  { label: "Anniversary Update Compatible", count: 1619 },
  { label: "Bodyslide, OutfitStudio, and TexBlend Presets", count: 2700 },
  { label: "Broken in Next-Gen Update", count: 201 },
  { label: "Companion/Follower Friendly", count: 208 },
  ...Array.from({ length: 2996 }, (_, index) => ({
    label: [
      TAG_WORDS[index % TAG_WORDS.length],
      TAG_WORDS[(index * 7 + 3) % TAG_WORDS.length],
      index + 1,
    ].join(" "),
    count: (index * 7919) % 50000,
  })),
];

interface IDemoActionOptions {
  /** The choice the row is for. */
  choice: IDemoChoice;
  /** Shows its checkbox only while hovered or ticked. */
  showsBoxOnHover?: boolean;
}

interface IToggleOptions {
  /** The choices on. */
  list: string[];
  /** The choice to turn on or off. */
  choice: string;
}

/** The list with the choice added, or taken out if it's there. */
const toggle = ({ list, choice }: IToggleOptions) =>
  list.includes(choice) ? list.filter((each) => each !== choice) : [...list, choice];

/**
 * A multi-select filter menu: its choices, scrolling when they're long, and a reset while any is
 * ticked. What was ticked when it opened sits in a group at the top; what's ticked while it's open
 * stays where it is until it opens again, so rows don't move under the pointer. Static choices sit
 * above the scrolling list, outside it, and keep their place. A searchable one has a box above
 * them all that narrows the scrolling choices to those matching what's typed. Below the ones on
 * when it opened, a row shows its checkbox only while hovered or ticked. Given excluded
 * choices, each row includes as it's clicked and has a toggle beside it that excludes instead.
 */
const DemoFilterMenu = ({
  label,
  isSearchable,
  staticChoices,
  choices,
  ticked,
  onChange,
  excluded,
  onExcludedChange,
  onClose,
  onSelect,
}: {
  /** The filter's name, which names its menu. */
  label: string;
  /** Gives it a search above its choices. */
  isSearchable?: boolean;
  /** Choices above the scrolling list that keep their place, such as Hide translations. */
  staticChoices?: IDemoChoice[];
  /** Its choices. */
  choices: IDemoChoice[];
  /** The choices ticked, or included. */
  ticked: string[];
  /** Takes the choices ticked after one's toggled. */
  onChange: (ticked: string[]) => void;
  /** The choices excluded, which gives its rows exclude toggles. */
  excluded?: string[];
  /** Takes the choices excluded after one's toggled. */
  onExcludedChange?: (excluded: string[]) => void;
  /** Goes back to the Filter menu. */
  onClose: () => void;
  /** Dismisses the menu and the Filter menu behind it. */
  onSelect: () => void;
}) => {
  const [activeOnOpen] = useState(() => [...ticked, ...(excluded ?? [])]);
  const [query, setQuery] = useState("");
  const menuHandleRef = useRef<IPopoverMenuHandle>(null);

  const matching = choices.filter((choice) =>
    choice.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const toAction = ({ choice, showsBoxOnHover }: IDemoActionOptions): IMenuAction => ({
    id: choice.label,
    label: choice.label,
    showsBoxOnHover,
    count: choice.count,
    selected: ticked.includes(choice.label),
    onClick: () => {
      onChange(toggle({ list: ticked, choice: choice.label }));
      onExcludedChange?.((excluded ?? []).filter((each) => each !== choice.label));
    },
    exclude:
      excluded && onExcludedChange
        ? {
            excluded: excluded.includes(choice.label),
            label: `Exclude ${choice.label}`,
            onToggle: () => {
              onExcludedChange(toggle({ list: excluded, choice: choice.label }));
              onChange(ticked.filter((each) => each !== choice.label));
            },
          }
        : undefined,
  });

  return (
    <>
      {isSearchable && (
        <>
          <FilterSearch
            label={`Filter ${label.toLowerCase()}`}
            menuHandleRef={menuHandleRef}
            placeholder="Type to filter…"
            value={query}
            onChange={setQuery}
          />

          <DropdownDivider />
        </>
      )}

      <PopoverMenu
        actions={[
          (staticChoices ?? []).map((choice) => toAction({ choice })),
          matching
            .filter((choice) => activeOnOpen.includes(choice.label))
            .map((choice) => toAction({ choice })),
          matching
            .filter((choice) => !activeOnOpen.includes(choice.label))
            .map((choice) => toAction({ choice, showsBoxOnHover: true })),
        ]}
        autoFocus={!isSearchable}
        handleRef={menuHandleRef}
        groupWrapper={{ from: 1, Wrapper: FilterScrollArea }}
        label={label}
        onClose={onClose}
        onSelect={onSelect}
      />

      {!matching.length && <FilterNoMatches label="No matches" />}

      {ticked.length + (excluded?.length ?? 0) > 0 && (
        <FilterReset
          label={`Reset ${label.toLowerCase()} to default`}
          onReset={() => {
            onChange([]);
            onExcludedChange?.([]);
          }}
        />
      )}
    </>
  );
};

interface IDemoFilter {
  /** Its row in the Filter menu. */
  item: Omit<IFilterMenuItem, "panel">;
  /** Its menu of choices. */
  menu: Omit<ComponentProps<typeof DemoFilterMenu>, "onClose" | "onSelect">;
  /** What its chip calls several of its choices, as "3 category types". */
  several: string;
}

/** A filter's row in the Filter menu, opening its DemoFilterMenu as a submenu. */
const demoFilterItem = ({ item, menu }: Omit<IDemoFilter, "several">): IFilterMenuItem => ({
  ...item,
  panel: ({ close, dismiss }) => <DemoFilterMenu {...menu} onClose={close} onSelect={dismiss} />,
});

/**
 * A filter's chip while any of its choices is on: the choice's name when there's one, or how many,
 * as "3 category types", when there are several. Its × turns them all off.
 */
const demoFilterChip = ({ item, menu, several }: IDemoFilter): IFilterChipsItem[] => {
  const on = [...menu.ticked, ...(menu.excluded ?? [])];

  if (!on.length) {
    return [];
  }

  return [
    {
      id: item.id,
      name: item.label,
      icon: item.icon,
      label: on.length === 1 ? on[0] : `${on.length} ${several}`,
      removeLabel: `Clear ${item.label.toLowerCase()}`,
      panelSize: item.panelSize,
      panel: demoFilterItem({ item, menu }).panel,
      onRemove: () => {
        menu.onChange([]);
        menu.onExcludedChange?.([]);
      },
    },
  ];
};

/**
 * A filter button as Browse has it, opening the Filter menu with a row for each filter, which opens
 * its choices as a submenu: ← goes back to the Filter menu, and a choice that ends things puts both
 * away.
 */
const DemoFilterButton = ({
  items,
}: {
  /** The filters, each a row in the Filter menu. */
  items: IFilterMenuItem[];
}) => (
  <Popover>
    <PopoverButton appearance="subdued" brand="neutral" leftIcon="filter_list" />

    <PopoverPanel className={popoverPanelClass({ role: "menu", size: "md" })}>
      {({ close }) => (
        <FilterMenu
          comingSoon="More filters coming soon…"
          items={items}
          label="Filters"
          onSelect={close}
        />
      )}
    </PopoverPanel>
  </Popover>
);

export const FiltersDemo = () => {
  const [tickedStatuses, setTickedStatuses] = useState<string[]>([]);
  const [tickedCategories, setTickedCategories] = useState<string[]>([]);
  const [tickedLanguages, setTickedLanguages] = useState<string[]>([]);
  const [tickedTags, setTickedTags] = useState<string[]>([]);
  const [excludedTags, setExcludedTags] = useState<string[]>([]);
  const [searchTerm, setSearchTerm] = useState("Stardew Valley Expanded");

  const filters: IDemoFilter[] = [
    {
      item: { id: "status", label: "Status", icon: "install_desktop" },
      menu: {
        choices: statuses,
        label: "Status",
        ticked: tickedStatuses,
        onChange: setTickedStatuses,
      },
      several: "status types",
    },
    {
      item: { id: "category", label: "Category", icon: "list" },
      menu: {
        choices: categories,
        isSearchable: true,
        label: "Category",
        ticked: tickedCategories,
        onChange: setTickedCategories,
      },
      several: "category types",
    },
    {
      item: { id: "language", label: "Language", icon: "translate" },
      menu: {
        choices: languages,
        isSearchable: true,
        label: "Language",
        staticChoices: hideTranslations,
        ticked: tickedLanguages,
        onChange: setTickedLanguages,
      },
      several: "languages",
    },
    {
      item: { id: "tags", label: "Tags", icon: "label", panelSize: "lg" },
      menu: {
        choices: tags,
        excluded: excludedTags,
        isSearchable: true,
        label: "Tags",
        ticked: tickedTags,
        onChange: setTickedTags,
        onExcludedChange: setExcludedTags,
      },
      several: "tags",
    },
  ];

  const items = filters.map(demoFilterItem);
  const chips = filters.flatMap(demoFilterChip);

  return (
    <div className="space-y-8">
      <div className="rounded-sm bg-surface-mid p-4">
        <Typography as="h2" typographyType="heading-sm">
          Filters
        </Typography>

        <Typography appearance="subdued">
          The Filter menu as Browse will have it, each filter opening its choices as a submenu.
          Choices are PopoverMenu checkbox rows, with a count where there is one. A long list
          scrolls inside FilterScrollArea, faded at its edges, and only the rows in view are
          rendered. FilterSearch narrows a long list, and FilterNoMatches says when nothing matches.
          Ticks are kept when a menu closes, and what&apos;s on moves to a group at the top the next
          time it opens; below that, a row shows its checkbox only while hovered.
        </Typography>
      </div>

      <div className="space-y-4">
        <Typography as="h3" typographyType="heading-xs">
          Filter menu
        </Typography>

        <Typography
          appearance="subdued"
          as="ul"
          className="list-inside list-disc space-y-1"
          typographyType="body-sm"
        >
          <li>Status: a short list that fits, with no search; one choice has no count.</li>

          <li>Category: a long list with a search, scrolling with its edges faded.</li>

          <li>Language: Hide translations, a static choice, stays above the list as it scrolls.</li>

          <li>
            Chips: one for each filter that&apos;s on, beside the button. Drag the box&apos;s corner
            to narrow it, and those that don&apos;t fit collapse into &ldquo;+N more&rdquo;, which
            opens a menu of them.
          </li>

          <li>
            Search: SearchChip leads the chips and always shows. A long term is cut off at about
            80px. On a page, clicking it reopens the search with the term in it; here it does
            nothing. Its &times; clears the search.
          </li>

          <li>
            Tags: 3,000 of them, in the lg dropdown. Clicking a row includes its tag; the &minus;
            beside it excludes it instead. Long names wrap onto a second line.
          </li>
        </Typography>

        <div className="flex w-160 max-w-full min-w-40 resize-x items-center gap-x-2 overflow-hidden rounded-sm border border-stroke-weak p-2">
          <DemoFilterButton items={items} />

          <FilterChips
            chips={chips}
            leading={
              !!searchTerm && (
                <SearchChip
                  editLabel={`Edit search: ${searchTerm}`}
                  removeLabel="Clear search"
                  term={searchTerm}
                  onEdit={() => undefined}
                  onRemove={() => setSearchTerm("")}
                />
              )
            }
            leadingKey={searchTerm}
            moreLabel={(count) => `+${count} more`}
            moreMenuLabel="More filters"
            moreRemoveLabel={(count) => `Clear ${count} more filters`}
            onRemoveMany={(ids) =>
              chips.filter((chip) => ids.includes(chip.id)).forEach((chip) => chip.onRemove())
            }
          />
        </div>
      </div>
    </div>
  );
};
