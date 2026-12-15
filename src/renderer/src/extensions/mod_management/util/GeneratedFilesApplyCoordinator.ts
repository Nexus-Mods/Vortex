import { readFile } from "node:fs/promises";

import { getErrorMessageOrDefault, unknownToError, type VortexGameId } from "@vortex/shared";

import { log } from "../../../logging";
import type { IErrorOptions } from "../../../types/IExtensionContext";
import Debouncer from "../../../util/Debouncer";
import { recordErrorSpan } from "../../../util/errorHandling";
import { withFileRetry } from "../../../util/fileRetry";
import type { GeneratedFilesApplyWriter } from "./generatedFilesApplyWriter";
import { GeneratedFilesWriteStatus, type GeneratedFilesWriteOutcome } from "./generatedFilesWrite";
import type { IGeneratedFile } from "./lockfileContributions";

/** How long the change events of one edit to the files are collected before a look. */
const OUTSIDE_CHANGE_DELAY_MS = 500;

/** How long to wait before each retry of a write a held file stopped; later ones wait the last. */
const HELD_FILE_RETRY_DELAYS_MS = [5_000, 30_000];

/** How long writes a held file stops are retried before the user is told. */
const HELD_FILE_RETRY_LIMIT_MS = 120_000;

/** What the user and telemetry are told when a write fails. */
const WRITE_FAILED = "failed to write generated files";

/** One module's generated files for a game, as it rendered them last. */
export interface GeneratedFilesPart {
  /** names the module in logs: "plugin lists" */
  contributor: string;
  files: IGeneratedFile[];
  /** whether a file on disk differs from its render; without it, changes made outside Vortex are left */
  isOutsideChange?: (destinationPath: string, onDisk: Uint8Array, rendered: Uint8Array) => boolean;
}

/** Tells the user a write failed. */
export type ReportWriteError = (message: string, error: Error, options?: IErrorOptions) => void;

/** Whether two renders hold the same bytes at the same paths. */
const sameRender = (
  lhs: readonly IGeneratedFile[] | undefined,
  rhs: readonly IGeneratedFile[],
): boolean =>
  lhs?.length === rhs.length &&
  lhs.every(
    (file, idx) =>
      file.destinationPath === rhs[idx].destinationPath &&
      Buffer.compare(file.content, rhs[idx].content) === 0,
  );

/**
 * Keeps a game's generated files written through Apply: asks for each new render of any module's
 * part to be written, retries a write a held file stopped, reports failures once until a write
 * succeeds, and writes over changes made outside Vortex. One Apply run writes every part.
 */
