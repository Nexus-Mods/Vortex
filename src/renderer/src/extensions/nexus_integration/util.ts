import * as path from "path";
import * as util from "util";

import type {
  EndorsedStatus,
  ICollectionQuery,
  IEndorsement,
  IFileInfo,
  IGameListEntry,
  IOAuthCredentials,
  IModFile,
  IRevision,
  IRevisionQuery,
  IUpdateEntry,
  ICollectionSearchOptions,
  ICollectionSearchResult,
  IPreference,
  ModStatus,
  IGraphUser,
  IModInfo,
  IModFileQuery,
} from "@nexusmods/nexus-api";
import type Nexus from "@nexusmods/nexus-api";
import { GraphError, NexusError, TimeoutError } from "@nexusmods/nexus-api";
import {
  NexusGameDomain,
  NexusGameId,
  getErrorCode,
  getErrorMessage,
  getErrorMessageOrDefault,
  getErrorStatusCode,
  unknownToError,
  VortexGameId,
} from "@vortex/shared";
import { redactUrlForLog, VortexError } from "@vortex/shared";
import { AlreadyDownloaded } from "@vortex/shared/errors";
import BluebirdPromise from "bluebird";
import type { TFunction } from "i18next";
import jwt from "jsonwebtoken";
import * as _ from "lodash";
import type * as Redux from "redux";
import { batch } from "redux-act";

import {
  addNotification,
  dismissNotification,
  setDialogVisible,
  setExtensionEndorsed,
  setModAttribute,
  setOAuthCredentials,
} from "../../actions";
import { log } from "../../logging";
import type { IExtensionApi, ThunkStore } from "../../types/IExtensionContext";
import type { IMod, IState } from "../../types/IState";
import {
  DataInvalid,
  HTTPError,
  ProcessCanceled,
  TemporaryError,
  UserCanceled,
} from "../../util/CustomErrors";
import { contextify } from "../../util/errorHandling";
import * as fs from "../../util/fs";
import getVortexPath from "../../util/getVortexPath";
import { RateLimitExceeded } from "../../util/github";
import { showError } from "../../util/message";
import { jsonRequest } from "../../util/network";
import { getPreloadApi, getWindowId } from "../../util/preloadAccess";
import { activeGameId } from "../../util/selectors";
import { getSafe } from "../../util/storeHelper";
import { batchDispatch, calculateChunkSize, toPromise, truthy } from "../../util/util";
import type { RedownloadMode } from "../download_management/types/IDownload";
import { SITE_ID } from "../gamemode_management/constants";
import { gameById, knownGames } from "../gamemode_management/selectors";
import { modDownloadGame } from "../mod_management/util/mod_download_game/modDownloadGame";
import modName from "../mod_management/util/modName";
import { setUserInfo } from "./actions/persistent";
import { setLoginId, setOauthPending } from "./actions/session";
import { OAUTH_CLIENT_ID, OAUTH_REDIRECT_URL, OAUTH_URL, getOAuthRedirectUrl } from "./constants";
import NXMUrl from "./NXMUrl";
import { isRateLimited, notifyRateLimited } from "./rateLimit";
import { isLoggedIn, userInfo as userInfoSelector } from "./selectors";
import { accessTokenSchema } from "./types/IJWTAccessToken";
import type { IMembership, IValidateKeyDataV2 } from "./types/IValidateKeyData";
import { checkModVersion, fetchRecentUpdates, ONE_DAY, ONE_MINUTE } from "./util/checkModsVersion";
import {
  convertGameIdReverse,
  convertNXMIdReverse,
  nexusGameId,
  nxmPageId,
} from "./util/convertGameId";
import { endorseCollection, endorseMod } from "./util/endorseMod";
import { FULL_REVISION_INFO, MOD_FILE_INFO } from "./util/graphQueries";
import { nexusModPageUrl } from "./util/nexus_urls/nexusUrls";
import type { ITokenReply } from "./util/oauth";
import OAuth from "./util/oauth";
import { refuseLogin, tokenProviderFor } from "./util/oauthSession";
import { makeFileUID } from "./util/UIDs";

const UPDATE_CHECK_DELAY = 60 * 60 * 1000;

const GAMES_JSON_URL = "https://data.nexusmods.com/file/nexus-data/games.json";

interface INexusLoginMessage {
  id: string;
  appid: string;
  protocol: number;
  token?: string;
}

interface IUserInfo {
  sub: string;
  name: string;
  email: string;
  avatar: string;
  group_id: number;
  membership_roles: string[];
  premium_expiry: number;
}

/**
 * Search for collections using the GraphQL API
 *
 * @param {Nexus} nexus - The Nexus API instance
 * @param {ICollectionQuery} query - GraphQL query for collection fields
 * @param {types.ICollectionSearchOptions} options - Search options (gameId, filters, sort, etc.)
 * @return {Promise<types.ICollectionSearchResult>} Search results with nodes and totalCount
 */
export function searchCollections(
  nexus: Nexus,
  query: ICollectionQuery,
  options: ICollectionSearchOptions,
): Promise<ICollectionSearchResult> {
  return Promise.resolve(nexus.searchCollectionsGraph(query, options));
}

export function onCancelLoginImpl(api: IExtensionApi) {
  api.store.dispatch(setLoginId(undefined));
  api.events.emit("did-login", new UserCanceled());
}

export async function bringToFront() {
  // if window is snapped in windows (aero snap), bringing the window to front
  // will unsnap it and it will be moved/resized to where it was before snapping.
  // This is quite irritating so this will store the (snapped) window position
  // and return to it after bringing the window to front.
  // This will cause a short "flicker" if the window was snapped and it will
  // still unsnap the window as far as windows is concerned.

  const windowId = getWindowId();
  const api = getPreloadApi();
  const [x, y] = await api.window.getPosition(windowId);
  const [w, h] = await api.window.getSize(windowId);

  await api.window.setAlwaysOnTop(windowId, true);
  await api.window.show(windowId);
  await api.window.setAlwaysOnTop(windowId, false);

  setTimeout(() => {
    void api.window.setPosition(windowId, x, y);
    void api.window.setSize(windowId, w, h);
  }, 100);
}

function genId() {
  try {
    const uuid = require("uuid");
    return uuid.v4();
  } catch (err) {
    // odd, still unidentified bugs where bundled modules fail to load.
    log("warn", "failed to import uuid module", getErrorMessageOrDefault(err));
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    return Array.apply(null, Array(10))
      .map(() => chars[Math.floor(Math.random() * chars.length)])
      .join("");
    // the probability that this fails for another user at exactly the same time
    // and they both get the same random number is practically 0
  }
}

/*
function legacyConnect(api: IExtensionApi, callback: (err: Error) => void) {
  const loginMessage: INexusLoginMessage = {
    id: genId(),
    appid: 'Vortex',
    protocol: 2,
  };

  let keyReceived: boolean = false;
  let connectionAlive: boolean = true;
  let error: Error;
  let attempts = 5;


  const connection = new WebSocket(`wss://sso.${NEXUS_DOMAIN}`)
    .on('open', () => {
      cancelLogin = () => {
        connection.close();
      };
      connection.send(JSON.stringify(loginMessage), err => {
        api.store.dispatch(setLoginId(loginMessage.id));
        if (err) {
          api.showErrorNotification('Failed to start login', err);
          connection.close();
        }
      });
      // open the authorization page - but not on reconnects!
      if (loginMessage.token === undefined) {
        window.api.shell.openUrl(getPageURL(loginMessage.id));
      }
      const keepAlive = setInterval(() => {
        if (!connectionAlive) {
          connection.terminate();
          clearInterval(keepAlive);
        } else if (connection.readyState === WebSocket.OPEN) {
          connection.ping();
        } else {
          clearInterval(keepAlive);
        }
      }, 30000);
    })
    .on('close', (code: number, reason: string) => {
      if (!keyReceived) {
        if (code === 1005) {
          api.store.dispatch(setLoginId(undefined));
          cancelLogin = undefined;
          bringToFront();
          callback(new UserCanceled());
        } else if (attempts-- > 0) {
          // automatic reconnect
          legacyConnect(api, callback);
        } else {
          cancelLogin = undefined;
          bringToFront();
          api.store.dispatch(setLoginId('__failed'));
          api.store.dispatch(setLoginError((error !== undefined)
            ? prettifyNodeErrorMessage(error).message
            : 'Log-in connection closed prematurely'));

          let err = error;
          if (err === undefined) {
            err = new ProcessCanceled(
              `Log-in connection closed prematurely (Code ${code})`);
          }
          callback(err);
        }
      }
    })
    .on('pong', () => {
      connectionAlive = true;
      attempts = 5;
    })
    .on('message', data => {
      try {
        const response = JSON.parse(data.toString());

        if (response.success) {
          if (response.data.connection_token !== undefined) {
            loginMessage.token = response.data.connection_token;
          } else if (response.data.api_key !== undefined) {
            connection.close();
            api.store.dispatch(setLoginId(undefined));
            api.store.dispatch(setUserAPIKey(response.data.api_key));
            bringToFront();
            keyReceived = true;
            callback(null);
          }
        } else {
          const err = new Error(response.error);
          callback(err);
        }
      } catch (err) {
        if (err.message.startsWith('Unexpected token')) {
          err.message = 'Failed to parse: ' + data.toString();
        }
        callback(err);
      }
    })
    .on('error', err => {
      // Cloudflare will serve 503 service unavailable errors when/if
      //  it is unable to reach the SSO server.
      error = err.message.startsWith('Unexpected server response')
        ? new ServiceTemporarilyUnavailable('Login')
        : err;

      connection.close();
    });
}
*/

