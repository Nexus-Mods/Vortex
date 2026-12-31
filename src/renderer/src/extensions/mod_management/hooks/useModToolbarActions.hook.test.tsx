import { fireEvent, render, renderHook, screen } from "@testing-library/react";
import React from "react";
import type * as ReactReduxTypes from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { IActionDefinition, IActionOptions } from "@/types/IActionDefinition";

const { dispatch, getState, objects } = vi.hoisted(() => ({
  dispatch: vi.fn(),
  getState: vi.fn(() => ({})),
  objects: { current: [] as IActionDefinition[] },
}));

vi.mock("@/contexts", () => ({
  useMainContext: () => ({
    api: {
      events: { emit: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
      getState,
      showErrorNotification: vi.fn(),
      sendNotification: vi.fn(),
    },
  }),
}));

/**
 * The registrations under test. `useRegisteredActions` reads the group through this;
 * the rest of the module has to stay, `ActionControl` taking `extend` from it.
 *
 * Group-aware, because the real thing is: an extension registers into `mod-icons`, and
 * anything that reaches the "Open ..." or "Import ..." menus does so by its icon rather
 * than by registering into their groups. Answering every group with the same list puts
 * each action in a menu *and* on the bar.
 */
vi.mock("@/ExtensionProvider", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useExtensionObjects: (
    _apiName: unknown,
    _registerFunc: unknown,
    _static: unknown,
    group: string,
  ) => (group === "mod-icons" ? objects.current : []),
}));

const state = {
  settings: {
    mods: { activator: {}, confirmPurge: true, betaTable: false },
    downloads: { copyOnIFF: false },
    automation: { install: false, deploy: false },
  },
  session: { discovery: {} },
  persistent: { mods: {} },
};

vi.mock("react-redux", async () => {
  const actual = await vi.importActual<typeof ReactReduxTypes>("react-redux");

  return {
    ...actual,
    useDispatch: () => dispatch,
    useSelector: (selector: (input: unknown) => unknown) => {
      try {
        return selector(state);
      } catch {
        // the hook's own actions read slices this fixture doesn't carry; they are not
        // what these tests are about
        return undefined;
      }
    },
  };
});

import { setAutoDeployment } from "../../settings_interface/actions/automation";
import { setBetaModsTable } from "../actions/settings";
import { useModToolbarActions } from "./useModToolbarActions.hook";

const t = ((key: string) => key) as never;

const actionsFor = (definitions: IActionDefinition[], onActionClick?: () => void) => {
  objects.current = definitions;
  const { result } = renderHook(() => useModToolbarActions(t, onActionClick));

  return result.current;
};

const labels = (definitions: IActionDefinition[]): string[] =>
  actionsFor(definitions).map((action) => action.label);

const byLabel = (definitions: IActionDefinition[], label: string, onActionClick?: () => void) =>
  actionsFor(definitions, onActionClick).find((action) => action.label === label);

/** Two registrations sharing the "open-ext" icon, which is what folds them into a menu. */
const opener = (title: string, namespace: string): IActionDefinition => ({
  icon: "open-ext",
  title,
  position: 90,
  options: { namespace },
  action: () => undefined,
});

const plain = (title: string, options: IActionDefinition["options"] = {}): IActionDefinition => ({
  icon: "rules",
  title,
  position: 90,
  options,
  action: () => undefined,
});

// --- Tests ---

describe("useModToolbarActions", () => {
  it("shows an action registered without a preference either way", () => {
    expect(labels([plain("Manage Rules")])).toContain("Manage Rules");
  });

  // Registered for the classic toolbar to render, which still exists — see ModList.
  it("leaves a classic-only action to the classic toolbar", () => {
    expect(labels([plain("Manage Rules", { isClassicOnly: true })])).not.toContain("Manage Rules");
  });

  it("keeps an action marked for this toolbar", () => {
    expect(labels([plain("Manage Rules", { isModernOnly: true })])).toContain("Manage Rules");
  });

  // A component can't be measured, promoted, collapsed or pinned, so only the classic
  // bar can draw one.
  it("leaves a component registration to the classic toolbar", () => {
    const asComponent: IActionDefinition = {
      component: () => null,
      props: () => ({}),
      position: 105,
      options: {},
    } as unknown as IActionDefinition;

    expect(labels([asComponent])).toEqual(labels([]));
  });
});

