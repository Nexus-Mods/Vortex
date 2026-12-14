import { readFile } from "node:fs/promises";

import { getErrorMessageOrDefault, unknownToError, type VortexGameId } from "@vortex/shared";

import { log } from "../../../logging";
import type { IErrorOptions } from "../../../types/IExtensionContext";
import Debouncer from "../../../util/Debouncer";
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

/** A game's generated files as their module rendered them. */
interface GeneratedFilesRender {
  gameMode: VortexGameId;
  files: IGeneratedFile[];
}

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

/** How the coordinator tells its module how writes end; the module reports a streak once. */
export interface GeneratedFilesWriteReporting {
  reportError(message: string, error: Error, options?: IErrorOptions): void;
  writeSucceeded(): void;
}

export interface GeneratedFilesApplyCoordinatorOptions {
  /** what the files are, in reports and logs: "plugin list" */
  label: string;
  /** whether a file on disk differs from its render; without it, changes made outside Vortex are left */
  isOutsideChange?: (destinationPath: string, onDisk: Uint8Array, rendered: Uint8Array) => boolean;
}

/**
 * Keeps a game's generated files written through Apply: asks for each new render to be written,
 * retries a write a held file stopped, reports one that failed, and writes over changes made
 * outside Vortex.
 */
export class GeneratedFilesApplyCoordinator {
  readonly #writer: GeneratedFilesApplyWriter;
  readonly #reporting: GeneratedFilesWriteReporting;
  readonly #options: GeneratedFilesApplyCoordinatorOptions;
  /** the render handed over last */
  #render: GeneratedFilesRender | undefined;
  /** the render Apply last confirmed on disk, which needs no further write */
  #renderOnDisk: IGeneratedFile[] | undefined;
  /** the render whose write hasn't ended */
  #requestedRender: IGeneratedFile[] | undefined;
  /** the write asked for last */
  #pendingWrite: Promise<void> | undefined;
  /** the retries of a write a held file stopped, and when the first of those writes failed */
  #heldFileRetry: { firstFailedAt: number; attempt: number; timer?: NodeJS.Timeout } | undefined;
  readonly #outsideChangeCheck = new Debouncer(
    () => this.#writeOverOutsideChange(),
    OUTSIDE_CHANGE_DELAY_MS,
  );

  constructor(
    writer: GeneratedFilesApplyWriter,
    reporting: GeneratedFilesWriteReporting,
    options: GeneratedFilesApplyCoordinatorOptions,
  ) {
    this.#writer = writer;
    this.#reporting = reporting;
    this.#options = options;
  }

  /** Whether Apply writes the game's generated files. */
  public writesThroughApply(gameMode: VortexGameId): boolean {
    return this.#writer.writesThroughApply(gameMode);
  }

  /** Takes the game's latest render and asks for it to be written, unless it is on disk or being written. */
  public write(gameMode: VortexGameId, files: IGeneratedFile[]): void {
    const render = { gameMode, files };
    this.#render = render;
    if (sameRender(this.#renderOnDisk, files) || sameRender(this.#requestedRender, files)) {
      return;
    }
    this.#stopHeldFileRetries();
    this.#requestWrite(render);
  }

  /** Looks at the files once a change to them settles, and writes over one made outside Vortex. */
  public outsideChangeSeen(): void {
    this.#outsideChangeCheck.schedule();
  }

  /** Resolves once the write asked for last has ended. */
  public async lastWriteEnded(): Promise<void> {
    await this.#pendingWrite;
  }

  /** Forgets the render, and stops retrying and looking at changes. */
  public stop(): void {
    this.#render = undefined;
    this.#renderOnDisk = undefined;
    this.#stopHeldFileRetries();
    this.#outsideChangeCheck.clear();
  }

  #requestWrite({ gameMode, files }: GeneratedFilesRender): void {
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
        this.#reporting.writeSucceeded();
        this.#stopHeldFileRetries();
        return;
      case GeneratedFilesWriteStatus.HeldFile:
        this.#retryHeldFileWrite(outcome.error);
        return;
      case GeneratedFilesWriteStatus.Failed:
        // retrying can't fix it; the next render tries again
        this.#stopHeldFileRetries();
        this.#reporting.reportError(`failed to write ${this.#options.label}`, outcome.error, {
          allowReport: outcome.allowReport,
        });
        return;
      default: {
        const exhausted: never = outcome;
        return exhausted;
      }
    }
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
      this.#reporting.reportError(`failed to write ${this.#options.label}`, error, {
        allowReport: false,
      });
      return;
    }
    const delay =
      HELD_FILE_RETRY_DELAYS_MS[Math.min(retry.attempt, HELD_FILE_RETRY_DELAYS_MS.length - 1)];
    retry.attempt += 1;
    retry.timer = setTimeout(
      () => {
        const render = this.#render;
        if (render === undefined || !this.#writer.writesThroughApply(render.gameMode)) {
          this.#stopHeldFileRetries();
          return;
        }
        this.#requestWrite(render);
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
    const { isOutsideChange, label } = this.#options;
    if (isOutsideChange === undefined) {
      return;
    }
    const render = this.#render;
    // nothing is rendered yet, or a write of ours is under way: whatever happens next writes them
    if (
      render === undefined ||
      this.#requestedRender !== undefined ||
      this.#heldFileRetry !== undefined ||
      !this.#writer.writesThroughApply(render.gameMode)
    ) {
      return;
    }
    for (const { destinationPath, content } of render.files) {
      let onDisk: Uint8Array | undefined;
      try {
        onDisk = await withFileRetry(() => readFile(destinationPath));
      } catch (err) {
        // a file that is gone or unreadable is written over all the same
        log("info", `couldn't read a changed ${label}`, {
          destinationPath,
          error: getErrorMessageOrDefault(err),
        });
      }
      // stopped, or handed a later render, while the file was read
      if (this.#render !== render) {
        return;
      }
      if (onDisk === undefined || isOutsideChange(destinationPath, onDisk, content)) {
        this.#requestWrite(render);
        return;
      }
    }
  }
}