const oauth = new OAuth({
  baseUrl: OAUTH_URL,
  clientId: OAUTH_CLIENT_ID,
  redirectUrl: OAUTH_REDIRECT_URL, // Keep for backward compatibility
  getRedirectUrl: getOAuthRedirectUrl, // Use the new function
});

export function requestLogin(nexus: Nexus, api: IExtensionApi, callback: (err: Error) => void) {
  const stackErr = new Error();

  return oauth
    .sendRequest(
      (err: Error, token: ITokenReply) => {
        // received reply from site for this state

        void bringToFront();
        api.store.dispatch(setLoginId(undefined));
        // set state to undefined so that we can close the modal?
        api.store.dispatch(setDialogVisible(undefined));
        api.store.dispatch(setOauthPending(undefined));

        if (err !== null) {
          return callback(err);
        }

        const parsed = accessTokenSchema.safeParse(jwt.decode(token.access_token));
        if (!parsed.success) {
          log("error", "OAuth login returned an unrecognized access token", {
            error: parsed.error.message,
          });
          return callback(
            new ProcessCanceled(
              "Received an invalid access token from Nexus Mods, please try logging in again.",
            ),
          );
        }

        api.store.dispatch(
          setOAuthCredentials(token.access_token, token.refresh_token, parsed.data.fingerprint),
        );

        callback(null);
      },
      (url: string) => {
        // url has been generated by sentRequest

        // open browser with oauth url
        window.api.shell.openUrl(url);
        // set state to url
        api.store.dispatch(setOauthPending(url));
      },
    )
    .catch((unknownError) => {
      const err = unknownToError(unknownError);
      err.stack = stackErr.stack;
      callback(err);
    });
}

export function oauthCallback(api: IExtensionApi, code: string, state?: string) {
  // the result of this is reported to the callback from requestLogin;
  return oauth.receiveCode(code, state);
}

export function ensureLoggedIn(api: IExtensionApi): BluebirdPromise<void> {
  if (!isLoggedIn(api.getState())) {
    return new BluebirdPromise((resolve, reject) => {
      api.events.on("did-login", (err: Error) => {
        if (err !== null) {
          reject(err);
        } else {
          resolve();
        }
      });

      api.store.dispatch(setDialogVisible("login-dialog"));
    });
  } else {
    return BluebirdPromise.resolve();
  }
}

export function startDownload(
  api: IExtensionApi,
  nexus: Nexus,
  nxmurl: string,
  redownload?: RedownloadMode,
  fileName?: string,
  allowInstall?: boolean,
  handleErrors: boolean = true,
  referenceTag?: string,
): BluebirdPromise<string> {
  let url: NXMUrl;

  log("debug", "start download", { fileName, referenceTag });
  try {
    url = new NXMUrl(nxmurl);
  } catch (err) {
    return BluebirdPromise.reject(err);
  }

  if (["vortex", "site"].includes(url.gameId) && url.view) {
    api.events.emit("show-extension-page", url.modId);
    return BluebirdPromise.reject(
      new VortexError("Server returned an HTML page instead of a file", {
        kind: "download:is-html",
        url: nxmurl,
      }),
    );
  }

  if (!["mod", "collection"].includes(url.type)) {
    return BluebirdPromise.reject(new ProcessCanceled("Not a download url"));
  }

  return url.type === "mod"
    ? startDownloadMod(
        api,
        nexus,
        nxmurl,
        url,
        redownload,
        fileName,
        allowInstall,
        handleErrors,
        referenceTag,
      )
    : startDownloadCollection(api, nexus, nxmurl, url, handleErrors, referenceTag);
}

function startDownloadCollection(
  api: IExtensionApi,
  nexus: Nexus,
  urlStr: string,
  url: NXMUrl,
  handleErrors: boolean = true,
  referenceTag?: string,
): BluebirdPromise<string> {
  const state: IState = api.getState();
  const gameId = convertNXMIdReverse(knownGames(state), url.gameId);
  const pageId = nxmPageId(state, url.gameId);
  let revisionInfo: Partial<IRevision>;

  const revNumber = url.revisionNumber >= 0 ? url.revisionNumber : undefined;

  return BluebirdPromise.resolve(
    nexus.getCollectionRevisionGraph(FULL_REVISION_INFO, url.collectionSlug, revNumber),
  )
    .then((revision) => {
      revisionInfo = revision;
      api.sendNotification({
        id: revision.id.toString(),
        type: "global",
        message: "Downloading Collection",
        displayMS: 40000,
      });
      return nexus.getCollectionDownloadLink(revision.downloadLink);
    })
    .then((downloadUrls) => {
      return toPromise<string>((cb) =>
        api.events.emit(
          "start-download",
          (downloadUrls ?? []).map((iter) => iter.URI),
          {
            game: gameId,
            source: "nexus",
            name: revisionInfo.collection?.name,
            referenceTag,
            nexus: {
              ids: {
                gameId: pageId,
                collectionId: revisionInfo.collectionId,
                revisionId: revisionInfo.id,
                collectionSlug: url.collectionSlug,
                revisionNumber: revisionInfo.revisionNumber ?? url.revisionNumber,
              },
              revisionInfo,
            },
          },
          (revisionInfo as any).file_name,
          cb,
          undefined,
          { allowInstall: false },
        ),
      ).catch((err) => BluebirdPromise.reject(contextify(err)));
    })
    .tap((dlId) => api.events.emit("did-download-collection", dlId))
    .catch((err) => {
      err["collectionSlug"] = url.collectionSlug;
      err["revisionNumber"] = revisionInfo?.revisionNumber ?? url.revisionNumber;
      if (!handleErrors) {
        return BluebirdPromise.reject(err);
      }
      if (err.code === "NOT_FOUND") {
        api.showErrorNotification(
          "Failed to download collection",
          "The collection was not found. This usually happens when you try to download " +
            "an unpublished collection.",
          { allowReport: false },
        );
      } else if (!(err instanceof UserCanceled)) {
        api.showErrorNotification("Failed to download collection", err, {
          allowReport: !(err instanceof ProcessCanceled),
        });
      }
      return null;
    });
}

export interface IRemoteInfo {
  modInfo?: IModInfo;
  fileInfo?: IFileInfo;
  revisionInfo?: Partial<IRevision>;
}

export function getInfo(
  nexus: Nexus,
  domain: string,
  modId: number,
  fileId: number,
): BluebirdPromise<IRemoteInfo> {
  return BluebirdPromise.resolve(
    (async () => {
      try {
        // Run both API calls concurrently for better performance
        const [modInfo, fileInfo] = await Promise.all([
          nexus.getModInfo(modId, domain),
          nexus.getFileInfo(modId, fileId, domain),
        ]);
        return { modInfo, fileInfo };
      } catch (err) {
        err["attachLogOnReport"] = true;
        throw err;
      }
    })(),
  );
}

const modInfoCache: {
  [key: string]: { data: IRemoteInfo; expires: number };
} = {};
const MOD_INFO_CACHE_DURATION = 10 * 60 * 1000; // 10 minutes - we don't actually expect mod info to change, but just in case.

// GraphQL-based version of getInfo function
export function getInfoGraphQL(
  nexus: Nexus,
  domain: string,
  modId: number,
  fileId: number,
): BluebirdPromise<IRemoteInfo> {
  const cacheKey = `${domain}_${modId}_${fileId}`;

  // Check cache first
  const cached = modInfoCache[cacheKey];
  if (cached && Date.now() < cached.expires) {
    return BluebirdPromise.resolve(cached.data);
  }

  // Define the GraphQL query for file information
  const fileQuery: Partial<IModFileQuery> = {
    categoryId: true,
    count: true,
    date: true,
    description: true,
    fileId: true,
    mod: {
      author: true,
      category: true,
      directDownloadEnabled: true,
      game: {
        id: true,
        domainName: true,
      },
      gameId: true,
      id: true,
      modCategory: {
        id: true,
        name: true,
      },
      name: true, // required, else modInfo.name is undefined
      pictureUrl: true,
      status: true,
      uid: true,
    },
    modId: true,
    name: true,
    primary: true,
    size: true,
    uid: true,
    uri: true,
    version: true,
  };

  // Ensure the nexus games cache is loaded before constructing UIDs,
  // as makeFileUID needs the games list to convert domain names to numeric IDs
  return nexusGamesProm().then(
    () =>
      new BluebirdPromise((resolve, reject) => {
        const uid = makeFileUID({
          fileId: fileId.toString(),
          modId: modId.toString(),
          gameId: domain,
        });

        if (uid === undefined) {
          return reject(
            new Error(
              `Unable to create file UID for game "${domain}", mod ${modId}, file ${fileId}`,
            ),
          );
        }

        nexus
          .modFilesByUid(fileQuery, [uid])
          .then((fileResult) => {
            if (!fileResult?.[0]) {
              return reject(
                new Error(
                  `File not found on Nexus: game "${domain}", mod ${modId}, file ${fileId}`,
                ),
              );
            }
            const fileInfo = transformGraphQLFileToIFileInfo(fileResult[0]);
            const modInfo = transformGraphQLModToIModInfo(fileResult[0]);
            const result = { modInfo, fileInfo };
            modInfoCache[cacheKey] = {
              data: result,
              expires: Date.now() + MOD_INFO_CACHE_DURATION,
            };
            return resolve(result);
          })
          .catch((err) => {
            const error = unknownToError(err);
            error["attachLogOnReport"] = true;
            return reject(error);
          });
      }),
  );
}

