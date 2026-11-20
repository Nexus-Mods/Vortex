# Support bundle upload to Sentry (proof of concept)

Date: 2026-11-20. Branch: `poc/sentry-support-bundle`, local only, off `master`.

## Intent

The support bundle dialog builds a zip of logs, state and crash dumps, and the user has to send
it to us by hand. The next iteration is a "What happened?" text box and a Send button, with the
bundle uploaded for them. This PoC finds out whether Sentry suits that job, both as a place to
receive bundles and as something to implement against. It is done when a bundle sent from a dev
build of Vortex can be opened as an attachment in the Sentry dashboard, next to the text the
user typed.

## Goals

- A text box and a Send button in the existing support bundle dialog.
- The zip Vortex already builds is uploaded to Sentry together with the text.
- After sending, the user sees an ID they can copy and quote when they contact us.
- Sentry is set up the way its docs recommend for an Electron app, as far as that is possible
  while only using it for this one job.
- Upload is available in dev builds and beta builds only.
- Upload needs a logged-in Nexus Mods user, and every report carries their username and user
  ID so we can tell whose it is.

## Non-goals

- Retry, queueing or resumable upload.
- Consent or privacy wording, and any locale other than English.
- A public issue list. The ID is for quoting to us, not for the user to look anything up.
- Replacing the forum and Discord route. "Show in folder" and both links stay.
- Shrinking the bundle. No bundle has been over 20MB since the feature shipped, against a
  40MB request limit. Optimise later if that changes.
- New tests beyond keeping the existing ones passing. It is a PoC.

## Anti-goals

- Touching the OpenTelemetry and ClickStack setup. Nothing under `src/main/src/telemetry/`,
  `src/renderer/src/telemetry/` or `src/shared/src/telemetry/` changes, and neither does
  `src/main/src/errorReporting.ts`. `@opentelemetry/*` versions resolved for existing code do
  not change.
- Sentry capturing anything other than this one upload: no error or crash capture, no tracing,
  no breadcrumbs, no screenshots, no session tracking.
- Any Sentry code running in a stable build.
- Pushing the branch or opening a PR.

## Constraints

- The renderer does not talk to Sentry. It asks main over IPC, and main does the upload. The
  Sentry SDK is initialised in main only.
- New code follows the existing feature-folder shape in main (`gameFolderCheck/ipc.ts`), with
  channels typed in `src/shared/src/types/ipc.ts` and exposed through the preload.
- Sentry allows 40MB for a compressed request and 200MB of uncompressed attachments per event.
  Over that it answers 413 and drops the data.
- `@sentry/electron` 8.x needs Electron 35 or later. Vortex is on 45.

## Approaches

1. `@sentry/electron`, initialised in main, feedback only. Chosen. The official SDK with
   `Sentry.init`, default integrations off, its OpenTelemetry setup off and tracing unset, used
   only for `captureFeedback` with the zip attached. This is Sentry's documented setup with the
   parts Vortex already covers turned off, and the same package a wider move would build on.
2. `@sentry/electron` with its defaults, in main, renderer and preload. The fullest test, but it
   starts capturing errors and native crashes next to the existing reporting. That is the
   "replace OTel and ClickStack" evaluation, which this is not.
3. `@sentry/core` with a hand-built client and transport. Smallest footprint and no
   OpenTelemetry anywhere in the dependency tree, but off Sentry's documented path, so it says
   little about a real implementation.
4. Hand-written envelope, no dependency. Least code, same objection as 3, and we would own the
   envelope format.

Simon first picked 3, then asked for the PoC to follow Sentry best practice and test the
implementation as well, and picked 1. Approach 2 is where to go next if we look at replacing
the custom OTel and ClickStack setup.

## Design

### Gate

Upload is on when `process.env.NODE_ENV === "development"` or the app version contains `-beta`
(the same test `src/main/src/unleash/client.ts` uses for its channel). Main is the only place
that decides. When the gate is off, Sentry is never initialised, the send handler rejects, and
the dialog looks exactly as it does today.

### Main: `src/main/src/supportBundleUpload/`

- `gate.ts`: `isSupportBundleUploadEnabled()`, and `sentryEnvironment()` returning
  `"development"` or `"beta"`.
