import * as path from "path";

import { VortexGameId } from "@vortex/shared";
import PromiseBB from "bluebird";
import type { TFunction } from "i18next";
import type { IniFile } from "vortex-parse-ini";
import IniParser, { WinapiFormat } from "vortex-parse-ini";

import { log } from "../../logging";
import type { IExtensionApi, IExtensionContext } from "../../types/IExtensionContext";
import type { IProfile, IState } from "../../types/IState";
import type { ITestResult } from "../../types/ITestResult";
import { UserCanceled } from "../../util/CustomErrors";
import deepMerge from "../../util/deepMerge";
import { disableErrorReport } from "../../util/errorHandling";
import * as fs from "../../util/fs";
import getVortexPath from "../../util/getVortexPath";
import { installPathForGame } from "../../util/selectors";
import { objDiff } from "../../util/util";
import { discoveryByGame } from "../gamemode_management/selectors";
import type { IDiscoveryResult } from "../gamemode_management/types/IDiscoveryResult";
import type { IMod } from "../mod_management/types/IMod";
import type { IModWithState } from "../mod_management/types/IModProps";
import type { GeneratedFilesApplyCoordinator } from "../mod_management/util/GeneratedFilesApplyCoordinator";
import { sharedGeneratedFilesApplyCoordinator } from "../mod_management/util/generatedFilesApplyWriter";
import { filesOnDisk, type IGeneratedFile } from "../mod_management/util/lockfileContributions";
import { doSortMods } from "../mod_management/util/sort";
import { NEXUS_DOMAIN } from "../nexus_integration/constants";
import { activeGameId } from "../profile_management/selectors";
import { iniFiles, iniFormat } from "./gameSupport";
import { applyDelta, enabledTweaksOf, renderInis } from "./iniRender";
import renderINITweaks from "./TweakList";

function ensureIniBackups(
  t: TFunction,
  gameMode: string,
  discovery: IDiscoveryResult,
): PromiseBB<void> {
  return PromiseBB.map(iniFiles(gameMode, discovery), (file) => {
    const backupFile = file + ".base";
    const bakedFile = file + ".baked";
    return PromiseBB.map([backupFile, bakedFile], (copy) =>
      fs.statAsync(copy).catch(() =>
        fs
          .copyAsync(file, copy, { noSelfCopy: true })
          .then(() => fs.makeFileWritableAsync(copy))
          .catch((copyErr) => {
            if (copyErr.code === "ENOENT") {
              log("warn", "ini file missing", file);
              return PromiseBB.resolve();
            } else {
              return PromiseBB.reject(copyErr);
            }
          }),
      ),
    );
  }).then(() => undefined);
}

function genIniFormat(format: string) {
  switch (format) {
    case "winapi":
      if (process.platform !== "win32") {
        return undefined;
      }
      return new WinapiFormat();
    default:
      throw new Error("unsupported ini format: " + format);
  }
}

/**
 * updates the .base ini file to reflect changes the user made manually
 */
function discoverSettingsChanges(
  api: IExtensionApi,
  gameMode: string,
  discovery: IDiscoveryResult,
): PromiseBB<void> {
  const format = iniFormat(gameMode);
  if (format === undefined) {
    return PromiseBB.resolve();
  }

  const iniFormatter = genIniFormat(format);
  if (iniFormatter === undefined) {
    return PromiseBB.resolve();
  }

  const parser = new IniParser(iniFormatter);

  const t: TFunction = api.translate;

  return PromiseBB.map(iniFiles(gameMode, discovery), (iniFileName) => {
    let newContent: any;
    let oldContent: any;
    return parser
      .read(iniFileName)
      .then((ini) => {
        newContent = ini.data;
        return parser.read(iniFileName + ".baked");
      })
      .then((ini) => {
        oldContent = ini.data;
        return parser.read(iniFileName + ".base");
      })
      .then((ini) => {
        const delta = objDiff(oldContent, newContent);
        // don't bother if there was no change
        if (Object.keys(delta).length === 0) {
          return PromiseBB.resolve();
        }
        applyDelta(ini.data, delta);
        return fs.forcePerm(t, () =>
          fs
            .openAsync(iniFileName + ".base", "a")
            .then((fd) => fs.closeAsync(fd))
            .then(() => parser.write(iniFileName + ".base", ini))
            // Important: Catching errors here means we go on to write the new ini file based
            //   on the old base data, reverting user changes. We should do this only if we know
            //   there are no user changes to keep (e.g. if the ini file had been removed for
            //   some reason). All other errors should be allowed to fail the bake process
            .catch({ code: "ENOENT" }, (err) => {
              api.showErrorNotification("Failed to write ini file", err, {
                allowReport: true,
                attachments: [
                  {
                    id: path.basename(iniFileName) + ".base",
                    type: "data",
                    data: delta,
                    description: "Ini file",
                  },
                ],
              });
            }),
        );
      });
  }).then(() => undefined);
}