// Helper function to transform GraphQL mod data to IModInfo format
function transformGraphQLModToIModInfo(file: Partial<IModFile>): IModInfo {
  const mod = file.mod;
  const modUploader: IGraphUser = mod?.uploader;
  const res: IModInfo = {
    endorsement_count: mod?.endorsements || 0,
    mod_id: file.modId || mod?.id,
    name: mod?.name,
    summary: mod?.summary,
    description: mod?.description,
    picture_url: mod?.pictureUrl,
    version: mod?.version,
    author: mod?.author || modUploader?.name || "",
    uploaded_by: modUploader?.name || mod?.author || "",
    uploaded_users_profile_url: modUploader?.memberId
      ? `https://www.nexusmods.com/users/${modUploader?.memberId}`
      : "",
    allow_rating: true, // Default value, might need to be fetched separately
    category_id: mod?.modCategory?.id ? Number.parseInt(mod.modCategory.id, 10) : undefined,
    user: {
      member_id: modUploader?.memberId,
      name: modUploader?.name,
      avatar: modUploader?.avatar,
      member_group_id: null, // We're not using this anywhere right now anyway
    },
    created_time: mod?.createdAt,
    updated_time: mod?.updatedAt,
    created_timestamp: mod?.createdAt ? new Date(mod.createdAt).getTime() : 0,
    updated_timestamp: mod?.updatedAt ? new Date(mod.updatedAt).getTime() : 0,
    game_id: mod?.gameId || mod?.game?.id,
    domain_name: mod?.game?.domainName,
    contains_adult_content: mod?.adultContent || false,
    status: (mod?.status || "published") as ModStatus,
    available: true,
    mod_downloads: file.totalDownloads || 0,
    mod_unique_downloads: file.uniqueDownloads || 0,
    requirements: mod?.modRequirements,
    uid: mod?.uid,
    direct_download_enabled: mod?.directDownloadEnabled || false,
  } as IModInfo & { uid?: string; direct_download_enabled?: boolean };
  return res;
}

// Helper function to transform GraphQL file data to IFileInfo format
function transformGraphQLFileToIFileInfo(file: Partial<IModFile>): IFileInfo {
  const sizeInBytes: number = file.sizeInBytes
    ? Number.parseInt(file.sizeInBytes, 10)
    : file.size || 0;
  const res: IFileInfo = {
    file_id: file.fileId || parseInt(file.uid?.split(":")[2], 10) || 0,
    name: file.name,
    version: file.version,
    category_name: file.mod?.category || "",
    category_id: file.categoryId || 1,
    is_primary: file.primary === file.fileId || false,
    size: sizeInBytes,
    size_kb: Math.round(sizeInBytes / 1024),
    uploaded_timestamp: file.mod?.updatedAt ? new Date(file.mod.updatedAt).getTime() : file.date,
    uploaded_time: file.mod?.updatedAt || new Date(file.date).toString(),
    changelog_html: null, // Changelog HTML is not included in the GraphQL response
    file_name: file.uri, // file.uri is the CDN storage path ("5c/d3/1f/<guid>")
    description: file.description || "",
    content_preview_link: "", // Default value
    external_virus_scan_url: "", // Default value
    mod_version: file.mod?.version || file.version,
  };
  return res;
}

export function getCollectionInfo(
  nexus: Nexus,
  collectionSlug: string,
  revisionNumber: number,
  revisionId: number,
): BluebirdPromise<IRemoteInfo> {
  const query: IRevisionQuery = {
    adultContent: true,
    id: true,
    collection: {
      viewerIsBlocked: true,
      permissions: {
        global: true,
        key: true,
      },
      category: {
        id: true,
        name: true,
      },
      id: true,
      slug: true,
      createdAt: true,
      endorsements: true,
      name: true,
      summary: true,
      description: true,
      user: {
        name: true,
        memberId: true,
        avatar: true,
      },
      tileImage: {
        url: true,
      },
    },
    createdAt: true,
    updatedAt: true,
    installationInfo: true,
    revisionNumber: true,
    rating: {
      average: true,
      total: true,
    },
  };

  if (revisionNumber <= 0) {
    revisionNumber = undefined;
  }

  return BluebirdPromise.resolve(
    nexus.getCollectionRevisionGraph(query, collectionSlug, revisionNumber),
  )
    .then((revision) => ({ revisionInfo: revision }))
    .catch((err) => {
      err["collectionSlug"] = collectionSlug;
      err["revisionNumber"] = revisionNumber;
      err["revisionId"] = revisionId;
      return BluebirdPromise.reject(err);
    });
}

function startDownloadMod(
  api: IExtensionApi,
  nexus: Nexus,
  urlStr: string,
  url: NXMUrl,
  redownload?: RedownloadMode,
  fileName?: string,
  allowInstall?: boolean,
  handleErrors: boolean = true,
  referenceTag?: string,
): BluebirdPromise<string> {
  log("info", "start download mod", { url: redactUrlForLog(urlStr), allowInstall });
  let state = api.getState();
  const gameId = convertNXMIdReverse(knownGames(state), url.gameId);
  const pageId = nxmPageId(state, url.gameId);

  let nexusFileInfo: IFileInfo;
  return getInfoGraphQL(nexus, pageId, url.modId, url.fileId)
    .then(({ modInfo, fileInfo }) => {
      nexusFileInfo = fileInfo;
      return new BluebirdPromise<string>((resolve, reject) => {
        api.events.emit(
          "start-download",
          [urlStr],
          {
            game: gameId,
            source: "nexus",
            name: fileInfo.name,
            referenceTag,
            nexus: {
              ids: { gameId: pageId, modId: url.modId, fileId: url.fileId },
              modInfo,
              fileInfo,
            },
          },
          fileName ?? nexusFileInfo.name,
          (err, downloadId) => (truthy(err) ? reject(contextify(err)) : resolve(downloadId)),
          redownload,
          { allowInstall },
        );
      });
    })
    .tap(() => {
      api.sendNotification({
        id: url.fileId.toString(),
        type: "global",
        title: "Downloading from Nexus",
        message: nexusFileInfo.name,
        displayMS: 4000,
        noToast: true,
      });
    })
    .then((downloadId) => {
      if (gameId === SITE_ID) {
        return downloadId;
      }
      state = api.getState();
      const download = state.persistent.downloads.files[downloadId];
      // might be paused at this point
      if (!state.settings.automation?.install && download?.state === "finished") {
        api.sendNotification({
          id: `ready-to-install-${downloadId}`,
          type: "success",
          title: "Download finished",
          group: "download-finished",
          message: nexusFileInfo.name,
          actions: [
            {
              title: "Install All",
              action: (dismiss) => {
                api.events.emit(
                  "start-install-download",
                  downloadId,
                  undefined,
                  (err: any, id: string) => {
                    if (err) {
                      processInstallError(api, err, downloadId, fileName ?? nexusFileInfo.name);
                    }
                  },
                );
                dismiss();
              },
            },
          ],
        });
      }
      return downloadId;
    })
    .catch((err) => {
      if (!handleErrors) {
        return BluebirdPromise.reject(err);
      }
      const t = api.translate;
      // Handle "UNKNOWN" error code with errno 22 (EINVAL) as a non-fatal, warning.
      if (err.code === "UNKNOWN" && err.errno === 22) {
        api.sendNotification({
          id: url.fileId?.toString?.() ?? "unknown-download-error",
          type: "warning",
          title: "Download failed",
          message: t(
            "The operation completed successfully, but the file could not be processed. " +
              "This may be due to a temporary issue or a problem with the downloaded file. Please " +
              "try again or check the file integrity.",
          ),
          localize: {
            message: false,
          },
        });
      } else if (err.message === "Provided key and expire time isn't correct for this user/file.") {
        const userName = getSafe(state, ["persistent", "nexus", "userInfo", "name"], undefined);
        api.sendNotification({
          id: url.fileId.toString(),
          type: "warning",
          title: "Download failed",
          message:
            userName === undefined
              ? t("You need to be logged in to Nexus Mods.")
              : t(
                  "The link was not created for this account ({{ userName }}). You have to be logged " +
                    "into nexusmods.com with the same account that you use in Vortex.",
                  {
                    replace: {
                      userName,
                    },
                  },
                ),
          localize: {
            message: false,
          },
        });
      } else if (isRateLimited(err)) {
        notifyRateLimited(api);
      } else if (err instanceof NexusError) {
        const detail = processErrorMessage(err);
        let allowReport = detail.Servermessage === undefined;
        if (detail.noReport) {
          allowReport = false;
          delete detail.noReport;
        }
        showError(api.store.dispatch, "Download failed", detail, {
          allowReport,
        });
      } else if (err.statusCode >= 400) {
        api.showErrorNotification("Download failed", err, {
          allowReport: false,
        });
      } else if (err instanceof HTTPError) {
        api.showErrorNotification(
          "Download failed",
          {
            error: err,
            message: "This may be a temporary issue, please try again later",
          },
          { allowReport: false },
        );
      } else if (err instanceof TimeoutError) {
        api.showErrorNotification("Download failed", err, {
          allowReport: false,
        });
      } else if (err instanceof ProcessCanceled) {
        api.showErrorNotification(
          "Download failed",
          {
            error: err,
            message: "This may be a temporary issue, please try again later",
          },
          { allowReport: false },
        );
      } else if (
        err.message.indexOf("DECRYPTION_FAILED_OR_BAD_RECORD_MAC") !== -1 ||
        err.message.indexOf("WRONG_VERSION_NUMBER") !== -1 ||
        err.message.indexOf("BAD_SIGNATURE") !== -1 ||
        err.message.indexOf("TLSV1_ALERT_ACCESS_DENIED") !== -1
      ) {
        api.showErrorNotification(
          "Download failed",
          {
            error: err,
            message: "This may be a temporary issue, please try again later",
          },
          { allowReport: false },
        );
      } else if (err instanceof TemporaryError) {
        api.showErrorNotification(
          "Download failed",
          {
            error: err,
            message: "This may be a temporary issue, please try again later",
          },
          { allowReport: false },
        );
      } else if (err instanceof AlreadyDownloaded) {
        return err.downloadId;
      } else if (err instanceof UserCanceled) {
        // nop
      } else if (err.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") {
        api.showErrorNotification(
          "Download failed",
          {
            error: err,
            message: "Certificate validation failed",
          },
          { allowReport: false },
        );
      } else if (IGNORE_ERRORS.includes(err["code"])) {
        api.showErrorNotification(
          "Download failed",
          {
            error: err,
            message: "This may be a temporary issue, please try again later",
          },
          { allowReport: false },
        );
      } else {
        const allowReport = err["nativeCode"] != null || [225].indexOf(err["nativeCode"]) === -1;
        api.showErrorNotification("Download failed", err, { allowReport });
      }
      log("warn", "failed to get mod info", { err: util.inspect(err) });
      return null;
    });
}

