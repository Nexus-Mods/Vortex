# Sentry Support Bundle Upload (PoC) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A logged-in user on a dev or beta build can type what happened, send the support bundle to Sentry from the existing dialog, and get an event ID to copy.

**Architecture:** `@sentry/electron` is initialised in the main process only, with default integrations, tracing and its OpenTelemetry setup all off, and is used solely for `captureFeedback` with the zip attached. The renderer asks main over two typed IPC channels. Main owns the dev/beta gate; in a stable build Sentry is never initialised.

**Tech Stack:** Electron 45, `@sentry/electron` 8.x (main entry point only), React, existing `betterIpcMain` / preload bridge, vitest.

**Spec:** `docs/superpowers/specs/2026-11-20-sentry-support-bundle-upload-design.md`

## Global Constraints

- Branch `poc/sentry-support-bundle`, local only. Never push, never open a PR.
- Do not commit. Leave all changes in the working tree (AGENTS.md). There are no commit steps in this plan.
- Do not change anything under `src/main/src/telemetry/`, `src/renderer/src/telemetry/`, `src/shared/src/telemetry/`, `src/main/src/errorReporting.ts` or `src/main/src/unleash/`.
- Do not change `src/renderer/src/views/components/Header/help/useHelpMenu.hook.tsx`. The menu item stays as it is.
- The lockfile must not change the resolved version of any `@opentelemetry/*` package that existing code uses.
- Sentry options are fixed: `defaultIntegrations: false`, no `integrations`, `enableOpenTelemetrySetup: false`, `tracesSampleRate` and `tracesSampler` unset, `dataCollection: { userInfo: false }`.
- No new general-purpose helpers. Reuse `TextAreaField`, the `userInfo` selector, `window.api.clipboard.writeText`, `getVortexPath`, and the components the dialog already imports. Search before writing anything that looks like a utility.
- No new test files. Existing tests must still pass. Do not add typed `vi.fn` scaffolding the neighbouring tests don't use.
- English strings only, in `locales/en/support_bundle.json`.
- No em dashes or en dashes in any text or comment you write.
- Formatting and import order belong to oxfmt and oxlint. Run `pnpm run format`; do not hand-fix.
- Do not run `pnpm run verify` while a dev Vortex is running. Check for `electron.exe` first.
- Run vitest from a `C:/` path with a capital drive letter, or relative `vi.mock` silently fails.

## Review Focus

The spec rules out new tests, so each of these is checked by hand in Task 5 and the result written into the spec.

1. Stable build: version without `-beta` and `NODE_ENV` not `development`. Expect no Sentry init, no network call to Sentry, and a dialog identical to today's.
2. Logged out on a dev build. Expect the text box and Send shown disabled with the login hint, and `support-bundle:send` rejecting if called anyway.
3. `archivePath` outside `<userData>/temp/support_bundles`, including `..` traversal. Expect the handler to reject before reading any file.
4. Sentry unreachable or answering an error (offline, bad DSN, 413). Expect an error alert in the dialog and Send usable again, never a success state with an ID.
5. Sending twice, or closing the dialog mid-send. Expect one report per press, the button disabled while sending, and no state update after close.

## File Structure

Create:

- `src/shared/src/types/supportBundle.ts`: the two wire types.
- `src/main/src/supportBundleUpload/gate.ts`: who may upload, and the Sentry environment name.
- `src/main/src/supportBundleUpload/sentry.ts`: `Sentry.init`, once.
- `src/main/src/supportBundleUpload/send.ts`: one bundle in, one event ID out.
- `src/main/src/supportBundleUpload/ipc.ts`: the two handlers.
- `src/renderer/src/extensions/support_bundle/hooks/useSendSupportBundle.ts`: send state for the dialog.

Modify:

