import type Nexus from "@nexusmods/nexus-api";
import { NexusError } from "@nexusmods/nexus-api";
import PromiseBB from "bluebird";
import { beforeEach, describe, expect, vi } from "vitest";

import { collectMixpanelEvents, makeGameStored, makeMod, makeProfile } from "@/test-utils/builders";
import { type IHarnessFixtures, test } from "@/test-utils/harnessTest";
import type { IApiHarness } from "@/test-utils/harnessTypes";

import { endorseThing, refreshEndorsements } from "./util";
import { endorseCollection, endorseMod } from "./util/endorseMod";

vi.mock("./util/endorseMod", () => ({ endorseMod: vi.fn(), endorseCollection: vi.fn() }));

const nexus = {} as Nexus;

/**
 * Skyrim VR managed, with a mod downloaded for Skyrim SE, so the two games differ. VR gets a Nexus
 * domain of its own here, so a test can tell which game Nexus is asked about.
 */
const setup = (makeApi: IHarnessFixtures["makeApi"], attributes: Record<string, unknown>) =>
  makeApi({
    activeProfileId: "profile-1",
    profiles: { "profile-1": makeProfile({ gameId: "skyrimvr" }) },
    knownGames: [
      makeGameStored(),
      makeGameStored({ id: "skyrimvr", details: { nexusPageId: "skyrimvr" } }),
    ],
    mods: {
      skyrimvr: { "mod-1": makeMod({ attributes: { downloadGame: "skyrimse", ...attributes } }) },
    },
  });

const endorsedOf = (harness: IApiHarness) =>
  harness.getState().persistent.mods.skyrimvr["mod-1"].attributes.endorsed;

/** A request that fails only when the test says so. */
const failLater = () => {
  let fail: (err: Error) => void = () => undefined;
  const request = new PromiseBB<never>((_resolve, reject) => {
    fail = reject;
  });
  return { request, fail: (err: Error) => fail(err) };
};

/** A failure `reportEndorseError` shows through `showErrorNotification`, which the harness records. */
const offline = () => new Error("getaddrinfo ENOTFOUND api.nexusmods.com");

