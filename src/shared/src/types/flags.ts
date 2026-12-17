import { z } from "../zodJitless";

// NOTE(erri120): explicit casting with `as z.ZodType<>` required for `--isolatedDeclarations` to work
// Prefix flags with "vortex-" to qualify it within the shared Unleash application; the name must match the toggle configured in Unleash.
export const flagVariantSchemas = {
  "vortex-test-flag": {
    "variant-1": z.coerce.number() as z.ZodType<number>,
    "variant-2": z.coerce.number() as z.ZodType<number>,
    "variant-3": z
      .string()
      .transform((s: string) => JSON.parse(s) as unknown)
      .pipe(z.object({ foo: z.string() })) as z.ZodType<{ foo: string }>,
  },
  // On/off gate for the file-level requirements health check (no variants).
  "vortex-file-requirements-health-check": {},
  // On/off gate for Tier 0 game support (games managed without a game extension).
  "vortex-tier-0-game-support": {},
  // On/off gate for browsing mods on the Browse page; off shows a coming-soon panel instead.
  "laz-vortex-browse-mods": {},
  // On/off gate for the mod pipeline: Skyrim SE deploys planned and run through Apply, and the
  // planner_plan telemetry event.
  "vortex-mod-pipeline": {},
};

type FlagVariantSchemas = typeof flagVariantSchemas;
export type KnownFlagName = keyof FlagVariantSchemas;
export const knownFlagNames: ReadonlySet<string> = new Set(Object.keys(flagVariantSchemas));

/** Whether `name` is a flag this build knows. */
export const isKnownFlagName = (name: string): name is KnownFlagName => knownFlagNames.has(name);

type FlagVariantUnion<TVariants extends Record<string, z.ZodType>> = keyof TVariants extends never
  ? never
  : {
      [K in keyof TVariants]: { name: K; data: z.infer<TVariants[K]> };
    }[keyof TVariants];

export type FeatureFlag = {
  [K in keyof FlagVariantSchemas]: FlagVariantUnion<FlagVariantSchemas[K]> extends never
    ? {
        name: K;
        variant?: undefined;
      }
    : {
        name: K;
        variant?: FlagVariantUnion<FlagVariantSchemas[K]>;
      };
}[keyof FlagVariantSchemas];
