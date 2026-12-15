export type TelemetryEvent =
  | EventDetectedGame
  | EventStoreGameVersion
  | EventManualInstaller
  | EventPlannerPlan;

// https://github.com/Nexus-Mods/flamework/tree/master/contracts/telemetry
export type EventDetectedGame = {
  type: "detected_games";
  version: 1;

  payload: {
    steam: string[];
    gog: string[];
    epic: string[];
  };
};

export type EventStoreGameVersion = {
  type: "store_game_version";
  version: 1;

  payload: StoreGameVersionPayload;
};

type StoreGameVersionBase = {
  game_id: string;
  failure_reason: string | null;
  exe_version: string | null;
  extension_version: string | null;
};

type SteamInstallBase = {
  app_id: number;
  build_id: number;
  branch: string | null;
  language: string;
  mounted_language: string;
  state_flags: number;
  target_build_id: number;
};

export type StoreGameVersionPayload =
  | (StoreGameVersionBase & { store: "steam"; steam: SteamInstall | null })
  | (StoreGameVersionBase & { store: "gog"; gog: GogInstall | null })
  | (StoreGameVersionBase & { store: "epic" | "xbox" });

export type SteamInstall = SteamInstallBase & {
  depots: SteamDepot[];
  shared_depots: SteamSharedDepot[];
};

export type SteamDepot = {
  depot_id: number;
  manifest_id: string;
  dlc_app_id: string | null;
};

export type SteamSharedDepot = {
  depot_id: number;
  owner_app_id: number;
};

export type GogInstall = {
  product_id: string;
  build_id: string;
  install_language: string;
};

/**
 * The folder inside a game's install folder that a user chose in the Manual Installer dialog,
 * for a game managed without an extension. Sent once when the install of the mod the dialog
 * belongs to finishes successfully. manual_installer/v1.schema.json on the backend.
 */
export type EventManualInstaller = {
  type: "manual_installer";
  version: 1;

  payload: {
    /**
     * UNIX-style absolute path from the game's install folder: `/` is the game root, a
     * subfolder is `/Data/Sub/`. Always starts with `/`, always forward slashes. A value
     * longer than 256 characters is truncated, so one that doesn't end with `/` is truncated.
     */
    destination: string;
    /** the numeric Nexus game id */
    game_id: number;
    /** the numeric Nexus mod id, null when the archive isn't a Nexus mod */
    mod_id: number | null;
    /** the numeric Nexus file id, only set when mod_id is set */
    file_id: number | null;
  };
};

export type EventPlannerPlan = {
  type: "planner_plan";
  version: 2;

  payload: PlannerPlanPayload;
};

/** The steps of a plan run, in the order a deployment runs them. */
export const PlannerStage = {
  Seed: "seed",
  Resolve: "resolve",
  Scan: "scan",
  Plan: "plan",
  Apply: "apply",
  Compare: "compare",
} as const;
export type PlannerStage = (typeof PlannerStage)[keyof typeof PlannerStage];

/** Whether a run's lockfile was compared with the manifests its deployment saved. */
export const PlannerComparison = {
  Compared: "compared",
  Failed: "failed",
  /** a run through Apply, or one that failed before its comparison */
  Skipped: "skipped",
} as const;
export type PlannerComparison = (typeof PlannerComparison)[keyof typeof PlannerComparison];

/** What a plan run plans. */
export const PlannerRunKind = {
  Deployment: "deployment",
  Purge: "purge",
} as const;
export type PlannerRunKind = (typeof PlannerRunKind)[keyof typeof PlannerRunKind];

/** How a run's plan reaches the disk. */
export const PlannerPlanning = {
  ThroughApply: "through_apply",
  /** today's deployment changes the disk; the plan is only measured */
  BesideDeployment: "beside_deployment",
} as const;
export type PlannerPlanning = (typeof PlannerPlanning)[keyof typeof PlannerPlanning];

/**
 * contracts/telemetry/planner_plan/v2.schema.json, a superset of v1; null is a figure the run did
 * not measure.
 */
export type PlannerPlanPayload = {
  game_id: string;
  mods: number | null;
  lockfile_files: number | null;
  generated_files: number | null;
  disk_entries: number | null;
  scan_roots: number | null;
  first_run: boolean | null;
  resolve_ms: number | null;
  scan_ms: number | null;
  plan_ms: number | null;
  operations: PlannerOperationCounts | null;
  case_mismatches: number | null;
  manifest_diff: ManifestDiff | null;
  /**
   * the manifest entries the plan's operations leave against the ones the deployment saved, by mod
   * type; an entry with another time counts as missing on both sides
   */
  manifest_entry_diff: ManifestDiff | null;
  /** the kind of the run's failure */
  error_kind: string | null;

  /** shared with this run's planner_plan_files event and its OpenTelemetry error span */
  plan_id: string;
  run: PlannerRunKind;
  planning: PlannerPlanning;
  deployment_method: string;
  /** where the run got to; the failing stage when it failed */
  stage: PlannerStage;
  failure_stage: PlannerStage | null;
  /** the planner's own code for a plan it couldn't make */
  failure_code: string | null;
  /** the fingerprint the failure's OpenTelemetry span carries */
  error_fingerprint: string | null;
  /** how Apply ended, for a run through Apply that reached it */
  apply_status: string | null;
  /** the store the game was discovered from */
  store: string | null;
  /** why the store's install record couldn't be read, when it couldn't */
  store_scan_failure: string | null;
  seed_ms: number | null;
  apply_ms: number | null;
  compare_ms: number | null;
  comparison: PlannerComparison;
  /** mismatches its planner_plan_files event lists; 0 when none was sent */
  mismatches_sent: number;
  /** some mismatches were left out of the files event */
  files_truncated: boolean;
};

/** The operations a plan would perform, by kind. */
export type PlannerOperationCounts = {
  backup: number;
  link: number;
  unlink: number;
};

/** Why one destination differs between the lockfile and what the deployment wrote. */
export type ManifestDiffReason =
  | "missing-from-lockfile"
  | "missing-from-deploy"
  | "different-winner";

/** How the lockfile differs from what the deployment wrote, counted by reason code. */
export type ManifestDiff = {
  verdict: "pass" | "fail";
  counts: Record<ManifestDiffReason, number>;
};
