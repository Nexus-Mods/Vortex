import { afterEach, expect, it, vi } from "vitest";

import { isUpdaterActive } from "./updater";

afterEach(() => {
  vi.unstubAllEnvs();
});

it.each(["development", "production"])("keeps Vortex updates off in %s", (mode) => {
  vi.stubEnv("NODE_ENV", mode);
  vi.stubEnv("VORTEX_DEV_UPDATER", "1");
  for (const type of ["regular", "managed", ""]) {
    expect(isUpdaterActive(type)).toBe(false);
  }
});
