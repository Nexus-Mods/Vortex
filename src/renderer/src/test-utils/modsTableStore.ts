import { VortexGameId, type VortexModId } from "@vortex/shared";
import { type AnyAction, createStore } from "redux";

import { categoryReducer } from "@/extensions/category_management/reducers/category";
import type { ICategoryDictionary } from "@/extensions/category_management/types/ICategoryDictionary";
import type { IDownload } from "@/extensions/download_management/types/IDownload";
import { modsReducer } from "@/extensions/mod_management/reducers/mods";
import type { IModsTableViewsState } from "@/extensions/mod_management/reducers/mods_table_views/modsTableViews";
import { modsTableViewsReducer } from "@/extensions/mod_management/reducers/mods_table_views/modsTableViews";
import { sessionReducer } from "@/extensions/mod_management/reducers/session";
import { settingsReducer as modsSettingsReducer } from "@/extensions/mod_management/reducers/settings";
import { tableReducer } from "@/reducers/tables";
import { toolbarReducer } from "@/reducers/toolbars";
import type { IModTable } from "@/types/IState";

/** Each table's column choices and filters, as `settings.tables` keeps them. */
export interface IModsTableTestTables {
  [tableId: string]: {
    attributes?: { [columnId: string]: { enabled: boolean } };
    filter?: { [columnId: string]: unknown };
  };
}

export const MODS_TABLE_TEST_GAME = VortexGameId("game");

/**
 * A store with what the new Mods table reads: its views in `settings.modsTableViews`, the
 * rows' pins in `settings.toolbars` and the legacy table's columns in `settings.tables`, which
 * it changes, a request to show a group in `session.mods`, a game's mods in `persistent.mods`,
 * which can be installed and uninstalled, its categories, which can be loaded, and its downloads,
 * which it only reads. The beta view is on unless `betaTable` says not, and the
 * Properties panel, kept in `settings.mods`, is closed unless `propertiesOpen` says not.
 */
export const makeModsTableStore = ({
  tables = {},
  downloads = {},
  categories = {},
  fetchingCategories = false,
  modState,
  mods = {},
  betaTable = true,
  propertiesOpen = false,
  knownGames = [],
  discovered = {},
  activity = {},
  views = modsTableViewsReducer.defaults,
  focusedGroupId,
  focusedModId,
  gameId = MODS_TABLE_TEST_GAME,
}: {
  /** Each table's column choices and filters, as `settings.tables` keeps them. */
  tables?: IModsTableTestTables;
  /** The downloads, by id, as `persistent.downloads.files` keeps them. */
  downloads?: { [id: string]: Partial<IDownload> };
  /** The game's categories; `null` while they haven't been fetched. */
  categories?: ICategoryDictionary | null;
  /** Whether the game's categories are being fetched, as `session.categories` says. */
  fetchingCategories?: boolean;
  /** Whether each mod is enabled in the active profile, as its `modState` keeps it. */
  modState?: { [modId: string]: { enabled: boolean } };
  /** The game's mods, by id, as `persistent.mods` keeps them. */
  mods?: { [modId: string]: object };
  /** Whether the new table is on, as `settings.mods.betaTable` keeps it. */
  betaTable?: boolean;
  /** Whether the Properties panel was left open, as `settings.mods.propertiesOpen` keeps it. */
  propertiesOpen?: boolean;
  /** The games Vortex supports, as `session.gameMode.known` lists them. */
  knownGames?: object[];
  /** Where each game is installed, as `settings.gameMode.discovered` keeps it. */
  discovered?: Partial<Record<VortexGameId, object>>;
  /** What's under way, by group, as `session.base.activity` lists it. */
  activity?: { [group: string]: string[] };
  /** The new table's views, as `settings.modsTableViews` keeps them. */
  views?: IModsTableViewsState;
  /** A group the table is asked to show, as `session.mods.focusedGroupId` keeps it. */
  focusedGroupId?: string;
  /** A mod the table is asked to show, as `session.mods.focusedModId` keeps it. */
  focusedModId?: VortexModId;
  /** The active profile's game, which its mods and categories are kept under. */
  gameId?: VortexGameId;
} = {}) => {
  const initial = {
    settings: {
      tables,
      toolbars: {},
      modsTableViews: views,
      profiles: { activeProfileId: "profile" },
      mods: { betaTable, propertiesOpen, installPath: {} },
      gameMode: { discovered },
      interface: { language: "en" },
    },
    session: {
      base: { activity },
      gameMode: { known: knownGames },
      mods: { ...sessionReducer.defaults, focusedGroupId, focusedModId },
      categories: { fetching: fetchingCategories ? { [gameId]: 1 } : {} },
    },
    persistent: {
      profiles: { profile: { gameId, modState } },
      downloads: { files: downloads },
      gameMode: { tier0: {} },
      categories: categories === null ? {} : { [gameId]: categories },
      mods: { [gameId]: mods } as IModTable,
    },
  };

  // The settings the table changes, each by its own reducer.
  const settingsReducers = {
    tables: tableReducer,
    toolbars: toolbarReducer,
    modsTableViews: modsTableViewsReducer,
    mods: modsSettingsReducer,
  } as const;

  return createStore((state: typeof initial = initial, action: AnyAction) => {
    const reduceMods = modsReducer.reducers[action.type];
    if (reduceMods) {
      return {
        ...state,
        persistent: {
          ...state.persistent,
          mods: reduceMods(state.persistent.mods, action.payload),
        },
      };
    }
    const reduceCategories = categoryReducer.reducers[action.type];
    if (reduceCategories) {
      return {
        ...state,
        persistent: {
          ...state.persistent,
          categories: reduceCategories(state.persistent.categories, action.payload),
        },
      };
    }
    const reduceSession = sessionReducer.reducers[action.type];
    if (reduceSession) {
      return {
        ...state,
        session: { ...state.session, mods: reduceSession(state.session.mods, action.payload) },
      };
    }
    for (const [slice, spec] of Object.entries(settingsReducers)) {
      const reduce = spec.reducers[action.type];
      if (reduce) {
        return {
          ...state,
          settings: { ...state.settings, [slice]: reduce(state.settings[slice], action.payload) },
        };
      }
    }
    return state;
  });
};