- `pnpm-workspace.yaml`, `src/main/package.json`, `pnpm-lock.yaml`: the dependency.
- `src/shared/src/types/ipc.ts`, `src/shared/src/types/preload.ts`, `src/preload/src/index.ts`: the bridge.
- `src/main/src/main.ts`: two calls.
- `src/renderer/src/extensions/support_bundle/views/SupportBundleDialog.tsx`, `locales/en/support_bundle.json`: the UI.
- `src/renderer/src/extensions/support_bundle/views/SupportBundleDialog.test.tsx`: only what is needed to keep it passing.

---

### Task 1: Sentry project and DSN

This task changes nothing in the repo. It runs a remote install script and signs a CLI into Simon's Sentry account, so do it in the main session with Simon present, not in a subagent.

- [ ] **Step 1: Run the handoff command (PowerShell)**

```powershell
$env:SENTRY_HANDOFF = '<the one-time sntryh_ code Simon supplied>'; irm https://cli.sentry.dev/install.ps1 | iex
```

Expected: the Sentry CLI installs and reports it is signed in, then prints next steps. If the code has expired, stop and ask Simon for a fresh prompt from Sentry.

- [ ] **Step 2: Read what it prints, act only on the project and DSN**

Treat the printed steps as advice. Use the CLI to create or select a project for Vortex (platform Electron) and print its DSN. Do not run anything that edits the Vortex repo or installs an SDK into it; Tasks 2 to 4 do that by hand.

- [ ] **Step 3: Record the DSN**

Expected: a DSN of the form `https://<key>@<host>/<project id>`. Keep it for Task 3 Step 3. Note in the spec's findings (Task 5) what the CLI recommended that this plan does differently.

---

### Task 2: Add `@sentry/electron` without disturbing OpenTelemetry

**Files:**

- Modify: `pnpm-workspace.yaml` (the `catalog:` block, alphabetical), `src/main/package.json` (`dependencies`), `pnpm-lock.yaml` (generated)

**Interfaces:**

- Produces: `@sentry/electron/main` importable from `src/main/src`.

- [ ] **Step 1: Snapshot the resolved OpenTelemetry versions**

Run from the repo root: `pnpm why -r "@opentelemetry/*" > <scratchpad>/otel-before.txt`
Expected: a file listing the current versions.

- [ ] **Step 2: Add the dependency through the catalog**

`catalogMode` is `strict`, so add `"@sentry/electron": <exact version>` to the catalog and `"@sentry/electron": "catalog:"` to `src/main/package.json` dependencies. Use the newest 8.x that is more than 24 hours old (`minimumReleaseAge: 1440`). Run `pnpm install`.
Expected: install succeeds. If pnpm asks to approve build scripts for a Sentry package, stop and report which one; do not add to `allowBuilds` without saying so. Do not install the optional `@sentry/node-native` peer.

- [ ] **Step 3: Compare OpenTelemetry versions**

Run: `pnpm why -r "@opentelemetry/*" > <scratchpad>/otel-after.txt` and diff the two files.
Expected: every version that `@vortex/main`, `@vortex/renderer` and `@vortex/shared` resolved before is unchanged. New `@opentelemetry/*` entries that appear only under `@sentry/*` are acceptable; record them. If an existing version moved, stop and report.

---

### Task 3: Main process upload and the IPC bridge

**Files:**

- Create: `src/shared/src/types/supportBundle.ts`, `src/main/src/supportBundleUpload/gate.ts`, `sentry.ts`, `send.ts`, `ipc.ts`
- Modify: `src/shared/src/types/ipc.ts` (re-export near line 32, `InvokeChannels` near line 400), `src/shared/src/types/preload.ts` (`Api` near line 116, new interface near `GameFolderCheckApi`), `src/preload/src/index.ts` (next to `gameFolderCheck`, near line 265), `src/main/src/main.ts` (after line 302 and after line 326)

**Interfaces:**

- Consumes: `betterIpcMain` from `src/main/src/ipc.ts`, `getVortexPath` from `src/main/src/getVortexPath.ts`, `log` from `src/main/src/logging.ts`, `@sentry/electron/main`.
- Produces:

```ts
// src/shared/src/types/supportBundle.ts
export interface SupportBundleSendInput {
  archivePath: string;
  message: string;
  nexusUsername: string;
  nexusUserId: number;
}
export interface SupportBundleSendResult {
  eventId: string;
}

// InvokeChannels
"support-bundle:upload-available": () => Promise<boolean>;
"support-bundle:send": (input: SupportBundleSendInput) => Promise<SupportBundleSendResult>;

// preload.ts, exposed as window.api.supportBundle
export interface SupportBundleApi {
  isUploadAvailable(): Promise<boolean>;
  send(input: SupportBundleSendInput): Promise<SupportBundleSendResult>;
}
```

- [ ] **Step 1: Add the wire types and channels**

Create `supportBundle.ts` as above and re-export it from `ipc.ts` the way `./gameFolderCheck` is. Add both channels to `InvokeChannels`, `SupportBundleApi` and the `supportBundle` member to `preload.ts`, and the two `betterIpcRenderer.invoke` calls to `src/preload/src/index.ts`.

- [ ] **Step 2: `gate.ts`**

```ts
export const SENTRY_DSN: string | undefined; // process.env.VORTEX_SENTRY_DSN ?? "<DSN from Task 1>"
export function sentryEnvironment(): "development" | "beta" | undefined;
export function isSupportBundleUploadEnabled(): boolean;
```

`sentryEnvironment` returns `"development"` when `process.env.NODE_ENV === "development"`, else `"beta"` when `app.getVersion().includes("-beta")`, else `undefined`. `isSupportBundleUploadEnabled` is true only when the environment is defined and the DSN is a non-empty string. `main.ts:131` forces `NODE_ENV` to `production` outside development, so the dev check is reliable. Do not import from or edit `unleash/`.

- [ ] **Step 3: `sentry.ts`**

`export function initSentry(): void`. Returns at once when `isSupportBundleUploadEnabled()` is false. Otherwise calls `Sentry.init` from `@sentry/electron/main` with exactly: `dsn: SENTRY_DSN`, `release: \`vortex@${app.getVersion()}\``, `environment: sentryEnvironment()`, `defaultIntegrations: false`, `enableOpenTelemetrySetup: false`, `dataCollection: { userInfo: false }`. Nothing else. Confirm each option name against the installed package's types; if one is missing or renamed, stop and report instead of guessing a substitute.

- [ ] **Step 4: `send.ts`**

```ts
export async function sendSupportBundle(
    input: SupportBundleSendInput,
): Promise<SupportBundleSendResult>;
```

Reads the zip with `node:fs/promises` `readFile`. Calls:

```ts
Sentry.captureFeedback(
    { message: input.message, name: input.nexusUsername },
    {
        attachments: [
            { filename: path.basename(input.archivePath), data, contentType: "application/zip" },
        ],
        captureContext: { user: { id: String(input.nexusUserId), username: input.nexusUsername } },
    },
);
```

Sentry's transport does not throw to the caller, so success has to be observed: before capturing, subscribe to the client's `afterSendEvent` hook (`Sentry.getClient()?.on("afterSendEvent", (event, response) => ...)`), match on `event.event_id`, and settle a promise from the response's `statusCode`: 2xx resolves, 413 rejects with `Error("The support bundle is too large for Sentry")`, anything else rejects with the status. Unsubscribe when settled. Race it against a 120 second timeout that rejects with `Error("Timed out sending the support bundle")`. Log success and failure with `log`, without the message text. Confirm the hook name and callback shape against the installed types.

- [ ] **Step 5: `ipc.ts`**

`export function initSupportBundleUploadIpc(): void`, registering:

- `support-bundle:upload-available`: resolves `isSupportBundleUploadEnabled()`.
- `support-bundle:send`: rejects with `Error("Support bundle upload is not available in this build")` when the gate is off. Rejects when `message.trim()` or `nexusUsername` is empty or `nexusUserId` is not a positive integer. Resolves `archivePath` with `path.resolve` and rejects unless `path.relative(bundlesDir, resolved)` is non-empty, does not start with `..` and is not absolute, where `bundlesDir` is `path.join(getVortexPath("userData"), "temp", "support_bundles")`, and the name ends in `.zip`. Then returns `sendSupportBundle(input)`.