type ApplySettings = (fileName: string, parser: IniFile<any>) => PromiseBB<void>;

function bakeSettings(
  t: TFunction,
  gameMode: string,
  discovery: IDiscoveryResult,
  mods: IMod[],
  state: IState,
  onApplySettings: ApplySettings,
): PromiseBB<void> {
  const modsPath = installPathForGame(state, gameMode);
  const format = iniFormat(gameMode);
  if (format === undefined) {
    return PromiseBB.resolve();
  }

  const iniFormatter = genIniFormat(format);
  if (iniFormatter === undefined) {
    return PromiseBB.resolve();
  }

  const baseFiles = iniFiles(gameMode, discovery)
    // got an error report that I can only explain by baseFiles containing undefined
    // but I don't see how that could happen.
    .filter((name) => name !== undefined);
  const parser = new IniParser(iniFormatter);

  // get a list of all tweaks we need to apply
  return PromiseBB.resolve(enabledTweaksOf(modsPath, mods, baseFiles))
    .then((tweaksOf) =>
      PromiseBB.mapSeries(baseFiles, (iniFileName) => {
        // starting with the .base file for each ini, re-bake the file by applying
        // the ini tweaks
        // ensure the original ini and directory up to it exists
        return fs
          .ensureFileAsync(iniFileName)
          .then(() =>
            fs
              .unlinkAsync(iniFileName + ".baked")
              .catch((err) => (err.code === "ENOENT" ? PromiseBB.resolve() : PromiseBB.reject(err)))
              .then(() =>
                fs
                  .copyAsync(iniFileName + ".base", iniFileName + ".baked", {
                    noSelfCopy: true,
                  })
                  .then(() => fs.makeFileWritableAsync(iniFileName + ".baked"))
                  // base might not exist, in that case copy from the original ini
                  .catch((err) =>
                    err.code === "ENOENT"
                      ? fs
                          .copyAsync(iniFileName, iniFileName + ".base", {
                            noSelfCopy: true,
                          })
                          .then(() =>
                            fs.copyAsync(iniFileName, iniFileName + ".baked", {
                              noSelfCopy: true,
                            }),
                          )
                          .then(() =>
                            PromiseBB.all([
                              fs.makeFileWritableAsync(iniFileName + ".base"),
                              fs.makeFileWritableAsync(iniFileName + ".baked"),
                            ]),
                          )
                      : PromiseBB.reject(err),
                  ),
              ),
          )
          .then(() => parser.read(iniFileName + ".baked"))
          .then((ini) =>
            PromiseBB.each(tweaksOf(iniFileName), (tweak) =>
              parser.read(tweak).then((patchIni) => {
                ini.data = deepMerge(ini.data, patchIni.data);
              }),
            )
              .then(() => onApplySettings(iniFileName, ini))
              .then(() => fs.forcePerm(t, () => parser.write(iniFileName + ".baked", ini) as any))
              .then(() => {
                if (iniFileName === undefined) {
                  return PromiseBB.reject(
                    new Error(
                      `Path is undefined. Game="${gameMode}"; FileList="${baseFiles.join(", ")}"`,
                    ),
                  );
                }
                return fs.copyAsync(iniFileName + ".baked", iniFileName, {
                  noSelfCopy: true,
                });
              }),
          );
      }),
    )
    .then(() => undefined);
}

/** Names the inis' part of a game's generated files. */
const GAME_SETTINGS_FILES = "game settings files";

/** Whether the game's last purge removed every deployed file. */
const isPurged = (state: IState, gameId: string) =>
  state.persistent.deployment.purged?.[gameId] === true;

/**
 * Renders the profile's inis from `mods`' tweaks and the settings, or a purged game's bases alone,
 * and hands them to Apply to write.
 */
async function renderForApply(
  api: IExtensionApi,
  coordinator: GeneratedFilesApplyCoordinator,
  profile: IProfile,
  mods: IMod[],
): Promise<void> {
  const state = api.getState();
  const discovery = discoveryByGame(state, profile.gameId);
  if (discovery?.path === undefined) {
    return;
  }
  const purged = isPurged(state, profile.gameId);
  const files = iniFiles(profile.gameId, discovery);
  const rendered = await renderInis({
    iniFiles: files,
    tweaksOf: purged
      ? () => []
      : await enabledTweaksOf(installPathForGame(state, profile.gameId), mods, files),
    applySettings: purged
      ? undefined
      : async (iniFileName, settings) => {
          await api.emitAndAwait("apply-settings", profile, iniFileName, settings);
        },
  });
  coordinator.write(VortexGameId(profile.gameId), {
    contributor: GAME_SETTINGS_FILES,
    files: rendered,
  });
}