interface IRequestError {
  message: string;
  Servermessage?: string;
  URL?: string;
  Game?: string;
  stack?: string;
  fatal?: boolean;
  Mod?: number;
  Collection?: number;
  Revision?: number;
  Version?: string;
  noReport?: boolean;
}

function expectedErrorMessage(code: string): string {
  switch (code) {
    case "TOO_SOON_AFTER_DOWNLOAD":
      return "You have to wait 15 minutes before endorsing a mod.";
    case "NOT_DOWNLOADED_MOD":
      return "You have not downloaded this mod (with this account).";
    case "API_UNREACHABLE":
      return "The server API is currently not reachable, please try again later";
    default:
      return undefined;
  }
}

export function processErrorMessage(err: NexusError): IRequestError {
  const errorMessage = typeof err === "string" ? err : err.message;
  if (err.statusCode === undefined) {
    if (
      errorMessage &&
      (errorMessage.indexOf("APIKEY") !== -1 || errorMessage.indexOf("API Key") !== -1)
    ) {
      return {
        message: "You are not logged in to Nexus Mods!",
        noReport: true,
      };
    } else {
      const res: IRequestError = { message: errorMessage };
      if (err.stack !== undefined) {
        res.stack = err.stack;
      }
      return res;
    }
  } else if (err.statusCode >= 400 && err.statusCode < 500) {
    const expected = expectedErrorMessage(err.code);
    return {
      message:
        expected ??
        "Server couldn't process this request.\nMaybe the locally stored " +
          "info about the mod is wrong\nor the mod was removed from Nexus.",
      Servermessage: errorMessage,
      URL: err.request,
      fatal: errorMessage === undefined,
    };
  } else if (err.statusCode >= 500 && err.statusCode < 600) {
    return {
      message: "The server reported an internal error. Please try again later.",
      Servermessage: errorMessage,
      URL: err.request,
      noReport: true,
    };
  } else if (errorMessage.includes("unable to get local issuer certificate")) {
    return {
      message: "Secure communication with server failed",
      Servermessage: errorMessage,
      URL: err.request,
      noReport: true,
    };
  } else {
    return {
      message: "Unexpected error reported by the server",
      Servermessage: (errorMessage || "") + " ( Status Code: " + err.statusCode + ")",
      URL: err.request,
      stack: err.stack,
    };
  }
}

/**
 * Extract GraphQL diagnostic context (per-error path + line/column locations,
 * the rendered query string) from a thrown error so it can be merged into
 * structured logs. Returns an empty object for non-GraphQL errors. Logging
 * the query alongside the locations lets us map e.g. "column 303" back to
 * the failing token without having to repro the request.
 */
export function graphErrorContext(err: unknown): Record<string, unknown> {
  if (!(err instanceof GraphError)) {
    return {};
  }
  const ctx: Record<string, unknown> = {};
  if (err.code !== undefined) ctx.graphCode = err.code;
  if (err.call !== undefined) ctx.graphCall = err.call;
  if (err.entries.length > 0) ctx.graphEntries = err.entries;
  if (err.query !== undefined) ctx.graphQuery = err.query;
  return ctx;
}

export interface IHandleGraphErrorOptions<T> {
  // Notification title shown to the user when the error isn't skipped.
  title: string;
  // Value returned when an error is handled, so callers can `return handleGraphError(...)`.
  fallback: T;
  // Some errors are expected and shouldn't notify the user at all.
  doNotReport?: boolean;
  // Codes that should be silently ignored (no notification, no report).
  skipCodes?: readonly string[];
  // Codes that should still notify but suppress the report button.
  noReportCodes?: readonly string[];
  // Default report behavior when no code-specific override applies. Defaults to true.
  allowReport?: boolean;
  // Notification id, e.g. to collapse repeated failures into a single toast.
  notificationId?: string;
}

/**
 * Shared catch-handler for endpoints that hit the Nexus GraphQL API.
 * Pulls the error code and diagnostic context out via graphErrorContext,
 * decides whether to surface a notification (and whether that notification
 * permits a bug report), and returns the caller-supplied fallback so the
 * chain recovers with a sensible default. Graph diagnostics are also logged
 * so bug reports carry the failing call / query / path locations.
 */
export function handleGraphError<T>(
  api: IExtensionApi,
  err: unknown,
  opts: IHandleGraphErrorOptions<T>,
): T {
  const ctx = graphErrorContext(err);
  if (opts.doNotReport) {
    log("warn", opts.title, { ...ctx, message: getErrorMessage(err) });
    return opts.fallback;
  }
  if (isRateLimited(err)) {
    log("warn", opts.title, { ...ctx, message: getErrorMessage(err) });
    notifyRateLimited(api);
    return opts.fallback;
  }
  const code = ctx.graphCode as string | undefined;
  if (code !== undefined && (opts.skipCodes?.includes(code) ?? false)) {
    return opts.fallback;
  }
  const noReport = code !== undefined && (opts.noReportCodes?.includes(code) ?? false);
  const allowReport = (opts.allowReport ?? true) && !noReport;
  if (Object.keys(ctx).length > 0) {
    log("warn", opts.title, ctx);
  }
  const notifyOpts: { allowReport: boolean; id?: string } = { allowReport };
  if (opts.notificationId !== undefined) {
    notifyOpts.id = opts.notificationId;
  }
  api.showErrorNotification(opts.title, unknownToError(err), notifyOpts);
  return opts.fallback;
}

export function resolveGraphError(t: TFunction, isLoggedIn: boolean, err: Error): string {
  if (err.message === "You must provide a version") {
    // is this still reported in this way?
    return t("You can't endorse a mod that has no version set.");
  }

  const errCode = getErrorCode(err);
  const msg = {
    NOT_DOWNLOADED_MOD: "You have not downloaded this mod from Nexus Mods yet.",
    TOO_SOON_AFTER_DOWNLOAD:
      "You have to wait {{waitingTime}} after downloading before you can endorse/rate things.",
    IS_OWN_MOD: "You can't endorse your own mods.",
    IS_OWN_CONTENT: "You can't endorse your own content.",
    UNAUTHORIZED: isLoggedIn
      ? "You cannot interact with this collection because you have been blocked by the curator."
      : "You have to be logged in to vote.",
  }[errCode];

  return msg;
}

const IGNORE_ERRORS = [
  "ENOENT",
  "EPROTO",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
];

/**
 * Puts back a mod's endorsement from before a request that failed, unless something has written
 * over its pending step since, such as a refresh with Nexus's answer.
 */