- `sentry.ts`: `initSentry()`, called once from `main.ts` after the OTel provider is created,
  and only when the gate is on. It calls `Sentry.init` from `@sentry/electron/main` with:
    - `dsn` from `VORTEX_SENTRY_DSN`, falling back to a constant (the `COLLECTOR_URL` pattern). A
      DSN is not a secret. With no DSN, init is skipped and the gate reports off.
    - `release` as `vortex@<app version>` and `environment` from the gate.
    - `defaultIntegrations: false` and no integrations added.
    - `enableOpenTelemetrySetup: false`, with `tracesSampleRate` and `tracesSampler` left unset,
      as Sentry's guide for apps with their own OpenTelemetry says.
    - `dataCollection: { userInfo: false }`, so Sentry does not infer IP address or identity.
- `send.ts`: reads the zip, calls `Sentry.captureFeedback({ message, name: nexusUsername }, {
attachments: [{ filename, data, contentType: "application/zip" }], captureContext: { user: {
id: String(nexusUserId), username: nexusUsername } } })`, waits for Sentry's response to that
  event through the client's `afterSendEvent` hook (the SDK does not throw transport errors to
  the caller), and returns the event ID. Setting Sentry's `user` is its recommended way to say who an event belongs to,
  and makes reports searchable by `user.id` and `user.username`. It is set for this one event
  only, not on the global scope. If the flush times out or Sentry answers with an error, it throws, with 413
  reported as "bundle too large for Sentry".
- `ipc.ts`: `initSupportBundleUploadIpc()`, called from `main.ts`. Two handlers:
    - `support-bundle:upload-available` resolving to a boolean.
    - `support-bundle:send`, taking `{ archivePath, message, nexusUsername, nexusUserId }` and
      resolving to `{ eventId }`. Both identity fields are required. It rejects when the gate is
      off, and rejects an `archivePath` outside `<userData>/temp/support_bundles`.

### Bridge

- Both channels in `src/shared/src/types/ipc.ts`.
- `window.api.supportBundle.isUploadAvailable()` and `window.api.supportBundle.send(...)` in
  `src/shared/src/types/preload.ts` and `src/preload/src/index.ts`.

### Renderer: `src/renderer/src/extensions/support_bundle/`

The dialog still starts building the zip when it opens. When it opens it also asks main whether
upload is available. If not, nothing below is rendered.

- A "What happened?" textarea sits under the intro and can be typed in while the zip builds.
- A Send button is enabled once the zip is ready, the text is not empty and a Nexus Mods user
  is logged in. The username and user ID come from the `userInfo` selector, the same source the
  bundle manifest uses.
- With nobody logged in, the textarea and Send are shown but disabled, with a line saying "Log
  in to Nexus Mods to send your bundle to the Vortex team." "Show in folder" still works.
- While sending, the button shows a spinner. On failure an alert shows the error and Send can
  be pressed again.
- On success the dialog shows "Sent. Quote this ID if you contact us:", the ID, and a Copy
  button.
- "Show in folder" and the forum and Discord links stay as they are.

```
Create support bundle
  Vortex is packaging its log files ...
  What happened?
  [ textarea                                   ]
  Your support bundle is ready.
                      [Close] [Show in folder] [Send]

after sending:
  Sent. Quote this ID if you contact us:
  3f2a9c1e8b7d4c5aa1b2c3d4e5f60718   [Copy]
```

### Reuse, not new utilities

The PoC adds no general-purpose helpers. Everything below already exists and is used as is:

- Text box: `TextAreaField` from `@/ui/components/form/text_area_field`.
- Logged-in check and identity: `userInfo` from `extensions/nexus_integration/selectors.ts`.
  Having both a username and a user ID there is the logged-in test, since those are what the
  report needs.
- Copy: `window.api.clipboard.writeText`, as `MessageBox` and `ModPropertyValue` do.
- Buttons, alert, spinner, modal: the components the dialog already imports.
- Path check in main: `getVortexPath` from `src/main/src/getVortexPath.ts`.
- Dev check: `process.env.NODE_ENV === "development"`, as `gameFolderCheck/ipc.ts` does.

The one piece with no existing shared home is the beta check. `unleash/client.ts` does it
inline and privately (`appVersion.includes("-beta")`). The PoC repeats that one expression in
`gate.ts` rather than refactoring Unleash; pulling both onto a shared helper is a clean-up for
if this ships. Before writing anything that looks like a helper, search for an existing one.

### The ID

The Sentry event ID that `captureFeedback` returns, 32 hex characters, shown in full.

### Sentry account setup