export class GeneratedFilesApplyCoordinator {
  readonly #writer: GeneratedFilesApplyWriter;
  readonly #reportError: ReportWriteError;
  /** the game the parts are for */
  #gameMode: VortexGameId | undefined;
  /** by contributor, the parts handed over last */
  readonly #parts = new Map<string, GeneratedFilesPart>();
  /** the render Apply last confirmed on disk, which needs no further write */
  #renderOnDisk: IGeneratedFile[] | undefined;
  /** the render whose write hasn't ended */
  #requestedRender: IGeneratedFile[] | undefined;
  /** the write asked for last */
  #pendingWrite: Promise<void> | undefined;
  /** the retries of a write a held file stopped, and when the first of those writes failed */
  #heldFileRetry: { firstFailedAt: number; attempt: number; timer?: NodeJS.Timeout } | undefined;
  /** whether the user was told of a failure since the last write that succeeded */
  #failureReported = false;
  readonly #outsideChangeCheck = new Debouncer(
    () => this.#writeOverOutsideChange(),
    OUTSIDE_CHANGE_DELAY_MS,
  );

  constructor(writer: GeneratedFilesApplyWriter, reportError: ReportWriteError) {
    this.#writer = writer;
    this.#reportError = reportError;
  }

  /** Whether Apply writes the game's generated files. */
  public writesThroughApply(gameMode: VortexGameId): boolean {
    return this.#writer.writesThroughApply(gameMode);
  }

  /** Takes a module's latest part and asks for the game's files to be written if they changed. */
  public write(gameMode: VortexGameId, part: GeneratedFilesPart): void {
    if (gameMode !== this.#gameMode) {
      this.#forgetGame();
      this.#gameMode = gameMode;
    }
    this.#parts.set(part.contributor, part);
    const files = this.#render();
    if (sameRender(this.#renderOnDisk, files) || sameRender(this.#requestedRender, files)) {
      return;
    }
    this.#stopHeldFileRetries();
    this.#requestWrite(gameMode, files);
  }

  /** A module's latest part of the game's files; undefined while it handed none over. */
  public partOf(gameMode: VortexGameId, contributor: string): IGeneratedFile[] | undefined {
    return gameMode === this.#gameMode ? this.#parts.get(contributor)?.files : undefined;
  }

  /** Looks at the files once a change to them settles, and writes over one made outside Vortex. */
  public outsideChangeSeen(): void {
    this.#outsideChangeCheck.schedule();
  }

  /** Resolves once the write asked for last has ended. */
  public async lastWriteEnded(): Promise<void> {
    await this.#pendingWrite;
  }

  /** Forgets a module's part of the game; with none left, stops retrying and looking at changes. */
  public stop(gameMode: VortexGameId, contributor: string): void {
    if (gameMode !== this.#gameMode) {
      return;
    }
    this.#parts.delete(contributor);
    this.#renderOnDisk = undefined;
    if (this.#parts.size === 0) {
      this.#forgetGame();
    }
  }

  #forgetGame(): void {
    this.#gameMode = undefined;
    this.#parts.clear();
    this.#renderOnDisk = undefined;
    this.#failureReported = false;
    this.#stopHeldFileRetries();
    this.#outsideChangeCheck.clear();
  }

  /** Every part's files. */
  #render(): IGeneratedFile[] {
    return [...this.#parts.values()].flatMap(({ files }) => files);
  }

  #requestWrite(gameMode: VortexGameId, files: IGeneratedFile[]): void {
    this.#renderOnDisk = undefined;
    this.#requestedRender = files;
    this.#pendingWrite = this.#writer.requestWrite(gameMode).then(
      (outcome) => this.#writeEnded(files, outcome),
      (err: unknown) =>
        this.#writeEnded(files, {
          status: GeneratedFilesWriteStatus.Failed,
          error: unknownToError(err),
          allowReport: true,
        }),
    );
  }

  /** Takes in how the write of `files` ended, unless a later write replaced it. */
  #writeEnded(files: IGeneratedFile[], outcome: GeneratedFilesWriteOutcome) {
    if (this.#requestedRender !== files) {
      return;
    }
    this.#requestedRender = undefined;
    switch (outcome.status) {
      case GeneratedFilesWriteStatus.Written:
        this.#renderOnDisk = files;
        this.#failureReported = false;
        this.#stopHeldFileRetries();
        return;
      case GeneratedFilesWriteStatus.HeldFile:
        this.#retryHeldFileWrite(outcome.error);
        return;
      case GeneratedFilesWriteStatus.Failed:
        // retrying can't fix it; the next render tries again
        this.#stopHeldFileRetries();
        this.#report(outcome.error, outcome.allowReport);
        return;
      default: {
        const exhausted: never = outcome;
        return exhausted;
      }
    }
  }

  /** Tells the user of a failure, once until a write succeeds; later ones go to the log and telemetry. */
  #report(error: Error, allowReport: boolean) {
    if (this.#failureReported) {
      log("warn", WRITE_FAILED, { error: getErrorMessageOrDefault(error) });
      if (allowReport) {
        recordErrorSpan(WRITE_FAILED, error);
      }
      return;
    }
    this.#failureReported = true;
    this.#reportError(WRITE_FAILED, error, { allowReport });
  }

  /**
   * Writes the latest render again once the held file may be free, for as long as the retry
   * limit allows; past it, tells the user.
   */
  #retryHeldFileWrite(error: Error) {
    const now = Date.now();
    const retry = this.#heldFileRetry ?? { firstFailedAt: now, attempt: 0 };
    const retryEndsAt = retry.firstFailedAt + HELD_FILE_RETRY_LIMIT_MS;
    if (now >= retryEndsAt) {
      this.#stopHeldFileRetries();
      this.#report(error, false);
      return;
    }
    const delay =
      HELD_FILE_RETRY_DELAYS_MS[Math.min(retry.attempt, HELD_FILE_RETRY_DELAYS_MS.length - 1)];
    retry.attempt += 1;
    retry.timer = setTimeout(
      () => {
        const gameMode = this.#gameMode;
        if (gameMode === undefined || !this.#writer.writesThroughApply(gameMode)) {
          this.#stopHeldFileRetries();
          return;
        }
        this.#requestWrite(gameMode, this.#render());
      },
      Math.min(delay, retryEndsAt - now),
    );
    this.#heldFileRetry = retry;
  }

  #stopHeldFileRetries() {
    clearTimeout(this.#heldFileRetry?.timer);
    this.#heldFileRetry = undefined;
  }

  /** Asks Apply to write the files over a change made outside Vortex. */
  async #writeOverOutsideChange(): Promise<void> {
    const gameMode = this.#gameMode;
    // nothing is rendered yet, or a write of ours is under way: whatever happens next writes them
    if (
      gameMode === undefined ||
      this.#requestedRender !== undefined ||
      this.#heldFileRetry !== undefined ||
      !this.#writer.writesThroughApply(gameMode)
    ) {
      return;
    }
    for (const { contributor, files, isOutsideChange } of this.#parts.values()) {
      if (isOutsideChange === undefined) {
        continue;
      }
      for (const { destinationPath, content } of files) {
        let onDisk: Uint8Array | undefined;
        try {
          onDisk = await withFileRetry(() => readFile(destinationPath));
        } catch (err) {
          // a file that is gone or unreadable is written over all the same
          log("info", "couldn't read a changed generated file", {
            contributor,
            destinationPath,
            error: getErrorMessageOrDefault(err),
          });
        }
        // stopped, or handed a later part, while the file was read
        if (this.#parts.get(contributor)?.files !== files) {
          return;
        }
        if (onDisk === undefined || isOutsideChange(destinationPath, onDisk, content)) {
          this.#requestWrite(gameMode, this.#render());
          return;
        }
      }
    }
  }
}