function restoreEndorsement(
  api: IExtensionApi,
  gameMode: string,
  modId: string,
  endorsedStatus: string,
) {
  if (api.getState().persistent.mods[gameMode]?.[modId]?.attributes?.endorsed === "pending") {
    api.store.dispatch(setModAttribute(gameMode, modId, "endorsed", endorsedStatus));
  }
}

function reportEndorseError(
  api: IExtensionApi,
  err: Error,
  type: "mod" | "collection",
  gameId: string,
  modId: number,
  version?: string,
) {
  const loggedIn = isLoggedIn(api.getState());
  const expectedError = resolveGraphError(api.translate, loggedIn, err);
  if (expectedError !== undefined) {
    api.sendNotification({
      type: "info",
      message: expectedError,
      replace: {
        waitingTime: type === "mod" ? api.translate("15 minutes") : api.translate("12 hours"),
      },
    });
  } else if (err instanceof TimeoutError) {
    const message = `A timeout occurred trying to endorse the ${type}, please try again later.`;
    api.sendNotification({
      type: "error",
      title: "Timeout",
      message,
      // No displayMS: an error goes to the notification bell and stays there until
      // dismissed. A short one would be shown as a toast and gone in a few seconds.
    });
  } else if (
    IGNORE_ERRORS.includes(err["code"]) ||
    err instanceof ProcessCanceled ||
    (err?.message ?? "").includes("getaddrinfo")
  ) {
    api.showErrorNotification(`Endorsing ${type} failed, please try again later`, err, {
      allowReport: false,
    });
  } else {
    const detail = processErrorMessage(err as NexusError);
    detail.Game = gameId ?? activeGameId(api.getState());
    if (type === "mod") {
      detail.Mod = modId;
    } else {
      detail.Collection = modId;
    }
    if (version !== undefined) {
      detail.Version = version;
    }
    let allowReport = detail.Servermessage === undefined;
    if (detail.noReport) {
      allowReport = false;
      delete detail.noReport;
    }
    showError(api.store.dispatch, `An error occurred endorsing a ${type}`, detail, { allowReport });
  }
}

export function endorseDirectImpl(
  api: IExtensionApi,
  nexus: Nexus,
  gameId: string,
  nexusId: number,
  version: string,
  endorsedStatus: string,
): BluebirdPromise<string> {
  return endorseMod(nexus, gameId, nexusId, version, endorsedStatus).catch((err) => {
    reportEndorseError(api, err, "mod", gameId, nexusId, version);
    return endorsedStatus;
  });
}

export function endorseThing(
  api: IExtensionApi,
  nexus: Nexus,
  gameId: string,
  modId: string,
  endorsedStatus: string,
) {
  const { store } = api;
  const gameMode = activeGameId(store.getState());
  const mod: IMod = getSafe(store.getState(), ["persistent", "mods", gameMode, modId], undefined);

  if (mod === undefined) {
    log("warn", "tried to endorse unknown mod", { gameId, modId });
    return;
  }

  if (mod.attributes?.modId !== undefined) {
    endorseModImpl(api, nexus, gameMode, mod, endorsedStatus);
  } else if (mod.attributes?.collectionId !== undefined) {
    endorseCollectionImpl(api, nexus, gameMode, mod, endorsedStatus);
  }
}

function convertCollectionEndorseStatus(input: string): string {
  // transform collection endorsed status to match what we store for mods

  return _.capitalize(input);
}

function endorseCollectionImpl(
  api: IExtensionApi,
  nexus: Nexus,
  gameMode: VortexGameId,
  mod: IMod,
  endorsedStatus: string,
) {
  const { store } = api;

  const gameId = modDownloadGame(mod, gameMode);

  const nexusCollectionId: number | undefined = mod.attributes?.collectionId
    ? parseInt(String(mod.attributes.collectionId), 10)
    : undefined;

  if (nexusCollectionId === undefined) {
    log("warn", "tried to endorse collection with no nexus collection id", {
      gameId,
      modId: mod.id,
    });
    return;
  }

  store.dispatch(setModAttribute(gameMode, mod.id, "endorsed", "pending"));
  const game = gameById(api.store.getState(), gameId);
  endorseCollection(nexus, nexusGameId(game), nexusCollectionId, endorsedStatus)
    .then((result: { success: boolean; endorsement: { status: string } }) => {
      store.dispatch(
        setModAttribute(
          gameMode,
          mod.id,
          "endorsed",
          convertCollectionEndorseStatus(result.endorsement.status),
        ),
      );
    })
    .catch((err: Error | NexusError) => {
      restoreEndorsement(api, gameMode, mod.id, endorsedStatus);
      reportEndorseError(api, err, "collection", gameId, nexusCollectionId);
    });
}

function endorseModImpl(
  api: IExtensionApi,
  nexus: Nexus,
  gameMode: VortexGameId,
  mod: IMod,
  endorsedStatus: string,
) {
  const { store } = api;

  const gameId = modDownloadGame(mod, gameMode);

  const nexusModId: number | undefined = mod.attributes?.modId
    ? parseInt(String(mod.attributes.modId), 10)
    : undefined;
  if (nexusModId === undefined) {
    log("warn", "tried to endorse mod with no nexus mod id", {
      gameId,
      modId: mod.id,
    });
    return;
  }
  const version: string =
    getSafe(mod.attributes, ["version"], undefined) ||
    getSafe(mod.attributes, ["modVersion"], undefined);

  if (!truthy(version)) {
    api.sendNotification({
      type: "info",
      message: api.translate("You can't endorse a mod that has no version set."),
    });
    return;
  }

  store.dispatch(setModAttribute(gameMode, mod.id, "endorsed", "pending"));
  const game = gameById(api.store.getState(), gameId);
  endorseMod(nexus, nexusGameId(game), nexusModId, version, endorsedStatus)
    .then((endorsed: string) => {
      store.dispatch(setModAttribute(gameMode, mod.id, "endorsed", endorsed));
    })
    .catch((err: Error | NexusError) => {
      restoreEndorsement(api, gameMode, mod.id, endorsedStatus);
      reportEndorseError(api, err, "mod", gameId, nexusModId, version);
    });
}

function processInstallError(
  api: IExtensionApi,
  error: any,
  downloadId: string,
  archiveName: string,
) {
  // This installation error handling function is intended to be used to
  //  handle installation errors that are obfuscated for some reason, and
  //  the installManager's error handling is not sufficient or is unable
  //  to relay certain pieces of information to the user.
  if (error instanceof DataInvalid) {
    const downloadExists = api.getState().persistent.downloads.files[downloadId] !== undefined;
    if (!downloadExists) {
      error["message"] =
        "Vortex attempted to install a mod archive which is no longer available " +
        "in its internal state - this usually happens if the archive was scheduled " +
        "to be installed but was removed before the installation was able to start.";
      error["archiveName"] = archiveName;
      api.showErrorNotification("Install Failed", error, {
        allowReport: false,
      });
    }
  }
}

function nexusLink(state: IState, mod: IMod, gameMode: VortexGameId) {
  const vortexGameId = modDownloadGame(mod, gameMode);
  const domain = nexusGameId(gameById(state, vortexGameId), vortexGameId);
  if (mod.attributes?.collectionSlug !== undefined) {
    return `https://www.nexusmods.com/${domain}/mods/${mod.attributes?.collectionSlug}`;
  } else {
    const nexusModId: number = parseInt(getSafe(mod.attributes, ["modId"], undefined), 10);
    return nexusModPageUrl(domain, nexusModId);
  }
}

export function refreshEndorsements(store: Redux.Store<any>, nexus: Nexus) {
  return BluebirdPromise.resolve(nexus.getEndorsements()).then((endorsements) => {
    const games = knownGames(store.getState());
    const gameIdByDomain = new Map<string, string>();
    const endorseMap: {
      [gameId: string]: { [modId: string]: EndorsedStatus };
    } = endorsements.reduce((prev, endorsement: IEndorsement) => {
      // can't trust anyone these days...
      if (
        endorsement.domain_name === undefined ||
        endorsement.status === undefined ||
        endorsement.mod_id === undefined
      ) {
        return prev;
      }

      if (!gameIdByDomain.has(endorsement.domain_name)) {
        gameIdByDomain.set(
          endorsement.domain_name,
          convertGameIdReverse(games, endorsement.domain_name),
        );
      }
      const gameId = gameIdByDomain.get(endorsement.domain_name);
      const modId = endorsement.mod_id;
      if (prev[gameId] === undefined) {
        prev[gameId] = {};
      }
      prev[gameId][modId] = endorsement.status;
      return prev;
    }, {});
    const state: IState = store.getState();
    // Collected and sent as one batch, skipping values that haven't changed: every change to
    // app.extensions or a mod re-renders the pages that select them (the Games page among
    // them), so one dispatch per extension froze the app for as many renders.
    const actions: Redux.Action[] = [];
    const extState = state.app.extensions ?? {};
    Object.keys(extState).forEach((extId) => {
      const modId = extState[extId].modId;

      if (modId !== undefined) {
        const endorsed = getSafe(endorseMap, [SITE_ID, modId], "Undecided");
        if (endorsed !== extState[extId].endorsed) {
          actions.push(setExtensionEndorsed(extId, endorsed));
        }
      }
    });
    const allMods = state.persistent.mods;
    Object.keys(allMods).forEach((gameId) => {
      Object.keys(allMods[gameId]).forEach((modId) => {
        const dlGame = modDownloadGame(allMods[gameId][modId], VortexGameId(gameId));
        const nexModId = getSafe(allMods, [gameId, modId, "attributes", "modId"], undefined);
        const oldEndorsed = getSafe(
          allMods,
          [gameId, modId, "attributes", "endorsed"],
          "Undecided",
        );
        const endorsed = getSafe(endorseMap, [dlGame, nexModId], "Undecided");
        if (endorsed !== oldEndorsed) {
          actions.push(setModAttribute(gameId, modId, "endorsed", endorsed));
        }
      });
    });
    // Dispatched here and now rather than through batchDispatch, which defers large batches: the
    // update check that follows reads these values, and a deferred batch built from this snapshot
    // could overwrite an endorsement the user changes in the meantime. The chunks are sized the
    // way batchDispatch sizes them.
    const chunkSize = calculateChunkSize(actions);
    for (let i = 0; i < actions.length; i += chunkSize) {
      const chunk = actions.slice(i, i + chunkSize);
      try {
        store.dispatch(batch(chunk));
      } catch {
        // one bad entry fails its whole batch, so apply the batch one action at a time and skip
        // only the actions that fail
        chunk.forEach((action) => {
          try {
            store.dispatch(action);
          } catch (err) {
            log("warn", "failed to update endorsement", {
              action: action.type,
              message: getErrorMessageOrDefault(err),
            });
          }
        });
      }
    }
  });
}