describe("useModToolbarActions tracking identity", () => {
  it("identifies a registered action by its bare title and its extension", () => {
    const action = byLabel(
      [plain("Manage Rules", { namespace: "mod-dependency-manager" })],
      "Manage Rules",
    );

    expect(action?.id).toBe("Manage Rules");
    expect(action?.extension).toBe("mod-dependency-manager");
  });

  // A notice follows state, so folding it into the label the way the bar does would
  // split one button across as many ids as it has things to say.
  it("keeps the notice out of the identity, though the label shows it", () => {
    const withNotice = plain("Manage Rules", {
      namespace: "mod-dependency-manager",
      notice: () => "2 unresolved",
    });
    const action = byLabel([withNotice], "Manage Rules (2 unresolved)");

    expect(action?.id).toBe("Manage Rules");
  });

  // "Open..." is built from a translated word, so the menu's own stable id is what
  // both a pin and a click are recorded against.
  it("identifies the Open menu by its own id", () => {
    const menu = byLabel(
      [opener("Open Mod Folder", "open-directory"), opener("Open Game Folder", "open-directory")],
      "Open...",
    );

    expect(menu?.id).toBe("open");
  });

  it("counts a row inside that menu against the menu, not the bar", () => {
    const onActionClick = vi.fn();
    const menu = byLabel(
      [opener("Open Mod Folder", "open-directory"), opener("Open Game Folder", "open-directory")],
      "Open...",
      onActionClick,
    );

    const { getByRole } = render(
      <>{menu?.panel?.({ close: () => undefined, dismiss: () => undefined })}</>,
    );
    fireEvent.click(getByRole("menuitem", { name: "Open Mod Folder" }));

    expect(onActionClick).toHaveBeenCalledWith(
      { id: "Open Mod Folder", extension: "open-directory" },
      "menu",
    );
  });

  // Collapsed to a single entry it goes on the bar, where the group counts it like any
  // other action — counting it here as well would report every use twice.
  it("leaves a one-entry menu to the bar", () => {
    const onActionClick = vi.fn();
    const only = byLabel(
      [opener("Open Mod Folder", "open-directory")],
      "Open Mod Folder",
      onActionClick,
    );

    only?.onClick?.();

    expect(onActionClick).not.toHaveBeenCalled();
    expect(only?.id).toBe("Open Mod Folder");
    expect(only?.extension).toBe("open-directory");
  });
});
describe("useModToolbarActions brands", () => {
  // Unresolved mod conflicts reach the bar as a brand on Manage Rules, so colour says
  // there is something waiting without the user hovering for the tooltip.
  it("takes the brand an action asks for", () => {
    const branded = plain("Manage Rules", { brand: () => "info" });

    expect(byLabel([branded], "Manage Rules")?.brand).toBe("info");
  });

  it("leaves an action that asks for nothing the default brand", () => {
    expect(byLabel([plain("Manage Rules")], "Manage Rules")?.brand).toBeUndefined();
  });

  // The two are separate props: something to say is not a reason to change colour, and
  // an action can do either on its own.
  it("keeps a notice from branding the action", () => {
    const withNotice = plain("Manage Rules", { notice: () => "2 unresolved conflicts" });
    const action = byLabel([withNotice], "Manage Rules (2 unresolved conflicts)");

    expect(action?.brand).toBeUndefined();
  });

  it("keeps a brand from adding to the label", () => {
    expect(labels([plain("Manage Rules", { brand: () => "info" })])).toContain("Manage Rules");
  });

  // Read on render, so a resolved conflict has to take the colour with it.
  it("drops the brand once the action stops asking for it", () => {
    const brand = vi.fn(() => "info" as ReturnType<NonNullable<IActionOptions["brand"]>>);
    const branded = plain("Manage Rules", { brand });

    expect(byLabel([branded], "Manage Rules")?.brand).toBe("info");

    brand.mockReturnValue(undefined);

    expect(byLabel([branded], "Manage Rules")?.brand).toBeUndefined();
  });
});

