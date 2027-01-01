import { mkdir, mkdtempDisposable, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { IParameters } from "@vortex/shared/cli";
import React from "react";
import type * as ReactReduxTypes from "react-redux";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { setZoomFactor } from "@/actions";
import { makeAvailableExtension, makeExtensionState } from "@/test-utils/builders";
import { changeLanguage, init } from "@/util/i18n";

import {
  setAlwaysCompactHeaders,
  setLanguage,
  setReduceMotion,
  setShowGameArt,
} from "./actions/interface";

const { baseState, dispatch, emitAndAwait, state } = vi.hoisted(() => {
  const baseState = () => ({
    session: { extensions: { available: [] } },
    settings: {
      automation: { deploy: false, enable: false, install: false, minimized: false, start: false },
      interface: {
        alwaysCompactHeaders: false,
        desktopNotifications: true,
        foregroundDL: false,
        hideTopLevelCategory: false,
        language: "en",
        profilesVisible: true,
        reduceMotion: false,
        relativeTimes: false,
        showGameArt: true,
      },
      notifications: { suppress: {} },
      window: { customTitlebar: true, zoomFactor: 1 },
    },
  });

  return { baseState, dispatch: vi.fn(), emitAndAwait: vi.fn(), state: { current: baseState() } };
});

vi.mock("@/contexts", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useMainContext: () => ({ api: { emitAndAwait } }),
}));

// The global stub (test-setup.ts) returns keys verbatim, so "{{percent}}%" never becomes
// "70%" — fine for most tests, but this file distinguishes radios by their rendered
// percentage, so it needs real interpolation instead.
vi.mock("react-i18next", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useTranslation: () => {
    const t = (key: string, options?: { replace?: Record<string, string | number> }) =>
      key.replace(/{{(\w+)}}/g, (_match, name: string) => String(options?.replace?.[name] ?? ""));
    return Object.assign([t, undefined, true], { t, i18n: undefined, ready: true });
  },
}));

// More reads `api` off the legacy ComponentEx context, which this test doesn't set up.
// It's unrelated to the Accessibility section under test, so stub it out rather than
// wiring up that legacy provider.
vi.mock("../../controls/More", () => ({ default: () => null }));

// Toggle's icon glyph loads a real font file from disk (via #icon-sets); irrelevant to
// what this file tests, and there's no fixture font under the test environment's paths.
vi.mock("../../controls/Icon", () => ({ default: () => null }));

vi.mock("react-redux", async () => {
  const actual = await vi.importActual<typeof ReactReduxTypes>("react-redux");

  return {
    ...actual,
    useDispatch: () => dispatch,
    useSelector: (selector: (input: unknown) => unknown) => selector(state.current),
  };
});

import { SettingsInterfaceForm } from "./SettingsInterface";

const startup = { attach: vi.fn(), detach: vi.fn() } as unknown as IParameters;

const renderForm = () =>
  render(
    <SettingsInterfaceForm
      changeStartup={vi.fn()}
      currentLanguage="en"
      extensions={[]}
      languages={[]}
      startup={startup}
      onReloadLanguages={vi.fn()}
    />,
  );

/** The toggle's clickable element; `.toggle-container` also wraps the label text. */
const toggleHandleFor = (label: string) =>
  screen.getByText(label).closest(".toggle-container")!.querySelector(".toggle")!;

beforeEach(() => {
  state.current = baseState();
  dispatch.mockClear();
  emitAndAwait.mockReset();
});

