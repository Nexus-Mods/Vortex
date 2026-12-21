/**
 * Functions evaluated in Vortex's renderer through a CDP session. Each is sent as its source text,
 * so it must be self-contained: no imports, no names from this module, one JSON argument.
 */

/** Finds the redux store through React's tree, keeps it on window and returns the instance id. */
export function findStore() {
  if (window.__fakeStore === undefined) {
    const pendingFibers = [...document.querySelectorAll("body *")].flatMap((element) => {
      const key = Object.keys(element).find((name) => name.startsWith("__reactContainer"));
      return key === undefined ? [] : [element[key]];
    });
    const seen = new Set();
    while (pendingFibers.length > 0 && window.__fakeStore === undefined) {
      const fiber = pendingFibers.pop();
      if (fiber === null || fiber === undefined || seen.has(fiber)) {
        continue;
      }
      seen.add(fiber);
      const store = fiber.memoizedProps?.store;
      if (typeof store?.getState === "function" && typeof store?.dispatch === "function") {
        window.__fakeStore = store;
      }
      pendingFibers.push(fiber.child, fiber.sibling);
    }
  }
  return window.__fakeStore?.getState().app?.instanceId;
}

export function registerSetup({
  gameId,
  store: gameStore,
  activatorId,
  gamePath,
  stagingPath,
  mods,
  profiles,
}) {
  const store = window.__fakeStore;
  const dispatch = (type, payload) => store.dispatch({ type, payload });
  dispatch("ADD_DISCOVERED_GAME", {
    id: gameId,
    result: {
      path: gamePath,
      tools: {},
      hidden: false,
      environment: {},
      pathSetManually: true,
      store: gameStore,
    },
  });
  const discoveredPath = store.getState().settings.gameMode.discovered[gameId]?.path;
  if (discoveredPath !== gamePath) {
    throw new Error(`${gameId} is discovered at ${discoveredPath}, not the fake game`);
  }
  dispatch("SET_MOD_INSTALL_PATH", { gameId, path: stagingPath });
  dispatch("SET_ACTIVATOR", { gameId, activatorId });
  dispatch("SET_AUTO_DEPLOYMENT", false);
  for (const mod of mods) {
    dispatch("ADD_MOD", { gameId, mod });
  }
  for (const profile of profiles) {
    dispatch("SET_PROFILE", profile);
  }
  // an action type Vortex no longer has is ignored, so check what landed
  const state = store.getState();
  const registered = {
    stagingPath: state.settings.mods.installPath?.[gameId],
    activator: state.settings.mods.activator?.[gameId],
    autoDeploy: state.settings.automation.deploy,
    mods: Object.keys(state.persistent.mods[gameId] ?? {}).length,
    profiles: profiles.filter(({ id }) => state.persistent.profiles[id] !== undefined).length,
  };
  const expected = {
    stagingPath,
    activator: activatorId,
    autoDeploy: false,
    mods: mods.length,
    profiles: profiles.length,
  };
  if (JSON.stringify(registered) !== JSON.stringify(expected)) {
    throw new Error(`Vortex has ${JSON.stringify(registered)}, not ${JSON.stringify(expected)}`);
  }
  dispatch("SET_NEXT_PROFILE", { profileId: profiles[0].id });
}

export function activeProfile(profileId) {
  const state = window.__fakeStore.getState();
  if (state.settings.profiles.activeProfileId === profileId) {
    return { active: true };
  }
  const dialogs = state.session.notifications?.dialogs ?? [];
  return dialogs.length > 0 ? { dialog: dialogs[0].title } : undefined;
}

export function notificationMessages() {
  return window.__fakeStore
    .getState()
    .session.notifications.notifications.map(({ message }) => message);
}

export function hasApplyDevHandle() {
  return window.__vortexApplyDevHandle !== undefined;
}

export function applyThroughDevHandle(request) {
  return window.__vortexApplyDevHandle.apply(request);
}

export function planThroughDevHandle(profileId) {
  return window.__vortexApplyDevHandle.plan(profileId);
}

export function takePlannerMeasures() {
  const measures = performance
    .getEntriesByType("measure")
    .filter(({ name }) => name.startsWith("planner:"));
  for (const name of new Set(measures.map((measure) => measure.name))) {
    performance.clearMeasures(name);
  }
  return measures.map(({ name, duration }) => ({ name, duration }));
}

export function overrideFlagThroughDevHandle({ name, on }) {
  return window.__vortexFlagsDevHandle.overrideFlag(name, on);
}

export function isFlagOnThroughDevHandle(name) {
  return window.__vortexFlagsDevHandle.isFlagOn(name);
}