describe("endorseThing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("marks a mod pending under the managed game, and asks about the game it was downloaded for", ({
    makeApi,
  }) => {
    vi.mocked(endorseMod).mockReturnValue(new PromiseBB(() => undefined));
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Undecided" });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Undecided");

    expect(endorsedOf(harness)).toBe("pending");
    expect(endorseMod).toHaveBeenCalledWith(nexus, "skyrimspecialedition", 42, "1.0", "Undecided");
  });

  test("marks a collection pending under the managed game, and asks about the game it was downloaded for", ({
    makeApi,
  }) => {
    vi.mocked(endorseCollection).mockReturnValue(new PromiseBB(() => undefined));
    const harness = setup(makeApi, { collectionId: 7, endorsed: "Undecided" });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Undecided");

    expect(endorsedOf(harness)).toBe("pending");
    expect(endorseCollection).toHaveBeenCalledWith(nexus, "skyrimspecialedition", 7, "Undecided");
  });

  test("asks about the first game of a mod's legacy array download game", ({ makeApi }) => {
    vi.mocked(endorseMod).mockReturnValue(new PromiseBB(() => undefined));
    const harness = setup(makeApi, {
      modId: 42,
      version: "1.0",
      endorsed: "Undecided",
      downloadGame: ["skyrimse"],
    });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Undecided");

    expect(endorseMod).toHaveBeenCalledWith(nexus, "skyrimspecialedition", 42, "1.0", "Undecided");
  });

  test("asks about the first game of a collection's legacy array download game", ({ makeApi }) => {
    vi.mocked(endorseCollection).mockReturnValue(new PromiseBB(() => undefined));
    const harness = setup(makeApi, {
      collectionId: 7,
      endorsed: "Undecided",
      downloadGame: ["skyrimse"],
    });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Undecided");

    expect(endorseCollection).toHaveBeenCalledWith(nexus, "skyrimspecialedition", 7, "Undecided");
  });

  test("asks about the managed game for a mod with an empty download game", ({ makeApi }) => {
    vi.mocked(endorseMod).mockReturnValue(new PromiseBB(() => undefined));
    const harness = setup(makeApi, {
      modId: 42,
      version: "1.0",
      endorsed: "Undecided",
      downloadGame: "",
    });

    endorseThing(harness.api, nexus, "skyrimvr", "mod-1", "Undecided");

    expect(endorseMod).toHaveBeenCalledWith(nexus, "skyrimvr", 42, "1.0", "Undecided");
  });

  test("puts a mod's status from before the request back when it fails", async ({ makeApi }) => {
    vi.mocked(endorseMod).mockReturnValue(PromiseBB.reject(offline()));
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Endorsed" });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Endorsed");

    await vi.waitFor(() => expect(endorsedOf(harness)).toBe("Endorsed"));
  });

  test("puts a collection's status from before the request back when it fails", async ({
    makeApi,
  }) => {
    vi.mocked(endorseCollection).mockReturnValue(PromiseBB.reject(offline()));
    const harness = setup(makeApi, { collectionId: 7, endorsed: "Endorsed" });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Endorsed");

    await vi.waitFor(() => expect(endorsedOf(harness)).toBe("Endorsed"));
  });

  test("tells the user to wait, not that something broke, when they change an endorsement again too soon", async ({
    makeApi,
  }) => {
    vi.mocked(endorseMod).mockReturnValue(
      PromiseBB.reject(
        new NexusError("CHANGED_TOO_RECENTLY", 403, "https://api/abstain", "CHANGED_TOO_RECENTLY"),
      ),
    );
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Endorsed" });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Endorsed");

    await vi.waitFor(() => expect(harness.notifications).toHaveLength(1));
    expect(harness.notifications[0].type).toBe("info");
    expect(endorsedOf(harness)).toBe("Endorsed");
  });

  test("reports an endorse Nexus Mods accepted to Mixpanel under the website's event name", async ({
    makeApi,
  }) => {
    vi.mocked(endorseMod).mockReturnValue(PromiseBB.resolve("Endorsed"));
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Undecided" });
    const mixpanelEvents = collectMixpanelEvents(harness.api);

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Undecided");

    await vi.waitFor(() => expect(endorsedOf(harness)).toBe("Endorsed"));
    expect(mixpanelEvents.map((event) => event.eventName)).toEqual(["mods_endorsement_given"]);
  });

  test("reports an abstain Nexus Mods accepted to Mixpanel as a removed endorsement", async ({
    makeApi,
  }) => {
    vi.mocked(endorseMod).mockReturnValue(PromiseBB.resolve("Abstained"));
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Endorsed" });
    const mixpanelEvents = collectMixpanelEvents(harness.api);

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Endorsed");

    await vi.waitFor(() => expect(endorsedOf(harness)).toBe("Abstained"));
    expect(mixpanelEvents.map((event) => event.eventName)).toEqual(["mods_endorsement_removed"]);
  });

  test("reports nothing to Mixpanel when Nexus Mods refuses the change", async ({ makeApi }) => {
    vi.mocked(endorseMod).mockReturnValue(
      PromiseBB.reject(
        new NexusError("CHANGED_TOO_RECENTLY", 403, "https://api/abstain", "CHANGED_TOO_RECENTLY"),
      ),
    );
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Endorsed" });
    const mixpanelEvents = collectMixpanelEvents(harness.api);

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Endorsed");

    await vi.waitFor(() => expect(harness.notifications).toHaveLength(1));
    expect(mixpanelEvents).toEqual([]);
  });

  test("leaves an answer a refresh wrote alone when the request fails late", async ({
    makeApi,
  }) => {
    const { request, fail } = failLater();
    vi.mocked(endorseMod).mockReturnValue(request);
    const harness = setup(makeApi, { modId: 42, version: "1.0", endorsed: "Undecided" });

    endorseThing(harness.api, nexus, "skyrimse", "mod-1", "Undecided");
    harness.setState((draft) => {
      draft.persistent.mods.skyrimvr["mod-1"].attributes.endorsed = "Endorsed";
    });
    fail(offline());

    await vi.waitFor(() => expect(harness.errorNotifications).toHaveLength(1));
    expect(endorsedOf(harness)).toBe("Endorsed");
  });
});

describe("refreshEndorsements", () => {
  test("keeps the endorsement of a mod with a legacy array download game", async ({ makeApi }) => {
    const harness = setup(makeApi, {
      modId: 42,
      endorsed: "Endorsed",
      downloadGame: ["skyrimse", "skyrimvr"],
    });
    const withEndorsement = {
      getEndorsements: () =>
        Promise.resolve([{ domain_name: "skyrimspecialedition", mod_id: 42, status: "Endorsed" }]),
    } as unknown as Nexus;

    await refreshEndorsements(harness.api.store, withEndorsement);

    expect(endorsedOf(harness)).toBe("Endorsed");
  });
});
