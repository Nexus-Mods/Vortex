import { InMemoryFSBuilder, QualifiedPath, toWire } from "@vortex/shared/filesystem";
import { describe, expect, it, vi } from "vitest";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
}));

// init registers every handler; only the watch ones run here
vi.mock("./ipc", () => ({
  betterIpcMain: {
    handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn),
    on: vi.fn(),
  },
}));
vi.mock("electron", () => ({ app: {}, ipcMain: { on: vi.fn() } }));
vi.mock("./getVortexPath", () => ({ getVortexPath: vi.fn(() => "/vortex") }));

import { init } from "./ipcHandlers";

const handler = (channel: string) => {
  const fn = handlers.get(channel);
  if (fn === undefined) throw new Error(`no handler registered for ${channel}`);
  return fn;
};

const folder = QualifiedPath.fromNative("/game/Data");

const setup = () => {
  const builder = new InMemoryFSBuilder();
  builder.file(folder.join("existing.esp"), { type: "text", data: "x" });
  const fs = builder.build();
  init(fs);
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const sender = {
    once: vi.fn((event: string, fn: (...args: unknown[]) => void) => listeners.set(event, fn)),
    on: vi.fn((event: string, fn: (...args: unknown[]) => void) => listeners.set(event, fn)),
    removeListener: vi.fn(),
  };
  return { fs, sender, listeners };
};

describe("fs:watch-*", () => {
  it("delivers events over the wire and ends on close", async () => {
    const { fs, sender } = setup();
    const handle = await handler("fs:watch-open")({ sender }, toWire(folder), "directory", {});

    const pending = handler("fs:watch-next")({ sender }, handle) as Promise<{
      done: boolean;
      events: { kind: string; path: unknown }[];
    }>;
    await fs.writeFile(folder.join("a.esp"), new Uint8Array([1]));
    const reply = await pending;

    expect(reply.done).toBe(false);
    expect(reply.events).toEqual([{ kind: "created", path: toWire(folder.join("a.esp")) }]);

    const last = handler("fs:watch-next")({ sender }, handle) as Promise<{ done: boolean }>;
    await handler("fs:watch-close")({ sender }, handle);
    await expect(last).resolves.toMatchObject({ done: true, events: [] });

    await expect(handler("fs:watch-next")({ sender }, handle)).rejects.toThrow(
      `No watch session for handle ${String(handle)}`,
    );
  });

  it("evicts the session when the sender is destroyed", async () => {
    const { sender, listeners } = setup();
    const handle = await handler("fs:watch-open")({ sender }, toWire(folder), "directory");

    listeners.get("destroyed")?.();

    expect(sender.removeListener).toHaveBeenCalledWith("destroyed", expect.any(Function));
    await expect(handler("fs:watch-next")({ sender }, handle)).rejects.toThrow(
      "No watch session for handle",
    );
  });

  it("evicts the session when the renderer navigates away", async () => {
    const { sender, listeners } = setup();
    const handle = await handler("fs:watch-open")({ sender }, toWire(folder), "directory");

    listeners.get("did-start-navigation")?.({ isMainFrame: false, isSameDocument: false });
    await expect(
      Promise.race([
        handler("fs:watch-next")({ sender }, handle),
        new Promise((resolve) => setTimeout(resolve, 20, "pending")),
      ]),
    ).resolves.toBe("pending");

    listeners.get("did-start-navigation")?.({ isMainFrame: true, isSameDocument: false });
    await expect(handler("fs:watch-next")({ sender }, handle)).rejects.toThrow(
      "No watch session for handle",
    );
  });
});
