const isCI = process.env.CI && (process.env.CI === "1" || process.env.CI === "true");
const scalingFactor = isCI ? 2 : 1;

/** Global defaults applied via playwright.config.ts. */
export const GlobalTimeouts = {
  /** Upper bound on the entire `playwright test` run. */
  GLOBAL: isCI ? min(45) : min(20),
  /** Default poll budget for web-first assertions (`expect(locator).toBe...`). */
  EXPECT: sec(5),
  /** Default budget for locator actions (`click`, `fill`, `hover`, ...). */
  ACTION: sec(5),
  /** Default budget for navigation (`goto`, `reload`, `waitForLoadState`, ...). */
  NAVIGATION: sec(5),
} as const;

/** Constant values for custom timeouts */
export const Timeouts = {
  /** For assertions or actions that depend on a network round-trip. */
  NETWORK: sec(30) * scalingFactor,
  /**
   * A Mod Manager download through Vortex followed by its install. Free accounts
   * are throttled, so SMAPI alone takes ~30s locally — past a single round-trip.
   */
  MOD_INSTALL: min(2) * scalingFactor,
  /**
   * Making a game the active one: the profile switch, the staging folder set up
   * on first manage, and the game's workspace loading afterwards.
   */
  GAME_ACTIVATION: sec(30) * scalingFactor,
  /** Bounded wait for a client-rendered modal to appear (or confirm it won't). */
  MODAL: sec(10) * scalingFactor,
  /** Cold-start and worker fixture setup. */
  LIFECYCLE: min(3) * scalingFactor,
  /** Worker-scoped auth snapshot build: cold Electron start + OAuth flow + flush margin. */
  SNAPSHOT: min(5) * scalingFactor,
} as const;

/**
 * For flows with no single page state to wait on, which poll instead (e.g. the
 * Nexus download flow, which ends in an nxm:// request rather than a DOM change).
 * Not scaled on CI: they pace a loop, they don't bound it.
 */
export const PollIntervals = {
  /** Longest pause between checks of a polling loop. */
  POLL: 250,
  /** How long the download modal's Download control may still show after its click before it is pressed again. */
  RECLICK_MODAL: sec(10),
  /** The same for the "Slow download" button, whose own countdown is ~5 s. */
  RECLICK_SLOW_DOWNLOAD: sec(20),
} as const;

function min(x: number): number {
  return x * 1000 * 60;
}

function sec(x: number): number {
  return x * 1000;
}
