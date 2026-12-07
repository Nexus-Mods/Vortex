import type { NexusGameId, RecordedGameUid, VortexGameId } from "@vortex/shared";

/**
 * A game the extension registers, as its `info.json` declares it under `contributes.games`.
 *
 * At least one of `nexusGameId` and `gameUid` is set, Vortex guarantees it before the extension
 * runs.
 */
export interface DeclaredGame {
  /** The name of the game. */
  readonly name: string;
  /** The Nexus Mods game this game's mods are published on. */
  readonly nexusGameId?: NexusGameId;
  /**
   * The game's id in the Nexus Mods game catalogue, as written in `info.json`. The catalogue may
   * since have retired it, which is why this is a {@link RecordedGameUid} and not a `GameUid`.
   */
  readonly gameUid?: RecordedGameUid;
}

/**
 * A game the extension is relevant to without registering it, as declared under
 * `contributes.gameEnhancements`.
 *
 * Exactly one of `nexusGameId` and `gameUid` is set, Vortex guarantees it before the extension
 * runs.
 */
export interface DeclaredGameEnhancement {
  /** Every game whose mods are published on this Nexus Mods game. */
  readonly nexusGameId?: NexusGameId;
  /** One game exactly, as written in `info.json`. See {@link DeclaredGame.gameUid}. */
  readonly gameUid?: RecordedGameUid;
}

/**
 * What an extension's own `info.json` declares, as Vortex parsed and validated it. Passed to the
 * extension's init function as its second argument.
 *
 * Only the declaration: values Vortex resolves later, such as a game's current `GameUid`, aren't
 * in it. New fields may be added.
 *
 * Vortex versions before this was added don't pass it, so an extension that must also run on them
 * checks for `undefined` before using it.
 */
export interface ExtensionDeclaration {
  /** The games the extension registers, keyed by the id it registers them under. */
  readonly games: Readonly<Record<VortexGameId, DeclaredGame>>;
  /** The games the extension is relevant to without registering them. */
  readonly gameEnhancements: readonly DeclaredGameEnhancement[];
}