function purgeChanges(t: TFunction, gameMode: string, discovery: IDiscoveryResult) {
  return PromiseBB.map(iniFiles(gameMode, discovery), (iniFileName) =>
    fs
      .copyAsync(iniFileName + ".base", iniFileName + ".baked", {
        noSelfCopy: true,
      })
      .then(() => fs.copyAsync(iniFileName + ".base", iniFileName, { noSelfCopy: true })),
  );
}

function testProtectedFolderAccess(): PromiseBB<ITestResult> {
  if (process.platform !== "win32") {
    // Windows only! (for now)
    return PromiseBB.resolve(undefined);
  }

  let writablePath;
  try {
    // Technically this try/catch block shouldn't be necessary but some users
    //  seem to encounter a crash (Windows only) when attempting to retrieve
    //  the documents path. This may be related to:
    // tslint:disable-next-line:max-line-length
    // https://forums.asp.net/t/1889407.aspx?GetFolderPath+Environment+GetFolderPath+Environment+SpecialFolder+MyDocuments+returning+blank+when+hosted+on+IIS
    writablePath = getVortexPath("documents");
  } catch (err) {
    // We can't retrieve the documents path, but for the purpose of completing this
    //  test, we can simply query a different folder which is also guaranteed to trigger
    //  folder protection functionality.
    // tslint:disable-next-line
    log(
      "error",
      "Unable to get path to my documents folder - user environment is misconfigured!",
      err,
    );
    writablePath = getVortexPath("home");
  }

  const canary = path.join(writablePath, "__vortex_canary.tmp");
  return fs
    .writeFileAsync(canary, "Should only exist temporarily, feel free to delete")
    .then(() => fs.removeAsync(canary))
    .then(() => PromiseBB.resolve(undefined))
    .catch((err) => {
      // Theoretically the only reason why writing/removing this file would fail is if/when
      //  an external application has blocked Vortex from running the file operation.
      //  in this case it's safe to assume that an AV or possibly Windows Defender
      //  have stepped in and blocked Vortex.
      log("warn", "reporting AV blocking access to documents", {
        documentsPath: writablePath,
        error: err.message,
      });
      disableErrorReport();
      return {
        description: {
          short: "Anti-Virus protection detected",
          long:
            "Vortex is being blocked from running file operations by your Anti-Virus software " +
            "and will not function correctly unless an exception is added manually. <br /><br />" +
            "Most Anti-Virus applications should inform you of this attempt while others such as " +
            "Windows 10's Windows Defender will block access without prompt.<br /><br />" +
            "For more information please visit our wiki: " +
            "[url]" +
            `https://wiki.${NEXUS_DOMAIN}/index.php/Configuring_your_anti-virus_to_work_with_Vortex` +
            "[/url]<br /><br />" +
            "[b][color=red]Important: Error reporting from Vortex will be disabled " +
            "until you remedy this situation.[/color][/b]",
        },
        severity: "error",
      };
    });
}