describe("useModToolbarActions manual apply", () => {
  const deployAction = () => actionsFor([]).find((action) => action.id === "deploy");

  const setModActivity = (activity: string[] | undefined) => {
    (state.session as { base?: unknown }).base =
      activity === undefined ? undefined : { activity: { mods: activity } };
  };

  /** Gives the fixture an active game with changes waiting to deploy, or takes it away. */
  const setPending = (pending: boolean) => {
    const settings = state.settings as { profiles?: unknown };
    const persistent = state.persistent as { profiles?: unknown; deployment?: unknown };
    settings.profiles = pending ? { activeProfileId: "p1" } : undefined;
    persistent.profiles = pending ? { p1: { id: "p1", gameId: "skyrimse" } } : undefined;
    persistent.deployment = pending ? { needToDeploy: { skyrimse: true } } : undefined;
  };

  afterEach(() => {
    setModActivity(undefined);
    setPending(false);
  });

  it("is unpinned and shows the Apply button's symbol", () => {
    expect(deployAction()?.pinned).toBeFalsy();
    expect(deployAction()?.icon).toBe("autorenew");
  });

  it("says it applies even without detected changes", () => {
    setModActivity([]);

    const action = deployAction();

    expect(action).toMatchObject({
      label: "Manual apply (Deploy)",
      description: "Apply mods, even when no changes are detected.",
    });
    expect(action?.disabled).toBeFalsy();
  });

  it("stays neutral while changes are waiting", () => {
    setPending(true);
    setModActivity([]);
    expect(deployAction()?.brand).toBeUndefined();
  });

  it.each(["deployment", "deployment_pending"])("is disabled and says so while %s", (activity) => {
    setPending(true);
    setModActivity([activity]);

    const action = deployAction();

    expect(action).toMatchObject({ disabled: true, label: "Applying mod changes…" });
    expect(action?.description).toBeUndefined();
    expect(action?.brand).toBeUndefined();
  });
});

describe("useModToolbarActions auto-apply", () => {
  afterEach(() => {
    state.settings.automation.deploy = false;
    dispatch.mockClear();
  });

  const autoApply = () => actionsFor([]).find((action) => action.id === "auto-apply");

  it("comes just before the view switch, unpinned, in a section of its own", () => {
    const actions = actionsFor([plain("Manage Rules")]);

    expect(actions.at(-2)).toMatchObject({ id: "auto-apply", section: "automation" });
    expect(actions.at(-1)?.section).not.toBe("automation");
    expect(actions.at(-3)?.section).not.toBe("automation");
    expect(autoApply()?.pinned).toBeFalsy();
  });

  it("shows the rule settings symbol", () => {
    expect(autoApply()?.icon).toBe("rule_settings");
  });

  it("offers to turn auto-apply on while it's off", () => {
    expect(autoApply()).toMatchObject({
      label: "Enable auto-apply",
      description: "Automatically apply changes as you make them.",
      active: false,
      trackingProperties: { autoApply: true },
    });

    autoApply()?.onClick?.();

    expect(dispatch).toHaveBeenCalledWith(setAutoDeployment(true));
  });

  it("offers to turn auto-apply off, lit, while it's on", () => {
    state.settings.automation.deploy = true;

    expect(autoApply()).toMatchObject({
      label: "Disable auto-apply",
      description: "Mod changes will need to be applied manually.",
      active: true,
      trackingProperties: { autoApply: false },
    });

    autoApply()?.onClick?.();

    expect(dispatch).toHaveBeenCalledWith(setAutoDeployment(false));
  });
});

describe("useModToolbarActions categories icon", () => {
  afterEach(() => {
    state.settings.mods.betaTable = false;
  });

  const manageCategories = () =>
    byLabel([{ ...plain("Manage categories"), icon: "categories" }], "Manage categories");

  it("keeps the classic categories icon beside the classic table", () => {
    expect(manageCategories()?.icon).toBe("sell");
  });

  it("shows the label icon beside the new table", () => {
    state.settings.mods.betaTable = true;

    expect(manageCategories()?.icon).toBe("label");
  });
});

describe("useModToolbarActions beta table", () => {
  afterEach(() => {
    state.settings.mods.betaTable = false;
    dispatch.mockClear();
  });

  const betaTable = () => actionsFor([]).find((action) => action.id === "beta-table");

  it("comes last, pinned, in a section of its own", () => {
    const actions = actionsFor([plain("Manage Rules")]);

    expect(actions.at(-1)).toMatchObject({ id: "beta-table", pinned: true, section: "view" });
  });

  it("shows the experiment flask", () => {
    expect(betaTable()?.icon).toBe("experiment");
  });

  it("offers the beta view while the classic one shows", () => {
    expect(betaTable()).toMatchObject({
      label: "Switch to beta view",
      description: "Try the new mod list. Some features aren't supported yet.",
      active: false,
      trackingProperties: { view: "beta" },
    });

    betaTable()?.onClick?.();

    expect(dispatch).toHaveBeenCalledWith(setBetaModsTable(true));
  });

  it("offers the classic view, lit, while the beta one shows", () => {
    state.settings.mods.betaTable = true;

    expect(betaTable()).toMatchObject({
      label: "Switch to classic view",
      description: "Return to the original mod list.",
      active: true,
      trackingProperties: { view: "classic" },
    });

    betaTable()?.onClick?.();

    expect(dispatch).toHaveBeenCalledWith(setBetaModsTable(false));
  });
});
