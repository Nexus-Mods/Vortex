import { queryOptions, skipToken } from "@tanstack/react-query";
import type { components } from "@vortex/nexus-api-v3";
import type { NexusGameDomain } from "@vortex/shared";

import type { IExtensionApi } from "@/types/IExtensionContext";

import { createVortexNexusV3Client } from "../../nexusV3Client";

/** One of a game's mod categories, as the v3 API returns it. */
export type ModCategory = components["schemas"]["GameModCategory"];

/** The keys of the mod category queries. */
export const modCategoryKeys = {
  /** Every game's categories. */
  all: ["nexus", "mods", "categories"] as const,
  /** One game's, by its domain; none while it's skipped. */
  game: (gameDomain: NexusGameDomain | undefined) => [...modCategoryKeys.all, gameDomain] as const,
};

/**
 * An hour: a game's categories rarely change. The menu asks again only after a failure, so they're
 * refetched only on reconnecting once an hour old; stale ones still match, and a failed refetch
 * keeps them.
 */
const STALE_MS = 60 * 60 * 1000;

/** A game's mod categories from the v3 API, by its domain, or nothing for `skipToken`. */
export const modCategoriesQuery = (
  api: IExtensionApi,
  gameDomain: NexusGameDomain | typeof skipToken,
) =>
  queryOptions({
    queryKey: modCategoryKeys.game(gameDomain === skipToken ? undefined : gameDomain),
    queryFn:
      gameDomain === skipToken
        ? skipToken
        : () => createVortexNexusV3Client(api).getGameModCategories(gameDomain),
    staleTime: STALE_MS,
  });