describe("SettingsInterface language picker", () => {
  const japanese = { name: "Japanese", type: "translation", language: "ja" } as const;
  const alice = makeAvailableExtension({ ...japanese, modId: 1, author: "Alice" });
  const bob = makeAvailableExtension({ ...japanese, modId: 2, author: "Bob" });

  function renderPicker(currentLanguage: string, ext = [alice, bob]) {
    const onReloadLanguages = vi.fn();
    const { unmount } = render(
      <SettingsInterfaceForm
        changeStartup={vi.fn()}
        currentLanguage={currentLanguage}
        extensions={ext}
        languages={[
          { key: "en", displayName: "English", ext: [] },
          { key: "ja", displayName: "Japanese", ext },
        ]}
        startup={startup}
        onReloadLanguages={onReloadLanguages}
      />,
    );
    return { onReloadLanguages, unmount };
  }

  it("shows the author of the loaded translation regardless of catalog order", async () => {
    await using root = await mkdtempDisposable(path.join(tmpdir(), "vortex-language-"));
    const installed = await Promise.all(
      [bob, alice].map(async (ext) => {
        const dir = path.join(root.path, ext.author);
        await mkdir(path.join(dir, "ja"), { recursive: true });
        await writeFile(
          path.join(dir, "ja", "common.json"),
          JSON.stringify({ credit: ext.author }),
        );
        return makeExtensionState({ ...ext, path: dir });
      }),
    );

    const { i18n } = await init("ja", () => installed);
    expect(i18n.t("credit")).toBe("Bob");
    const { unmount } = renderPicker("ja", [bob, alice]);
    expect(screen.getByRole("button", { name: /Bob/ })).toBeInTheDocument();
    unmount();

    await changeLanguage("en");
    await changeLanguage("ja");
    renderPicker("ja", [alice, { ...bob, name: "New catalog title" }]);
    expect(screen.getByRole("button", { name: /Bob/ })).toBeInTheDocument();
  });

  it.each([true, false])(
    "installs the chosen same-name extension (success: %s)",
    async (success) => {
      emitAndAwait.mockResolvedValue([success]);
      const { onReloadLanguages } = renderPicker("en");
      await userEvent.click(screen.getByRole("button", { name: "English" }));
      await userEvent.click(screen.getByRole("option", { name: /Bob/ }));

      expect(emitAndAwait).toHaveBeenCalledWith("install-extension", bob);
      if (success) {
        expect(onReloadLanguages).toHaveBeenCalledOnce();
        expect(dispatch).toHaveBeenCalledWith(setLanguage("ja"));
      } else {
        expect(onReloadLanguages).not.toHaveBeenCalled();
        expect(dispatch).not.toHaveBeenCalled();
      }
    },
  );
});

describe("SettingsInterface Accessibility section", () => {
  it("puts Reduce motion and Zoom under Accessibility, and moves compact headers to Customisation", () => {
    renderForm();

    const accessibility = screen.getByText("Accessibility").closest(".form-group")!;
    const customisation = screen.getByText("Customisation").closest(".form-group")!;

    expect(accessibility).toContainElement(screen.getByText("Reduce motion"));
    expect(accessibility).toContainElement(screen.getByText("Zoom"));
    expect(customisation).toContainElement(screen.getByText("Always use compact headers"));
    expect(accessibility).not.toContainElement(screen.getByText("Always use compact headers"));
  });

  it("shows the current zoom level on the dropdown trigger, marking 100% as the default", () => {
    renderForm();

    expect(screen.getByRole("button", { name: "100% (Default)" })).toBeInTheDocument();
  });

  it("shows a non-default zoom factor on the trigger without the Default label", () => {
    state.current.settings.window.zoomFactor = 1.2;
    renderForm();

    expect(screen.getByRole("button", { name: "120%" })).toBeInTheDocument();
  });

  it("offers every 10% level from 50% to 150%", async () => {
    renderForm();

    await userEvent.click(screen.getByRole("button", { name: "100% (Default)" }));

    expect(screen.getAllByRole("option")).toHaveLength(11);
  });

  it("dispatches the chosen level when a different option is selected", async () => {
    renderForm();

    await userEvent.click(screen.getByRole("button", { name: "100% (Default)" }));
    await userEvent.click(screen.getByRole("option", { name: "70%" }));

    expect(dispatch).toHaveBeenCalledWith(setZoomFactor(0.7));
  });

  it("reflects the stored Reduce motion value and dispatches on toggle", async () => {
    state.current.settings.interface.reduceMotion = true;
    renderForm();

    const handle = toggleHandleFor("Reduce motion");
    expect(handle).toHaveClass("toggle-on");

    await userEvent.click(handle);

    expect(dispatch).toHaveBeenCalledWith(setReduceMotion(false));
  });

  it("reflects the stored Always use compact headers value and dispatches on toggle", async () => {
    state.current.settings.interface.alwaysCompactHeaders = false;
    renderForm();

    const handle = toggleHandleFor("Always use compact headers");
    expect(handle).toHaveClass("toggle-off");

    await userEvent.click(handle);

    expect(dispatch).toHaveBeenCalledWith(setAlwaysCompactHeaders(true));
  });

  it("reflects the stored Show game artwork value and dispatches on toggle", async () => {
    state.current.settings.interface.showGameArt = true;
    renderForm();

    const handle = toggleHandleFor("Show game artwork");
    expect(handle).toHaveClass("toggle-on");

    await userEvent.click(handle);

    expect(dispatch).toHaveBeenCalledWith(setShowGameArt(false));
  });
});
