// top-level file for the 'api' which exposes components
// that should be available to extensions

import PromiseBB from "bluebird";

import * as actions from "./actions/index";
import { log } from "./logging";
import * as types from "./types/api";
import * as util from "./util/api";
import * as fs from "./util/fs";
import * as selectors from "./util/selectors";

export * from "./controls/api";
export { ComponentEx, PureComponentEx } from "./controls/ComponentEx";
// TODO: don't re-export bluebird Promis as "Promise", that's fucking insidious
export { actions, PromiseBB as Promise, fs, log, selectors, types, util };

export * from "./views/api";

// The new modal. Unlike `Modal` from controls, a question opened over it keeps keyboard focus.
export { ModalPanel, ModalWrapper } from "./ui/components/modal/Modal";
// The new button, for the actions in that modal.
export { Button } from "./ui/components/button/Button";

export { VortexError } from "@vortex/shared";
export type {
  VortexErrorKind,
  VortexErrorData,
  VortexErrorKindMap,
  FileSystemErrorData,
  OsErrorData,
} from "@vortex/shared";

export {
  VortexGameId,
  VortexProfileId,
  NexusGameId,
  NexusGameDomain,
  GameUid,
  RecordedGameUid,
  GameStoreId,
  toGameStoreId,
} from "@vortex/shared";