First build step: run Sentry's handoff command (PowerShell form) with the one-time code Simon
supplied. It installs the Sentry CLI on this machine and signs it into his account. Use it to
create or pick a project and read its DSN. Read what it prints for setup advice, but do not let
it edit Vortex; the wiring is the design above.

## What the PoC has to answer

These are unknown until a real bundle is sent, and they are the point of the exercise:

- Does the zip show up on the feedback item in Sentry's User Feedback page, and can it be
  downloaded? Sentry's docs do not say. If it does not, fall back to `captureMessage` with the
  attachment (it lands under Issues) and record that.
- Can a report be found in Sentry from the event ID alone?
- Does adding `@sentry/electron` change any `@opentelemetry/*` version the existing code
  resolves, and does the global tracer provider stay ours after `Sentry.init`? Check the
  lockfile diff, and check in a running dev build that spans still reach the collector.
- What does `pnpm` need to allow for the new packages (build scripts, optional native peer)?

## My calls, not Simon's

- The gate reads `NODE_ENV` and the version string rather than an Unleash flag. A flag would
  let it be switched without a release, and is the obvious next step if this goes further.
- When the gate is off the dialog hides the new controls rather than showing them disabled.
- Folder name `supportBundleUpload`, and the channel names.
- DSN from an env var with a constant fallback.
- Send needs non-empty text.
- The full 32-character event ID rather than a shortened one.
- No email is sent, and Sentry's own user info collection is off. The explicit `user` must
  still come through with that off; check it on the first report.
- Logged out, the new controls are shown disabled with a hint rather than hidden, so the user
  learns that logging in is what unlocks sending.
- The "Create support bundle" menu item stays enabled when logged out. Disabling it would take
  the existing build-and-send-by-hand route away from logged-out users, in stable builds too,
  and people who cannot log in are among those most likely to need a bundle.
- The doc and code are left uncommitted in the working tree, as AGENTS.md asks.

## Left to the builder

- The exact `@sentry/electron` version and how it is added to the pnpm catalog.
- Confirming the option names above against the installed version's types; they come from
  Sentry's docs and the SDK source on 2026-11-20.
- Copy for the new strings in `locales/en/support_bundle.json`.
- Whether the existing dialog tests need small updates for the new buttons.

## Findings

From a dev build on 2026-11-20, `@sentry/electron` 8.4.0, Sentry project `nexus-mods-y0/vortex` (EU region).

### It works

- A 3.0 MB bundle sent from the dialog arrived in Sentry as a User Feedback item with the text, release `vortex@1.0.0`, environment `development`, and the zip as an attachment. Downloaded back through Sentry's API it is byte for byte the local file (same SHA-1).
- The report carries the Nexus user ID as `user.id` and the username as `user.username`, with `dataCollection.userInfo` off. No email and no IP address are stored.
- The dialog shows the 32 character event ID and Copy puts it on the clipboard.
- The second 3.1 MB send took about half a second from pressing Send to the ID showing.

### Things to know before going further

- Sentry filed the first report as spam. With the organisation's generative AI features on, Sentry runs every feedback message through a language model that decides whether it is "likely to be spam", and files spam under a separate Spam heading with no alert. Sentry publishes no definition beyond that and gives no reason per item. The setting ("Enable Spam Detection", `sentry:feedback_ai_spam_detection`) is on by default for a new project. It is meant for public feedback widgets; for reports from logged-in users it should be off. Simon turned it off on 2026-11-20, and a second report sent afterwards (VORTEX-2) landed in the normal inbox as new, with its 3.1 MB attachment. That send also ran with `enableRuntimeChannelInjection: false` in place.
- HTTP 200 does not mean stored. Sentry's ingest endpoint answered 200 to an upload with a wrong key and then dropped it. The dialog can only know Sentry received the upload, not that the report exists. The same would apply to anything Sentry drops after receipt (quota, inbound filters). There is no way for the client to confirm storage.
- The event ID is not a universal lookup key. Sentry's organisation-wide "find event by ID" endpoint does not find a feedback event. The project-scoped event and attachment endpoints do, and the feedback item links to it. Whether the dashboard search box finds a feedback item by event ID still needs checking by hand. The reliable search keys are `user.id` and `user.username`.
- Sentry records an approximate location (country and city) for the sender from the connecting IP, even with user info collection off and no IP stored. Worth a privacy decision before any real users.
- The SDK's `init` does more than expected by default: it registers a privileged `sentry-ipc` protocol for renderers and uses a transport that queues failed uploads on disk and retries them. The PoC sets `ipcMode: Classic` and the plain `makeElectronTransport` to avoid both. A wider rollout that initialises Sentry in the renderer would want the defaults back.
- Bundle size is not a concern yet: 3 MB here against a 40 MB request limit.

