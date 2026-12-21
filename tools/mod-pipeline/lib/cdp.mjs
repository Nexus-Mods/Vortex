/** A session on Vortex's main window over the Chrome debug port. */

import { setTimeout as sleep } from "node:timers/promises";

/** Polls `attempt` until it returns something other than undefined. */
export async function waitFor(what, attempt, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await attempt().catch(() => undefined);
    if (result !== undefined) {
      return result;
    }
    await sleep(1000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A session on Vortex's main window that evaluates functions in the renderer. */
export async function connect(port, timeoutMs) {
  const page = await waitFor(
    "Vortex's debug port",
    async () => {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      return pages.find(({ type, url }) => type === "page" && url.endsWith("index.html"));
    },
    timeoutMs,
  );
  return sessionOn(page.webSocketDebuggerUrl);
}

/** A session on the Vortex as a whole, for commands such as SystemInfo's. */
export async function connectToBrowser(port) {
  const { webSocketDebuggerUrl } = await (
    await fetch(`http://127.0.0.1:${port}/json/version`)
  ).json();
  return sessionOn(webSocketDebuggerUrl);
}

/** A CDP session on the target at `webSocketDebuggerUrl`. */
async function sessionOn(webSocketDebuggerUrl) {
  const socket = new WebSocket(webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", reject, { once: true });
  });
  let lastId = 0;
  const pending = new Map();
  socket.addEventListener("message", ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.resolve(message);
    pending.delete(message.id);
  });
  // Vortex closing fails every evaluation still waiting, and every later one
  let closed = false;
  socket.addEventListener("close", () => {
    closed = true;
    for (const { reject } of pending.values()) {
      reject(new Error("Vortex closed"));
    }
    pending.clear();
  });
  /** Sends a CDP command to the page and gives its result. */
  const send = async (method, params = {}) => {
    if (closed) {
      throw new Error("Vortex closed");
    }
    const id = ++lastId;
    const reply = new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
    socket.send(JSON.stringify({ id, method, params }));
    const { result, error } = await reply;
    if (error !== undefined) {
      throw new Error(JSON.stringify(error));
    }
    return result;
  };
  /** Runs `func`, which must be self-contained, in the renderer with `arg` as JSON. */
  const evaluate = async (func, arg) => {
    const result = await send("Runtime.evaluate", {
      expression: `(${func.toString()})(${JSON.stringify(arg ?? null)})`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails !== undefined) {
      throw new Error(JSON.stringify(result.exceptionDetails.exception?.description));
    }
    return result.result.value;
  };
  return { evaluate, send, close: () => socket.close() };
}