function main(context: IExtensionContext) {
  context.registerTableAttribute("mods", {
    id: "iniEdits",
    description: "Optional ini modifications",
    calc: () => "Dummy",
    customRenderer: (mod: IModWithState) => renderINITweaks(mod),
    placement: "detail",
    edit: {},
  });

  context.registerTest("controlled-folder-access", "startup", () => testProtectedFolderAccess());

  const coordinator = sharedGeneratedFilesApplyCoordinator(context.api);
  const writesThroughApply = (gameId: string) =>
    coordinator.writesThroughApply(VortexGameId(gameId));

  context.optional.registerLockfileContribution(
    (_state: IState, gameMode: VortexGameId) => iniFormat(gameMode) !== undefined,
    async (state: IState, gameMode: VortexGameId): Promise<IGeneratedFile[]> => {
      const discovery = discoveryByGame(state, gameMode);
      return (
        coordinator.partOf(gameMode, GAME_SETTINGS_FILES) ??
        (discovery?.path === undefined ? [] : filesOnDisk(iniFiles(gameMode, discovery)))
      );
    },
  );

  context.once(() => {
    let deactivated: boolean = false;

    const reportBakeFailure = (err: any) => {
      const nonReportable = [362, 1359, "EBUSY"];
      const allowReport = !(
        err.stack.includes("not enough space on the disk") ||
        err.stack.includes("The cloud operation was unsuccessful") ||
        nonReportable.includes(err.systemCode) ||
        nonReportable.includes(err.errno) ||
        nonReportable.includes(err.code)
      );
      context.api.showErrorNotification("Failed to bake settings files", err, { allowReport });
    };

    context.api.events.on("gamemode-activated", (gameMode: string) => {
      const state: IState = context.api.store.getState();
      ensureIniBackups(
        context.api.translate,
        gameMode,
        state.settings.gameMode.discovered[gameMode],
      )
        .catch(UserCanceled, () => {
          log(
            "warn",
            "User has canceled creation of ini backups. Well, the user is boss I guess...",
            {
              allowReport: false,
            },
          );
        })
        .catch((err) => {
          deactivated = true;
          if (err.code === "EINVAL" && err.path.toLowerCase().indexOf("onedrive") !== -1) {
            context.api.showErrorNotification(
              "Failed to create backups of the ini files for this game.",
              "Due to Microsoft using undocumented functionality for the new feature " +
                '"OneDrive Files on Demand" the Node.js framework we use can not currently ' +
                "work correctly on those drives. " +
                `We therefore can't apply ini tweaks to '{{ filePath }}'.\n` +
                "Please disable this feature and restart Vortex.\n" +
                "Please keep an eye out on Vortex Changelogs so you know when this is fixed.",
              {
                allowReport: false,
                replace: { filePath: err.path },
              },
            );
          } else {
            context.api.showErrorNotification(
              "Failed to create backups of the ini files for this game.",
              {
                message:
                  "To avoid data loss, ini tweaks are not going to be applied in this session.\n" +
                  "Please fix the problem and restart Vortex.",
                error: err,
              },
            );
          }
        });
    });

    context.api.onAsync("bake-settings", (gameId: string, mods: IMod[], profile: IProfile) => {
      log("debug", "baking settings", { gameId, deactivated });
      if (deactivated) {
        return PromiseBB.resolve();
      }
      const state: IState = context.api.store.getState();
      const discovery: IDiscoveryResult = state.settings.gameMode.discovered[profile.gameId];

      if (discovery === undefined || discovery.path === undefined) {
        return PromiseBB.resolve();
      }

      const onApplySettings = (fileName: string, parser: IniFile<any>): PromiseBB<void> =>
        PromiseBB.resolve(
          context.api
            .emitAndAwait("apply-settings", profile, fileName, parser)
            .then(() => undefined),
        );

      const baked = writesThroughApply(profile.gameId)
        ? PromiseBB.resolve(renderForApply(context.api, coordinator, profile, mods))
        : discoverSettingsChanges(context.api, profile.gameId, discovery).then(() =>
            bakeSettings(
              context.api.translate,
              profile.gameId,
              discovery,
              mods,
              state,
              onApplySettings,
            ),
          );
      return baked
        .catch(UserCanceled, () => {
          // nop
          log("info", "user canceled baking game settings");
        })
        .catch(reportBakeFailure);
    });

    // also after a cancelled or partial purge, which leaves mods deployed
    context.api.onAsync("did-purge", async (profileId: string) => {
      const state = context.api.getState();
      const profile = state.persistent.profiles[profileId];
      if (deactivated || profile === undefined || !writesThroughApply(profile.gameId)) {
        return;
      }
      try {
        const mods = isPurged(state, profile.gameId)
          ? []
          : await doSortMods(context.api, profile, state.persistent.mods[profile.gameId] ?? {});
        await renderForApply(context.api, coordinator, profile, mods);
      } catch (err) {
        reportBakeFailure(err);
      }
    });

    context.api.events.on("purge-mods", () => {
      if (deactivated) {
        return;
      }
      const state: IState = context.api.store.getState();
      const gameMode = activeGameId(state);
      if (writesThroughApply(gameMode)) {
        return;
      }
      const discovery: IDiscoveryResult = state.settings.gameMode.discovered[gameMode];
      discoverSettingsChanges(context.api, gameMode, discovery)
        .then(() => purgeChanges(context.api.translate, gameMode, discovery))
        .catch(UserCanceled, () => {
          context.api.showErrorNotification("Ini files were not restored", undefined, {
            allowReport: false,
          });
        })
        .catch((err) => {
          context.api.showErrorNotification("Failed to purge ini edits", err, {
            allowReport: err.code !== "ENOENT",
          });
        });
    });
  });
}

export default main;
