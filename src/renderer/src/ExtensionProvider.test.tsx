import { render, renderHook, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import type ExtensionManager from "./ExtensionManager";
import type { IExtendedProps } from "./types/IExtensionProvider";

// The real manager pulls in the whole extension runtime; only the static is used here.
vi.mock("./ExtensionManager", () => ({ default: { registerUIAPI: vi.fn() } }));

import { ExtensionContext, extend, useExtensionObjects } from "./ExtensionProvider";

// A context holding one registration under `apiName`, the way an extension's
// `context.registerSettings("Mods", ...)` call is stored.
const contextWith = (apiName: string, ...args: unknown[]) =>
  ({
    apply: (name: string, cb: (...a: unknown[]) => void) => {
      if (name === apiName) {
        cb(...args);
      }
    },
  }) as unknown as ExtensionManager;

// The bundler renames a module-level function whose name collides with another
// module's (MOD-446: GameSettings' `registerSettings` became `registerSettings$1`).
const renamed = <F extends (...args: never[]) => unknown>(func: F, name: string): F =>
  Object.defineProperty(func, "name", { value: name });

describe("useExtensionObjects", () => {
  it("collects by the API name it is given, not the register function's name", () => {
    const registerSettings = renamed(
      (_group: unknown, title: unknown) => ({ title }),
      "registerSettings$1",
    );
    const context = contextWith("registerSettings", "Mods");

    const { result } = renderHook(
      () =>
        useExtensionObjects<{ title: unknown }>(
          "registerSettings",
          registerSettings,
          undefined,
          "mod-446-hook",
        ),
      {
        wrapper: ({ children }) => (
          <ExtensionContext.Provider value={context}>{children}</ExtensionContext.Provider>
        ),
      },
    );

    expect(result.current).toEqual([{ title: "Mods" }]);
  });
});

describe("extend", () => {
  it("collects by the API name it is given, not the register function's name", () => {
    const registerBanner = renamed(
      (_group: unknown, text: unknown) => ({ text }),
      "registerBanner$1",
    );
    const List = ({ objects }: IExtendedProps) => (
      <ul>
        {objects.map((o: { text: string }) => (
          <li key={o.text}>{o.text}</li>
        ))}
      </ul>
    );
    const Extended = extend("registerBanner", registerBanner, "group")(List);

    render(
      <ExtensionContext.Provider value={contextWith("registerBanner", "from extension")}>
        <Extended group="mod-446-hoc" />
      </ExtensionContext.Provider>,
    );

    expect(screen.getByText("from extension")).toBeDefined();
  });
});