function filterByUpdateList(
  store: Redux.Store<any>,
  nexus: Nexus,
  gameId: VortexGameId,
  input: IMod[],
): BluebirdPromise<IMod[]> {
  const getGameId = (mod: IMod) => modDownloadGame(mod, gameId);

  // all game ids for which we have mods installed
  const gameIds = Array.from(new Set(input.map(getGameId)));

  interface IMinAgeMap {
    [gameId: string]: number;
  }
  interface IUpdateMap {
    [gameId: string]: IUpdateEntry[];
  }

  // for each game, stores the update time of the least recently updated mod
  const minAge: IMinAgeMap = input.reduce((prev: IMinAgeMap, mod: IMod) => {
    const modGameId = getGameId(mod);
    const lastUpdate = getSafe(mod.attributes, ["lastUpdateTime"], undefined);
    if (
      lastUpdate !== undefined &&
      (prev[modGameId] === undefined || prev[modGameId] > lastUpdate)
    ) {
      prev[modGameId] = lastUpdate;
    }
    return prev;
  }, {});

  return BluebirdPromise.reduce(
    gameIds,
    (prev: IUpdateMap, iterGameId: string) =>
      // minAge map may be missing certain gameIds when none of the installed mods
      //  for that gameId have the lastUpdateTime attribute. We still want to check for
      //  updates in this scenario - the lastUpdateTime attribute will be populated immediately
      //  after the update.
      fetchRecentUpdates(store, nexus, iterGameId, minAge[iterGameId] || 0).then((entries) => {
        prev[iterGameId] = entries;
        return prev;
      }),
    {},
  ).then((updateLists: IUpdateMap) => {
    const updateMap: { [gameId: string]: { [modId: string]: number } } = {};

    Object.keys(updateLists).forEach((iterGameId) => {
      updateMap[iterGameId] = updateLists[iterGameId].reduce((prev, entry) => {
        prev[entry.mod_id] =
          Math.max((entry as any).latest_file_update, (entry as any).latest_mod_activity) * 1000;
        return prev;
      }, {});
    });

    const now = Date.now();

    return input.filter((mod) => {
      const modGameId = getGameId(mod);
      if (updateMap[modGameId] === undefined) {
        // the game hasn't been checked for updates for so long we can't fetch an update range
        // long enough
        return true;
      }
      const lastUpdate = getSafe(mod.attributes, ["lastUpdateTime"], 0);
      // check anything for updates that is either in the update list and has been updated as
      // well as anything that has last been checked before the range of the update list
      return (
        lastUpdate < getSafe(updateMap, [modGameId, mod.attributes.modId], 1) ||
        now - lastUpdate > 28 * ONE_DAY
      );
    });
  });
}

export function checkForCollectionUpdates(
  store: Redux.Store<any>,
  nexus: Nexus,
  gameId: VortexGameId,
  mods: { [modId: string]: IMod },
): BluebirdPromise<{ errorMessages: string[]; updatedIds: string[] }> {
  const collectionIds = Object.keys(mods).filter(
    (modId) => mods[modId].attributes?.collectionId !== undefined,
  );

  return BluebirdPromise.all(
    collectionIds.map((modId) => {
      const query: Partial<ICollectionQuery> = {
        viewerIsBlocked: true,
        permissions: {
          global: true,
          key: true,
        },
        revisions: {
          revisionNumber: true,
          id: true,
          revisionStatus: true,
        },
      };
      const mod = mods[modId];
      return nexus
        .getCollectionGraph(query, mod.attributes?.collectionSlug)
        .then((collection) => {
          const currentRevision = collection.revisions
            .filter((rev) => rev.revisionStatus === "published")
            .sort((lhs, rhs) => rhs.revisionNumber - lhs.revisionNumber)[0];

          const batched = [setModAttribute(gameId, modId, "lastUpdateTime", Date.now())];
          if (
            currentRevision?.id !== mod.attributes?.revisionId &&
            currentRevision?.revisionNumber !== undefined
          ) {
            batched.push(
              setModAttribute(gameId, modId, "newestFileId", currentRevision.revisionNumber),
            );
            batched.push(
              setModAttribute(
                gameId,
                modId,
                "newestVersion",
                currentRevision.revisionNumber.toString(),
              ),
            );
          }
          batchDispatch(store, batched);
          return undefined;
        })
        .catch((err) => {
          const name = modName(mod, { version: true });
          const nameLink = `[url=${nexusLink(store.getState(), mod, gameId)}]${name}[/url]`;
          return `${nameLink}:<br/>${getErrorMessageOrDefault(err)}`;
        });
    }),
  ).then((messages) => ({
    errorMessages: messages,
    updatedIds: collectionIds,
  }));
}

function checkForModUpdates(
  store: Redux.Store<any>,
  nexus: Nexus,
  gameId: VortexGameId,
  modsList: IMod[],
  forceFull: boolean | "silent",
  now: number,
) {
  return filterByUpdateList(store, nexus, gameId, modsList).then((filteredMods: IMod[]) =>
    checkForModUpdatesImpl(store, nexus, gameId, modsList, filteredMods, forceFull, now),
  );
}

