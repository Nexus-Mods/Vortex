/**
 * Filters Demo Component
 * Demonstrates multi-select filter menus: rows with counts, a long list that scrolls inside
 * FilterScrollArea, a static option above the scrolling list, and a box that filters the choices.
 */

import React, { useState } from "react";

import { DropdownDivider } from "@/ui/components/dropdown/DropdownDivider";
import { Popover } from "@/ui/components/popover/Popover";
import { PopoverMenu } from "@/ui/components/popover/popover_menu/PopoverMenu";
import { PopoverButton } from "@/ui/components/popover/PopoverButton";
import { PopoverPanel } from "@/ui/components/popover/PopoverPanel";
import { Typography } from "@/ui/components/typography/Typography";

import { FilterScrollArea } from "./filter_scroll_area/FilterScrollArea";
import { FilterSearch } from "./filter_search/FilterSearch";
import { FilterReset } from "./FilterReset";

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
const tags: IDemoChoice[] = Array.from({ length: 3000 }, (_, index) => ({
  label: `${TAG_WORDS[index % TAG_WORDS.length]} ${TAG_WORDS[(index * 7 + 3) % TAG_WORDS.length]} ${index + 1}`,
  count: (index * 7919) % 50000,
}));

/**
 * A multi-select filter menu: its choices, scrolling when they're long, and a reset while any is
 * ticked. What was ticked when it opened sits in a group at the top; what's ticked while it's open
 * stays where it is until it opens again, so rows don't move under the pointer. Static choices sit
 * above the scrolling list, outside it, and keep their place. A searchable one has a box above
 * them all that narrows the scrolling choices to those matching what's typed.
 */
const DemoFilterMenu = ({
  label,
  isSearchable,
  staticChoices,
  choices,
  ticked,
  onChange,
  onSelect,
}: {
  label: string;
  isSearchable?: boolean;
  staticChoices?: IDemoChoice[];
  choices: IDemoChoice[];
  ticked: string[];
  onChange: (ticked: string[]) => void;
  onSelect: () => void;
}) => {
  const [tickedOnOpen] = useState(ticked);
  const [query, setQuery] = useState("");

  const matching = choices.filter((choice) =>
    choice.label.toLowerCase().includes(query.trim().toLowerCase()),
  );

  const toAction = (choice: IDemoChoice) => ({
    label: choice.label,
    count: choice.count,
    selected: ticked.includes(choice.label),
    onClick: () =>
      onChange(
        ticked.includes(choice.label)
          ? ticked.filter((each) => each !== choice.label)
          : [...ticked, choice.label],
      ),
  });

  return (
    <>
      {isSearchable && (
        <>
          <FilterSearch
            label={`Filter ${label.toLowerCase()}`}
            placeholder="Type to filter…"
            value={query}
            onChange={setQuery}
          />

          <DropdownDivider />
        </>
      )}

      <PopoverMenu
        actions={[
          (staticChoices ?? []).map(toAction),
          matching.filter((choice) => tickedOnOpen.includes(choice.label)).map(toAction),
          matching.filter((choice) => !tickedOnOpen.includes(choice.label)).map(toAction),
        ]}
        autoFocus={!isSearchable}
        groupWrapper={{ from: 1, Wrapper: FilterScrollArea }}
        label={label}
        onSelect={onSelect}
      />

      {matching.length === 0 && (
        <Typography appearance="subdued" className="mx-1 px-1.5 py-2" typographyType="body-sm">
          No {label.toLowerCase()} match &ldquo;{query.trim()}&rdquo;
        </Typography>
      )}

      {ticked.length > 0 && (
        <FilterReset
          label={`Reset ${label.toLowerCase()} to default`}
          onReset={() => onChange([])}
        />
      )}
    </>
  );
};

export const FiltersDemo = () => {
  const [tickedStatuses, setTickedStatuses] = useState<string[]>([]);
  const [tickedCategories, setTickedCategories] = useState<string[]>([]);
  const [tickedLanguages, setTickedLanguages] = useState<string[]>([]);
  const [tickedTags, setTickedTags] = useState<string[]>([]);

  return (
    <div className="space-y-8">
      <div className="rounded-sm bg-surface-mid p-4">
        <Typography as="h2" typographyType="heading-sm">
          Filters
        </Typography>

        <Typography appearance="subdued">
          Multi-select filter menus, built from PopoverMenu checkbox rows. A row can show a count of
          what it matches, formatted for the user&apos;s language, and shows none when it has no
          count. Wrap a long list in FilterScrollArea to keep it to a height, fading its edges while
          there&apos;s more to scroll to. Ticks are kept when a menu closes, and what&apos;s ticked
          moves to a group at the top the next time it opens.
        </Typography>
      </div>

      <div className="space-y-4">
        <Typography as="h3" typographyType="heading-xs">
          A short list, with counts
        </Typography>

        <Typography appearance="subdued" typographyType="body-sm">
          Status fits, so FilterScrollArea leaves it unfaded. In download history has no count.
        </Typography>

        <Popover>
          <PopoverButton appearance="subdued" brand="neutral" leftIcon="toggle_on" />

          <PopoverPanel className="nxm-popover-panel-dropdown">
            {({ close }) => (
              <DemoFilterMenu
                choices={statuses}
                label="Status"
                ticked={tickedStatuses}
                onChange={setTickedStatuses}
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>
      </div>

      <div className="space-y-4">
        <Typography as="h3" typographyType="heading-xs">
          A long list that scrolls
        </Typography>

        <Typography appearance="subdued" typographyType="body-sm">
          Category is too long to fit, so it scrolls with its bottom edge faded, and its top edge
          once scrolled. Arrowing through the rows keeps the focused one clear of the fades.
        </Typography>

        <Popover>
          <PopoverButton appearance="subdued" brand="neutral" leftIcon="list" />

          <PopoverPanel className="nxm-popover-panel-dropdown">
            {({ close }) => (
              <DemoFilterMenu
                choices={categories}
                isSearchable
                label="Category"
                ticked={tickedCategories}
                onChange={setTickedCategories}
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>
      </div>

      <div className="space-y-4">
        <Typography as="h3" typographyType="heading-xs">
          A static option above a long list
        </Typography>

        <Typography appearance="subdued" typographyType="body-sm">
          Hide translations sits above the languages, outside their scroll area, so it stays put
          while they scroll. It&apos;s one menu: the arrow keys run from it straight into the list.
        </Typography>

        <Popover>
          <PopoverButton appearance="subdued" brand="neutral" leftIcon="translate" />

          <PopoverPanel className="nxm-popover-panel-dropdown">
            {({ close }) => (
              <DemoFilterMenu
                choices={languages}
                isSearchable
                label="Language"
                staticChoices={hideTranslations}
                ticked={tickedLanguages}
                onChange={setTickedLanguages}
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>
      </div>

      <div className="space-y-4">
        <Typography as="h3" typographyType="heading-xs">
          A very long list
        </Typography>

        <Typography appearance="subdued" typographyType="body-sm">
          3,000 tags, as many as a big game has, every one of them rendered, to see how the menu
          copes with opening and ticking a list this long.
        </Typography>

        <Popover>
          <PopoverButton appearance="subdued" brand="neutral" leftIcon="sell" />

          <PopoverPanel className="nxm-popover-panel-dropdown">
            {({ close }) => (
              <DemoFilterMenu
                choices={tags}
                isSearchable
                label="Tags"
                ticked={tickedTags}
                onChange={setTickedTags}
                onSelect={close}
              />
            )}
          </PopoverPanel>
        </Popover>
      </div>
    </div>
  );
};
