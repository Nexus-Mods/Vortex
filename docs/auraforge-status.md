# AuraForge development status

This is the Windows fork's implementation and verification record as of 16 December 2026. Use it to decide what can be tested today and what still needs evidence before relying on recovery.

| Phase | Current decision | Evidence still needed |
| --- | --- | --- |
| 0 · Fork and inventory | Complete for development. The GitHub fork preserves [Vortex](https://github.com/Nexus-Mods/Vortex) ancestry. Current work is local on `auraforge`. | Importing an inventory into a clean installation is later work. |
| 1 · Portable isolation | Passed targeted development checks. | Standalone packaged move across volumes, exhaustive write audit and broader type and regression checks. |
| 2 · History and recovery | Implemented for the flows below. Desktop navigation and disposable checks passed. Live-game acceptance is open. | Real installer and deployment integration, interruption and recovery between file and database writes, external conflicts and controlled Cyberpunk validation. |
| 3 · Interface | [Detailed plan](auraforge-phase-3.md) ready. No redesign delivered yet. | Visual review and workflow checks at each milestone. |

## Running this checkout

Double-click `AuraForge.bat`. Choose **B** to build the main process, preload bridge and renderer in sequence and open the desktop app. **R** reopens the most recent build. **Q** exits. B is selected automatically after eight seconds. Close the previous session before building and keep its console open while testing.

The launcher requires the prepared checkout, Python, the private Node runtime, installed dependencies and generated assets. It does not create a release. The local smoke harness also depends on disposable fixtures outside version control. Keep `AuraForgeData/` private.

The earlier unrestricted verification coincided with two freezes and a Windows report of a 36-second filesystem stall. The cause was never established. Use the guarded stages one at a time. Stop on failure or desktop symptoms. Do not retry automatically or use repository-wide Nx verification on this machine while the cause remains unresolved.

- The Windows job caps CPU at 10%. Main and preload builds use a 1 GiB job budget. Renderer and Electron stages use 3 GiB. Renderer compilation uses one worker and omits the separate type checker.
- The guard checks memory headroom and samples average disk latency on the project and system volumes. Timed stages stop on a sample above 100 ms. Interactive desktop sessions retain job limits but skip the repeated latency check and short timeout to avoid termination during saves. Keep games outside the guarded job.
- The successful checks do not prove the cause of the freezes is fixed. A clean renderer build does not establish type correctness.

## Phase 1 evidence

The portable entry runs before application imports. The normal profile is `AuraForgeData/Profile/`. Main and renderer share its startup settings. The fork uses its own app identity, blocks upstream self-update and does not claim Windows download links or login startup. Optional development extension downloads and the default debug port require opt-in.

Real Electron resolved seven app paths inside a disposable tree. First launch, relocation, a disconnected profile junction and a full hidden desktop restart were tested. The relocated database retained its identity. The two redirected AppData locations stayed empty and 15 selected folder/file and registry checks were unchanged. This test reused checkout dependencies with GPU acceleration disabled. A packaged release and every possible Windows write remain unverified.

## Phase 2 behavior and limits

| Surface | Available today | Boundary |
| --- | --- | --- |
| History | Search by game, mod, profile or event. Filter mods, plugins, load orders and deployments. Undo is marked complete after its handler resolves. | A recorded event may be informational, expired or no longer safe to reverse. |
| Retention | Mod and plugin activity across games shares 20 recent operation slots. Linked steps with one recovery ID share a slot. Each game/profile separately retains 10 observed plugin reorder checkpoints. | Grouping depends on the events emitted. Multiple independent transitions may occupy separate slots. Expired rows remain visible. |
| Enable and disable | A group in one profile transition can be reviewed and reversed together. Version, installation identity and current state are checked. | A 250-mod test used simulated dispatch. Live bulk changes still need validation. |
| Recovery cache | Installed staging folders are copied and verified with SHA-256 before supported removals. The cache reports recorded file bytes. Clear lists affected restores and asks for confirmation. Prepared and partial records remain available for review. | Reported bytes exclude metadata and filesystem overhead. Clearing leaves activity records but removes the selected backup files. Restoring a missing mod is per item and leaves deployment pending. |
| Revert update | A same-ID replacement using the same staging folder can bind the successor to its backup. Rollback checks identity and file digests, preserves the current version through removal and restores the previous one. | Requires a linked successor and intact files. Older unlinked backups cannot automatically reverse an update. Removal and restore are separate steps. |
| Restore deployment | The first successful checkpoint establishes a baseline. The newest eligible checkpoint can restore its predecessor through the deployment or purge service. The preview lists selection changes. The resulting ownership mapping is checked and a mismatch leaves pending changes. | The digest describes file paths and owners. It cannot restore arbitrary file contents, saves, unrelated settings or external changes. Service callbacks were simulated. |
| Plugin order | Same-list reorders record the prior and resulting order. Restore checks the game, profile and current sequence. | Changes to membership, manual LOOT-only policy, ordering locks and imported order files require separate work. |

### Navigation regression resolved

History previously stayed visible when another page became active. Opening Design System made the overlap easy to reproduce. History now forwards `active` and `pageId` to the shared `Page`. The hidden desktop replay showed exactly one visible destination at each step from History to Design System, Downloads, Games, Design System and back to History. The owner confirmed the fix. Keep this sequence when changing the shell.

### Verification record

- Disposable files covered modified sources, tampered copies, existing destinations, recovery after reopen, clearing, expiry and same-ID rollback with a simulated removal callback.
- Simulated state and service tests covered stale versions, repeated undo, grouped history, deploy/purge and a mismatched ownership mapping.
- Hidden desktop checks verified History navigation, the deployment filter, sample cache size, the impact warning and Cancel. Some inherited game and tool discovery errors remain. Investigate the relevant game entry before enabling live writes.
- No real mod installation, update, removal, deployment, purge or rollback was performed for these checks.

## Next acceptance work

1. Exercise the real installer and deployment services on a disposable game tree. Include a same-ID update, an edited file, a missing archive, a partial batch and a failed deployment. Compare content, profile flags, pending state and ownership before and after each rollback.
2. Interrupt a disposable exchange after backup, after removal and after file restore before registration. Reopen, inspect both versions and verify a recovery path without overwriting unknown files. Record any manual recovery still needed.
3. For the first authorized live test, use Cyberpunk 2077 alone. Close Vortex, compare with the saved working baseline and stop if unrelated changes are unexplained. Use separate staging and a single reversible cosmetic mod. Verify deploy, launch outside the guarded job, undo and compare again. Preserve existing configuration and saves. Keep Starfield untouched.
4. Record the build, fixtures, result and remaining discrepancies. Visual work can proceed on disposable data while live acceptance is pending.

## Key Files

- `AuraForge.bat`, `dev/windows/guard.py` and `dev/windows/stages.cjs` implement guarded desktop testing.
- `src/main/src/portable.ts` and `src/main/build-portable.mjs` establish paths before application startup.
- `src/renderer/src/extensions/history_management/HistoryPage.tsx` and `src/renderer/src/extensions/history_management/HistoryDialog.tsx` render the timeline and confirmations.
- `src/renderer/src/extensions/history_management/timeline.ts` and `src/renderer/src/extensions/history_management/recoveryStore.ts` implement retention and file protection.
- `src/renderer/src/extensions/history_management/deploymentActions.ts` and `src/renderer/src/extensions/history_management/deploymentCheckpoint.ts` handle checkpoint eligibility and restoration.
- `dev/windows/history-check.cjs` and `dev/windows/recovery-check.cjs` contain the focused regression cases.