function checkForModUpdatesImpl(
  store: Redux.Store<any>,
  nexus: Nexus,
  gameId: VortexGameId,
  modsList: IMod[],
  filteredMods: IMod[],
  forceFull: boolean | "silent",
  now: number,
): BluebirdPromise<{ errorMessages: string[]; updatedIds: string[] }> {
  const filtered = new Set(filteredMods.map((mod) => mod.id));
  const tStore = store as ThunkStore<any>;
  let pos = 0;
  const progress = () => {
    tStore.dispatch(
      addNotification({
        id: "check-update-progress",
        type: "activity",
        message: "Checking mods for update",
        progress: (pos * 100) / filteredMods.length,
      }),
    );
    ++pos;
  };
  progress();
  if (forceFull) {
    log("info", "[update check] forcing full update check (nexus)", {
      count: modsList.length,
    });
  } else {
    log("info", "[update check] optimized update check (nexus)", {
      count: filteredMods.length,
      of: modsList.length,
    });
  }

  const updatedIds: string[] = [];
  const updatesMissed: IMod[] = [];

  const verP = ["attributes", "version"];
  const fileIdP = ["attributes", "fileId"];
  const newWerP = ["attributes", "newestVersion"];
  const newFileIdP = ["attributes", "newestFileId"];

  return BluebirdPromise.map(
    modsList,
    (mod: IMod) => {
      if (!forceFull && !filtered.has(mod.id)) {
        store.dispatch(setModAttribute(gameId, mod.id, "lastUpdateTime", now - 15 * ONE_MINUTE));
        return;
      }

      return checkModVersion(store, nexus, gameId, mod)
        .then(() => {
          const modNew = getSafe(
            store.getState(),
            ["persistent", "mods", gameId, mod.id],
            undefined,
          );

          const newestVerChanged =
            getSafe(modNew, newWerP, undefined) !== getSafe(mod, newWerP, undefined);
          const verChanged =
            getSafe(modNew, newWerP, undefined) !== getSafe(modNew, verP, undefined);
          const newestFileIdChanged =
            getSafe(modNew, newFileIdP, undefined) !== getSafe(mod, newFileIdP, undefined);
          const fileIdChanged =
            getSafe(modNew, newFileIdP, undefined) !== getSafe(modNew, fileIdP, undefined);

          const updateFound =
            (newestVerChanged && verChanged) || (newestFileIdChanged && fileIdChanged);

          if (updateFound) {
            updatedIds.push(mod.id);
            if (truthy(forceFull) && !filtered.has(mod.id)) {
              log("warn", "[update check] Mod update would have been missed with regular check", {
                modId: mod.id,
                lastUpdateTime: getSafe(mod, ["attributes", "lastUpdateTime"], 0),
                "before.newestVersion": getSafe(mod, newWerP, ""),
                "before.newestFileId": getSafe(mod, newFileIdP, ""),
                "after.newestVersion": getSafe(modNew, newWerP, ""),
                "after.newestFileId": getSafe(modNew, newFileIdP, ""),
              });
              updatesMissed.push(mod);
            } else {
              log("info", "[update check] Mod update detected", {
                modId: mod.id,
                lastUpdateTime: getSafe(mod, ["attributes", "lastUpdateTime"], 0),
                "before.newestVersion": getSafe(mod, newWerP, ""),
                "before.newestFileId": getSafe(mod, newFileIdP, ""),
                "after.newestVersion": getSafe(modNew, newWerP, ""),
                "after.newestFileId": getSafe(modNew, newFileIdP, ""),
              });
            }

            store.dispatch(setModAttribute(gameId, mod.id, "lastUpdateTime", now));
          }
        })
        .catch(TimeoutError, (err) => {
          const name = modName(mod, { version: true });
          return BluebirdPromise.resolve(`${name}:\nRequest timeout`);
        })
        .catch((err) => {
          const detail = processErrorMessage(err);
          if (detail.fatal) {
            return BluebirdPromise.reject(detail);
          }

          if (detail.message === undefined) {
            return BluebirdPromise.resolve(undefined);
          }

          const name = modName(mod, { version: true });
          const nameLink = `[url=${nexusLink(store.getState(), mod, gameId)}]${name}[/url]`;

          return detail.Servermessage !== undefined
            ? `${nameLink}:<br/>${detail.message}<br/>Server said: "${detail.Servermessage}"<br/>`
            : `${nameLink}:<br/>${detail.message}`;
        })
        .finally(() => {
          progress();
        });
    },
    { concurrency: 4 },
  )
    .finally(() => {
      log("info", "[update check] done");
      tStore.dispatch(dismissNotification("check-update-progress"));
      // if forceFull is 'silent' we show no notifications
      // if (forceFull === true) {
      //   if (updatesMissed.length === 0) {
      //     tStore.dispatch(addNotification({
      //       id: 'check-update-progress',
      //       type: 'info',
      //       message: 'Full update check found no updates that the regular check didn\'t.',
      //     }));
      //   } else {
      //     tStore.dispatch(addNotification({
      //       id: 'check-update-progress',
      //       type: 'info',
      //       message:
      //         'Full update found {{count}} updates that the regular check would have missed. '
      //         + 'Please send in a feedback with your log attached to help debug the cause.',
      //       replace: {
      //         count: updatesMissed.length,
      //       },
      //     }));
      //   }
      // }
    })
    .then((messages: string[]) => ({
      errorMessages: messages,
      updatedIds,
    }));
}

export function checkModVersionsImpl(
  store: Redux.Store<any>,
  nexus: Nexus,
  gameId: VortexGameId,
  mods: { [modId: string]: IMod },
  forceFull: boolean | "silent",
): BluebirdPromise<{ errors: string[]; modIds: string[] }> {
  const now = Date.now();

  const modsList: IMod[] = Object.keys(mods)
    .map((modId) => mods[modId])
    .filter((mod) => getSafe(mod.attributes, ["source"], undefined) === "nexus")
    .filter(
      (mod) => now - (getSafe(mod.attributes, ["lastUpdateTime"], 0) || 0) > UPDATE_CHECK_DELAY,
    );
  log("info", "[update check] checking mods for update (nexus)", {
    count: modsList.length,
  });

  const updatedIds: string[] = [];

  return refreshEndorsements(store, nexus)
    .then(() =>
      BluebirdPromise.all([
        checkForCollectionUpdates(store, nexus, gameId, mods),
        checkForModUpdates(store, nexus, gameId, modsList, forceFull, now),
      ]),
    )
    .then(
      (
        result: Array<{ errorMessages: string[]; updatedIds: string[] }>,
      ): { errors: string[]; modIds: string[] } => ({
        errors: [].concat(...result.map((r) => r.errorMessages.filter((msg) => msg !== undefined))),
        modIds: [].concat(...result.map((r) => r.updatedIds)),
      }),
    );
}

function errorFromNexusError(err: NexusError): string {
  switch (err.statusCode) {
    case 401:
      return "Login was refused, please review your API key.";
    default:
      return err.message;
  }
}

// Membership is encoded in the user payload / JWT as a set of role strings.
// Keep those literals in one place so the checks below can't drift.
export const MEMBERSHIP_ROLE = {
  premium: "premium",
  supporter: "supporter",
  lifetime: "lifetimepremium",
} as const;

/**
 * Derive the membership-related fields of userInfo from a user payload (API
 * response or decoded JWT). Single source of truth for the role checks, used by
 * both transformUserInfoFromApi and updateUserInfoFromRefreshedToken.
 */
function deriveMembership(user: Pick<IUserInfo, "membership_roles">): IMembership {
  return {
    isPremium: user.membership_roles.includes(MEMBERSHIP_ROLE.premium),
    isSupporter: user.membership_roles.includes(MEMBERSHIP_ROLE.supporter),
    isLifetime: user.membership_roles.includes(MEMBERSHIP_ROLE.lifetime),
  };
}

export function transformUserInfoFromApi(input: IUserInfo & { preferences: IPreference }) {
  const stateUserInfo: IValidateKeyDataV2 = {
    email: input.email,
    name: input.name,
    profileUrl: input.avatar,
    userId: Number.parseInt(input.sub),
    ...deriveMembership(input),
    ...input.preferences,
  };

  //log('info', 'transformUserInfoFromApi()', stateUserInfo);

  return stateUserInfo;
}

/**
 * Apply a background JWT refresh to the persisted userInfo without clearing it
 * or hitting the network.
 *
 * oauthSession refreshes the OAuth token in the background and writes the new
 * credentials into state. That state change must NOT trigger the full login validation cycle
 * (setUserInfo(undefined) + updateToken): doing so makes the avatar / premium
 * bar flicker and fires redundant requests that can trip Nexus rate limiting.
 *
 * The only thing that can meaningfully change across a refresh is the
 * membership carried in the token, so we decode it locally and patch just the
 * membership flags onto the existing userInfo. No request is made.
 */
export function updateUserInfoFromRefreshedToken(
  api: IExtensionApi,
  credentials: IOAuthCredentials,
): void {
  const existing = userInfoSelector(api.getState());
  if (existing === undefined) {
    // nothing persisted yet; a full login (handled elsewhere) will populate it
    return;
  }

  // jwt.decode returns the JSON payload, or null/string for malformed or
  // non-JSON tokens. safeParse validates the whole shape in one step and gives
  // us a fully typed payload (or a failure we can bail on) with no cast.
  const parsed = accessTokenSchema.safeParse(jwt.decode(credentials.token));
  if (!parsed.success) {
    return;
  }

  const membership = deriveMembership(parsed.data.user);

  // avoid a needless dispatch (and re-render) when nothing membership-related changed
  const unchanged = (Object.keys(membership) as (keyof IMembership)[]).every(
    (key) => existing[key] === membership[key],
  );
  if (unchanged) {
    return;
  }

  api.store.dispatch(setUserInfo({ ...existing, ...membership }));
}

export function getOAuthTokenFromState(api: IExtensionApi) {
  const state = api.getState();
  const apiKey = state.confidential.account?.["nexus"]?.["APIKey"];
  const oauthCred: IOAuthCredentials = state.confidential.account?.["nexus"]?.["OAuthCredentials"];

  //log('info', 'getOAuthTokenFromState()');
  //log('info', 'api key', apiKey !== undefined);
  //log('info', 'oauth cred', oauthCred !== undefined);

  return oauthCred !== undefined ? oauthCred.token : undefined;
}

/** How a read of the account ended. A rate limit gets its own case because it sets its own backoff. */
export type UserInfoRead = "updated" | "failed" | "rate-limited";