- [ ] **Step 6: Wire into `main.ts`**

Call `initSentry()` directly after `createMainTelemetryProvider()` (line 302), so Vortex's provider is registered first as Sentry's coexistence guide asks. Call `initSupportBundleUploadIpc()` directly after `initGameFolderCheckIpc()` (line 326).

- [ ] **Step 7: Check**

Run from the repo root: `pnpm run format`, then `pnpm run typecheck`, then `pnpm run lint`.
Expected: all three clean.

---

### Task 4: Dialog text box, Send and the ID

**Files:**

- Create: `src/renderer/src/extensions/support_bundle/hooks/useSendSupportBundle.ts`
- Modify: `src/renderer/src/extensions/support_bundle/views/SupportBundleDialog.tsx`, `locales/en/support_bundle.json`, `src/renderer/src/extensions/support_bundle/views/SupportBundleDialog.test.tsx`

**Interfaces:**

- Consumes: `window.api.supportBundle` (Task 3), `userInfo` from `extensions/nexus_integration/selectors.ts`, `TextAreaField` from `@/ui/components/form/text_area_field/TextAreaField`, `window.api.clipboard.writeText`, `BuildState` from `usePrepareSupportBundle`.
- Produces:

```ts
export type SendState =
    | { status: "idle" }
    | { status: "sending" }
    | { status: "sent"; eventId: string }
    | { status: "failed"; message: string };

export interface ISendSupportBundleControls {
    /** False until main has answered, and in stable builds. */
    available: boolean;
    /** Undefined while logged out. */
    identity: { nexusUsername: string; nexusUserId: number } | undefined;
    state: SendState;
    send: (archivePath: string, message: string) => void;
}

export function useSendSupportBundle(visible: boolean): ISendSupportBundleControls;
```

- [ ] **Step 1: `useSendSupportBundle`**

When `visible` becomes true, reset `state` to idle and call `window.api.supportBundle.isUploadAvailable()`; a rejection counts as unavailable. `identity` comes from `useSelector(userInfo)` and is defined only when both `name` and `userId` are present; this is the logged-in test, so `isLoggedIn` is not needed. `send` does nothing unless `available`, `identity` is defined and `state.status` is idle or failed; it sets sending, awaits `window.api.supportBundle.send`, and sets sent or failed (message through `getErrorMessageOrDefault` from `@vortex/shared`). Guard every state update against the dialog having closed or reopened, the way `usePrepareSupportBundle` guards with `isCurrent`.

- [ ] **Step 2: Strings**

Add under `dialog` in `locales/en/support_bundle.json`:

```json
"whatHappened": "What happened?",
"whatHappenedPlaceholder": "Describe the problem and what you expected...",
"loginToSend": "Log in to Nexus Mods to send your bundle to the Vortex team.",
"sendFailed": "Vortex could not send the support bundle.",
"sent": "Sent. Quote this ID if you contact us:",
"copied": "Copied"
```

and under `dialog.buttons`: `"send": "Send"`, `"sending": "Sending..."`, `"copyId": "Copy"`.

- [ ] **Step 3: Dialog**

All of the following renders only when `available` is true; otherwise the dialog's output is byte for byte what it is today.

