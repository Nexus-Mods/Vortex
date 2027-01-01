import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { makeApiHarness, makeGame, resetHarnessRegistries } from "../../test-utils/builders";
import { makeTempDir } from "../../test-utils/tempDir";
import type { IGame } from "../../types/IGame";
import type { IState } from "../../types/IState";
import { ProcessCanceled } from "../../util/CustomErrors";
import local from "../../util/local";
import { toBlue } from "../../util/util";
import { GameModeManager } from "./GameModeManager";
import type { IDiscoveryResult } from "./types/IDiscoveryResult";

// util/Steam reads paths at import time and there is no ApplicationData here
vi.mock("../../util/getVortexPath", () => ({
  default: vi.fn(() => "/tmp"),
  getVortexQualifiedPath: vi.fn(),
}));

const GAME = VortexGameId("skyrimse");

// getGame looks games up here
const registry = local<{ extensionGames: IGame[] }>("gamemode-management", { extensionGames: [] });

type Setup = (discovery: IDiscoveryResult) => Promise<void>;

// setup is typed as returning Bluebird, but extensions can pass async functions. The native case
// has to be one: importing turbowalk replaces the global Promise with Bluebird, so
// Promise.reject() isn't native here, while an async function's promise always is.
const kinds: Array<[string, (setup: Setup) => IGame["setup"]]> = [
  ["Bluebird", (setup) => toBlue(setup)],
  ["native", (setup) => (async (discovery) => setup(discovery)) as unknown as IGame["setup"]],
];

let gamePath: string;

function makeManager(game: Partial<IGame>, discoveredPath: string | undefined = gamePath) {
  registry.extensionGames.push(
    makeGame({ id: GAME, getGameVersion: () => Promise.resolve("1.0"), ...game }),
  );
  const harness = makeApiHarness();
  harness.setState((draft: IState) => {
    draft.settings.gameMode.discovered[GAME] = { path: discoveredPath };
  });
  const manager = new GameModeManager(harness.api, registry.extensionGames, [], () => undefined);
  manager.attachToStore(harness.api.store);
  return manager;
}

beforeEach(async () => {
  gamePath = await makeTempDir("vortex-setup-");
});

afterEach(() => {
  resetHarnessRegistries();
});

describe.each(kinds)("GameModeManager setupGameMode with a %s setup", (_kind, wrap) => {
  it("passes the discovery to setup and waits for it to finish", async () => {
    let finished = false;
    const setup = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      finished = true;
    });

    await makeManager({ setup: wrap(setup) }).setupGameMode(GAME);

    expect(setup).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ path: gamePath }));
    expect(finished).toBe(true);
  });

  it("passes on the error setup rejects with", async () => {
    const error = new Error("setup failed");
    const manager = makeManager({ setup: wrap(() => Promise.reject(error)) });

    await expect(manager.setupGameMode(GAME)).rejects.toBe(error);
    expect(error).not.toHaveProperty("allowReport");
  });

  it("doesn't allow reporting when a contributed game's setup rejects", async () => {
    const error = new Error("setup failed");
    const manager = makeManager({
      contributed: "Some Author",
      setup: wrap(() => Promise.reject(error)),
    });

    await expect(manager.setupGameMode(GAME)).rejects.toBe(error);
    expect(error).toHaveProperty("allowReport", false);
  });
});

describe("GameModeManager setupGameMode", () => {
  it("rejects when setup throws synchronously", async () => {
    const error = new Error("setup failed");
    const manager = makeManager({
      setup: () => {
        throw error;
      },
    });

    await expect(manager.setupGameMode(GAME)).rejects.toBe(error);
  });

  it("resolves for a game without setup", async () => {
    await expect(makeManager({}).setupGameMode(GAME)).resolves.toBeUndefined();
  });

  // not allowed by the types, but a JavaScript extension can do it
  it("resolves when setup returns nothing", async () => {
    const setup = vi.fn(() => undefined);
    const manager = makeManager({ setup: setup as unknown as IGame["setup"] });

    await expect(manager.setupGameMode(GAME)).resolves.toBeUndefined();
    expect(setup).toHaveBeenCalledOnce();
  });

  it("cancels without calling setup when the game folder is gone", async () => {
    const setup = vi.fn(toBlue(() => Promise.resolve()));
    const manager = makeManager({ setup }, path.join(gamePath, "missing"));

    await expect(manager.setupGameMode(GAME)).rejects.toBeInstanceOf(ProcessCanceled);
    expect(setup).not.toHaveBeenCalled();
  });
});