/** Re-read the account from the api into state. Resolves to how the read ended. */
export function getUserInfo(
  api: IExtensionApi,
  nexus: Nexus,
  /*userInfo: IValidateKeyResponse*/
): BluebirdPromise<UserInfoRead> {
  log("info", "updateUserInfo()");

  /**
   * This is where we are primarily updating the user info in the state.
   * I've added a check for the oauth token in the state, and if it exists, updates
   * from the nexus api instead of the information that was supplied in
   * oauth token itself as this could be out of date
   */
  //const token = getOAuthTokenFromState(api);

  if (isLoggedIn(api.getState())) {
    // get userinfo from api
    return BluebirdPromise.resolve(nexus.getUserInfo())
      .then((apiUserInfo): UserInfoRead => {
        // update state with new info from endpoint
        api.store.dispatch(setUserInfo(transformUserInfoFromApi(apiUserInfo)));
        //log('info', 'getUserInfo() nexus.getUserInfo response', apiUserInfo);
        return "updated";
      })
      .catch((err): UserInfoRead => {
        //log('error', `getUserInfo() nexus.getUserInfo response ${err.message}`, err);
        if (err instanceof ProcessCanceled) {
          // no connection, or the api was switched off; neither is worth a toast for a read
          // nobody asked for
          return "failed";
        }
        if (isRateLimited(err)) {
          // the features that needed the data report the limit themselves
          log("info", "membership re-read put off, rate limited");
          return "rate-limited";
        }
        showError(api.store.dispatch, "An error occurred refreshing user info", err, {
          allowReport: false,
        });
        return "failed";
      });
  }

  log("warn", "updateUserInfo() not logged in");
  return BluebirdPromise.resolve<UserInfoRead>("failed");

  /*
  return github.fetchConfig('api')
    .then(configObj => {
      const currentVer = getApplication().version;
      if ((currentVer !== '0.0.1')
        && (semver.lt(currentVer, configObj.minversion))) {
        nexus['disable']();
        api.sendNotification({
          type: 'warning',
          title: 'Vortex outdated',
          message: 'Your version of Vortex is quite outdated. Network features disabled.',
          actions: [
            {
              title: 'Check for update', action: () => {
                window.api.updater.checkForUpdates('stable', true);
              },
            },
          ],
        });
      }
    })
    .catch(err => {
      log('warn', 'Failed to fetch api config', { message: err.message });
    })
    .then(() => true);*/
}

// nexus-api retries a 401 with a token the session refreshed and rethrows it only once that
// hasn't helped, so one reaching us is final; 403 is an account we may no longer act for at all.
const REFUSED_STATUS_CODES = [401, 403];

// A dead refresh token is turned down by the OAuth token endpoint with 400 invalid_grant
// (RFC 6749 §5.2), and that is the error the request that needed the refresh fails with - not
// the site's 401 for the expired access token.
const REFUSED_OAUTH_CODES = ["invalid_grant"];

/**
 * Whether the site turned the credentials down, which is the only answer that means the session
 * is over — every other way a request can fail says nothing about the credentials.
 */
const isLoginRefused = (err: unknown): boolean =>
  REFUSED_STATUS_CODES.includes(getErrorStatusCode(err) ?? 0) ||
  REFUSED_OAUTH_CODES.includes(getErrorCode(err) ?? "");

/**
 * The account the access token describes on its own. All of this is signed into the token, so
 * reading it needs no request, which makes it the fallback for a session we hold credentials
 * for but can't reach the site to flesh out. The avatar and email only exist server-side and
 * come out empty; the header falls back to the generic account icon for an empty avatar.
 */
export function userInfoFromToken(token: string): IValidateKeyDataV2 | undefined {
  const parsed = accessTokenSchema.safeParse(jwt.decode(token));
  if (!parsed.success) {
    return undefined;
  }

  return {
    email: "",
    name: parsed.data.user.username,
    profileUrl: "",
    userId: parsed.data.user.id,
    ...deriveMembership(parsed.data.user),
  };
}

/**
 * Hand the OAuth session to nexus-api and validate it against the site. The session lives in
 * state and is refreshed by oauthSession; nexus-api only asks it for the token to send.
 * Resolves to whether the account was read from the site.
 */
export function updateToken(
  api: IExtensionApi,
  nexus: Nexus,
  credentials: IOAuthCredentials,
): BluebirdPromise<boolean> {
  log("info", "updateToken()");

  return BluebirdPromise.resolve(nexus.setTokenProvider(tokenProviderFor(api)))
    .then(() => {
      if (!isLoggedIn(api.getState())) {
        // priming the provider refreshed the token, the site refused, and the session is gone
        return false;
      }
      return BluebirdPromise.resolve(nexus.getUserInfo()).then((apiUserInfo) => {
        api.store.dispatch(setUserInfo(transformUserInfoFromApi(apiUserInfo)));
        return true;
      });
    })
    .catch((err: unknown) => {
      if (isLoginRefused(err)) {
        refuseLogin(api, err);
        return false;
      }

      // Anything else - offline, a timeout, a 500 - says nothing about the session, so the last
      // known account is still the best answer we have. Clearing it left the header with no
      // account *and* no login button, because the credentials in state still count as logged in.
      log("info", "couldn't validate the login, keeping the known account", {
        message: getErrorMessage(err),
      });
      if (userInfoSelector(api.getState()) === undefined) {
        // nothing persisted to keep - a first run offline, or a session an older build
        // already wiped - so fall back to what the token itself says
        const fromToken = userInfoFromToken(credentials.token);
        if (fromToken !== undefined) {
          api.store.dispatch(setUserInfo(fromToken));
        }
      }
      api.events.emit("did-login", err);
      return false;
    });
}

export function updateKey(api: IExtensionApi, nexus: Nexus, key: string): BluebirdPromise<boolean> {
  return (
    BluebirdPromise.resolve(nexus.setKey(key))
      .then(() => true)
      //.then(userInfo => updateUserInfo(api, nexus))
      // don't stop the login just because the github rate limit is exceeded
      .catch(RateLimitExceeded, () => BluebirdPromise.resolve(true))
      .catch(TimeoutError, (err) => {
        api.sendNotification({
          type: "error",
          message: "API Key validation timed out",
          actions: [
            {
              title: "Retry",
              action: (dismiss) => {
                updateKey(api, nexus, key);
                dismiss();
              },
            },
          ],
        });
        api.store.dispatch(setUserInfo(undefined));
        api.events.emit("did-login", err);
        return false;
      })
      .catch(NexusError, (err) => {
        api.sendNotification({
          id: "nexus-login-failed",
          type: "error",
          title: "Failed to log in",
          message: errorFromNexusError(err),
          actions: [
            {
              title: "Try again",
              action: (dismiss) => {
                updateKey(api, nexus, key);
                dismiss();
              },
            },
          ],
        });
        api.store.dispatch(setUserInfo(undefined));
        api.events.emit("did-login", err);
        return false;
      })
      .catch(ProcessCanceled, (err) => {
        log("debug", "login canceled", err.message);
        api.sendNotification({
          id: "nexus-login-failed",
          type: "error",
          title: "Failed to log in",
          message: err.message,
          actions: [
            {
              title: "Try again",
              action: (dismiss) => {
                updateKey(api, nexus, key);
                dismiss();
              },
            },
          ],
        });
        api.store.dispatch(setUserInfo(undefined));
        api.events.emit("did-login", err);
        return false;
      })
      .catch((err) => {
        const t = api.translate;
        api.showErrorNotification(
          err.code === "ESOCKETTIMEDOUT"
            ? "Connection to nexusmods.com timed out, please check your internet connection"
            : "Failed to log in",
          err,
          {
            actions: [
              {
                title: "Retry",
                action: (dismiss) => {
                  updateKey(api, nexus, key);
                  dismiss();
                },
              },
            ],
          },
        );
        api.store.dispatch(setUserInfo(undefined));
        api.events.emit("did-login", err);
        return false;
      })
  );
}

let nexusGamesCache: IGameListEntry[] = [];

let onCacheLoaded: () => void;
const cachePromise = new BluebirdPromise((resolve) => (onCacheLoaded = resolve));

function cachePath() {
  return path.join(getVortexPath("temp"), "nexus_gamelist.json");
}

export function retrieveNexusGames(nexus: Nexus) {
  return fs
    .readFileAsync(cachePath(), { encoding: "utf8" })
    .then((cacheData) => {
      nexusGamesCache = JSON.parse(cacheData);
    })
    .catch(() => {
      // ignore missing cache
    })
    .then(() => BluebirdPromise.resolve(jsonRequest<IGameListEntry[]>(GAMES_JSON_URL)))
    .then((gamesList) => {
      nexusGamesCache = gamesList.sort((lhs, rhs) => lhs.name.localeCompare(rhs.name));
      return fs.writeFileAsync(cachePath(), JSON.stringify(gamesList));
    })
    .catch((err) => {
      // maybe network issues, may not be problematic
      log("warn", "failed to fetch list of nexus games", {
        error: err.message,
      });
    })
    .then(() => {
      onCacheLoaded();
    });

  /* could also do this through the API but fetching a static file is more efficient
  nexus.getGames()
    .then(games => {
      nexusGamesCache = games.sort((lhs, rhs) => lhs.name.localeCompare(rhs.name));
      onCacheLoaded();
    })
    .catch(err => null);
  */
}

export function nexusGames(): IGameListEntry[] {
  return nexusGamesCache;
}

export function nexusGamesProm(): BluebirdPromise<IGameListEntry[]> {
  return cachePromise.then(() => nexusGamesCache);
}

export function numericGameIdToDomainName(gameId: NexusGameId): NexusGameDomain | undefined {
  const domain = nexusGamesCache.find((g) => g.id === gameId)?.domain_name;
  if (domain === undefined) return undefined;
  return NexusGameDomain(domain);
}

export function domainToNumericGameId(domain: NexusGameDomain): NexusGameId | undefined {
  const lowered = domain.toLowerCase();
  const id = nexusGamesCache.find((g) => g.domain_name.toLowerCase() === lowered)?.id;
  return id === undefined ? undefined : NexusGameId(id);
}