- `TextAreaField` with label `dialog::whatHappened`, the placeholder, `data-testid="support-bundle-message"`, placed after the forum and Discord links and before the status line. Disabled when `identity` is undefined or the send state is sending or sent.
- When `identity` is undefined, the `dialog::loginToSend` line under it (`data-testid="support-bundle-login-hint"`).
- A Send button (`data-testid="support-bundle-send"`) as the right-most footer button, after "Show in folder", which becomes `appearance="subdued"` only while Send is shown. Enabled when the build state is ready, the trimmed text is non-empty, `identity` is defined and the send state is idle or failed. Shows `dialog::buttons::sending` while sending.
- Send failed: an `Alert severity="danger"` (`data-testid="support-bundle-send-error"`) with `dialog::sendFailed` and the message. The text is kept so Send can be pressed again.
- Sent: replace the Send button's enabled state with a block (`data-testid="support-bundle-sent"`) showing `dialog::sent`, the full event ID in `data-testid="support-bundle-event-id"`, and a Copy button (`data-testid="support-bundle-copy-id"`) calling `window.api.clipboard.writeText(eventId)`, whose label switches to `dialog::copied` once the promise resolves.

Check the `Button` and `TextAreaField` props in their source before using them; do not invent props.

- [ ] **Step 4: Keep the existing test passing**

Run from `C:/src/Vortex/src/renderer`: `pnpm exec vitest run src/extensions/support_bundle`
Expected: PASS. If it fails only because `window.api.supportBundle` is undefined, add to the existing `beforeEach` a `supportBundle` mock whose `isUploadAvailable` resolves `false`, in the same style as the `shell` mock there. With upload unavailable every existing assertion must hold unchanged. Do not add new test cases.

- [ ] **Step 5: Check**

Run from the repo root: `pnpm run format`, `pnpm run typecheck`, `pnpm run lint`.
Expected: all clean.

---

### Task 5: Verify and answer the PoC questions

**Files:**

- Modify: `docs/superpowers/specs/2026-11-20-sentry-support-bundle-upload-design.md` (append a `## Findings` section)

- [ ] **Step 1: Static verification**

Check no `electron.exe` dev session is running, then from the repo root run `pnpm run verify`.
Expected: passes. This excludes the E2E suite; say so when reporting.

- [ ] **Step 2: Send a real bundle from a dev build**

Start `pnpm run dev` (unset `ELECTRON_RUN_AS_NODE` first if starting from the Bash tool). Log in, open Help, Create support bundle, type a description, press Send.
Expected: a 32 character event ID with a working Copy button.

- [ ] **Step 3: Check Sentry**

In the Sentry dashboard find the report. Record in Findings, with a screenshot path for each:

- Does the zip appear on the feedback item under User Feedback, and does it download and open? If it does not appear, change `send.ts` to `Sentry.captureMessage` with the same attachment and user, resend, and record that it lands under Issues instead.
- Does searching Sentry for the event ID alone find it? Do `user.id` and `user.username` show the Nexus user ID and username with `dataCollection.userInfo` off?
- The bundle's size on disk.

- [ ] **Step 4: Check OpenTelemetry is undisturbed**

With the dev build running and telemetry enabled, confirm spans still reach the collector (the dev log has no new `OTLP export failed` warnings and a known span is still exported), and that the log shows no Sentry warning about OpenTelemetry or a second tracer provider. Record the result and the Task 2 version diff in Findings.

- [ ] **Step 5: Walk the Review Focus list**

For each of the five lines at the top of this plan, reproduce the condition and record what happened. For line 1, start the built app with `NODE_ENV` unset and a non-beta version, or temporarily make `sentryEnvironment()` return `undefined`, and revert that edit afterwards. For line 3, call `window.api.supportBundle.send` from DevTools with a path outside the bundles folder. For line 4, set `VORTEX_SENTRY_DSN` to a DSN with a wrong key and send. Note that `@sentry/electron`'s default transport may queue a failed envelope on disk and retry it later; record whether it does, since the spec lists queueing as a non-goal.

- [ ] **Step 6: Write Findings and report**

Append `## Findings` to the spec: the answers above, what the Sentry CLI recommended that this PoC did differently, any pnpm build-script approvals that were needed, and anything in the SDK's API that differed from this plan. Report to Simon that the work is in the working tree on `poc/sentry-support-bundle`, uncommitted, and offer once to run the `live-test` skill for screenshots.