### The reference shown to the user (changed after the first tests)

- The dialog now shows a short code generated by Vortex, such as `VTX-J7FW-E2DB`, instead of the 32 character event ID. Simon asked for this after finding that pasting the raw event ID into Sentry's feedback search finds nothing.
- Sentry cannot supply a short ID itself. The upload response holds only the event ID. The `VORTEX-n` number is assigned later during processing and can only be read with an authenticated API call, which the app cannot make.
- The code is sent as a `support_ref` tag and as a last line of the message ("Reference: VTX-..."). Checked against Sentry's feedback search with a third report (VORTEX-3): the bare code, the code in lower case, a fragment of it and `support_ref:<code>` all find the report.
- The event ID still works with an `id:` prefix (`id:<event ID>`), and is written to the Vortex log next to the reference.
- The code is 8 characters from a 31 character alphabet with no 0, O, 1, I or L. It is random, not checked for uniqueness against earlier reports.

### From the independent review of the diff

- Fixed: with `defaultIntegrations: false` the SDK's client still installed process-wide module load hooks in main. `enableRuntimeChannelInjection: false` turns that off.
- Not fixed, matters before this ships: `@sentry/electron` is a runtime dependency that main does not bundle, so every installer, stable included, would carry its dependency tree. That includes the `sentry` CLI package (about 15 MB) and a native `.node` file from `oxc-parser`, which may matter for signing. Compare packaged size before and after, and consider bundling Sentry into main.
- Not fixed: main imports `@sentry/electron/main` at startup even when the gate is off. Nothing runs, but stable builds pay the load cost. A dynamic import inside `initSentry` and `sendSupportBundle` would remove it.
- Not fixed, minor: the 120 second limit covers the whole upload, so a slow large upload can show a failure while still sending, and a resend then makes two reports. The `sentry-ipc` listeners that Classic mode registers let a renderer push scope data onto main. The bundles folder path is written out in both main and the renderer. On reopening the dialog, the previous text can show for one frame.
- None of this has run in a packaged (asar) build.

### OpenTelemetry

- Adding `@sentry/electron` changed no resolved `@opentelemetry/*` version. `@sentry/opentelemetry` arrives as a transitive dependency and resolves to the existing `@opentelemetry/api` 1.9.1.
- `enableOpenTelemetrySetup` defaults to `false` in this SDK version and the SDK only registers a tracer provider when it is true, so Vortex's provider stays the only one. The dev log showed no `OTLP export failed` warnings and no Sentry warnings. Spans reaching the collector was not checked end to end.

### Sentry's agent setup flow

- The handoff installs the Sentry CLI to `~/.local/bin`, signs it in, and installs a `sentry-cli` skill into `~/.claude/skills`. PATH was left alone on request. The first handoff code had expired; the second worked.
- Sentry's guide recommends turning on errors, tracing, logs and Session Replay by default, in main, renderer and preload. The PoC did none of that on purpose. That is approach 2 in this doc.
- No pnpm build-script approvals were needed. The optional `@sentry/node-native` peer was not installed.

### Differences from the plan

- `ipcMode` and `transport` set as above.
- Errors are thrown as `VortexError`, otherwise they cross IPC as "Unknown error thrown: Error ...".
- The login hint uses `TextAreaField`'s existing `hints` prop.

### Checked by hand

- Paths outside the bundles folder, `..` traversal, a non-zip name, empty text and a missing user are all rejected by main.
- Sentry unreachable: the dialog shows an error, keeps the text and re-enables Send.
- Two rapid clicks on Send produced one upload. Send and the text box are disabled once sent.
- `pnpm run verify` passes (not the E2E suite).

### Not checked

- A stable build. The gate is by code reading only: with `NODE_ENV` not `development` and no `-beta` in the version, `initSentry` returns before `Sentry.init` and the dialog hides the new controls. The existing dialog tests run with upload unavailable and pass unchanged.
- The logged-out state in the running app. The dev profile was logged in and was left that way.
- Closing the dialog mid-send.
- How the feedback item and its attachment look in the Sentry dashboard itself. Everything above was read through Sentry's API.
