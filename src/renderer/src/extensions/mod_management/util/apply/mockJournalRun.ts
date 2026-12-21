import { JournalPhase, JournalReadStatus, type Journal, type JournalRun } from "./journal";

/** A journal as its run changes it. */
interface MockJournal extends Journal {
  changing: Set<number>;
  done: Set<number>;
  kept: Set<number>;
  undone: Set<number>;
  removedFolders: Journal["removedFolders"][number][];
}

/** A journal run in memory, for tests of what uses one; it holds no journal at first. */
export const mockJournalRun = (): JournalRun => {
  let journal: MockJournal | undefined;
  const record = async (change: (current: MockJournal) => void): Promise<void> => {
    if (journal === undefined) {
      throw new Error("no run was started");
    }
    change(journal);
  };
  return {
    read: async () =>
      journal === undefined
        ? { status: JournalReadStatus.None }
        : { status: JournalReadStatus.Found, journal: structuredClone(journal) },
    start: async (entries, runId, details = {}) => {
      if (journal !== undefined) {
        return false;
      }
      journal = structuredClone({
        ...details,
        runId,
        entries: [...entries],
        phase: JournalPhase.Applying,
        changing: new Set<number>(),
        done: new Set<number>(),
        kept: new Set<number>(),
        undone: new Set<number>(),
        createdFolders: [],
        removedFolders: [],
      });
      return true;
    },
    resume: () => Promise.resolve(),
    markChanging: (index) => record(({ changing }) => changing.add(index)),
    markDone: (index, isKept) =>
      record(({ done, kept }) => {
        done.add(index);
        if (isKept === true) {
          kept.add(index);
        }
      }),
    recordFolder: (index, path) =>
      record(({ createdFolders }) => createdFolders.push({ index, path })),
    recordRemovedFolder: (folder) => record(({ removedFolders }) => removedFolders.push(folder)),
    startRollback: () =>
      record((current) => {
        current.phase = JournalPhase.RollingBack;
      }),
    markUndone: (index) => record(({ undone }) => undone.add(index)),
    close: () => Promise.resolve(),
    finish: async () => {
      journal = undefined;
    },
  };
};

/** A journal run whose journal can't be read, which also keeps a run from starting. */
export const mockUnreadableJournalRun = (): JournalRun => ({
  ...mockJournalRun(),
  read: () => Promise.resolve({ status: JournalReadStatus.Invalid }),
  start: () => Promise.resolve(false),
});

/** `journal` for a run killed once it starts: it records the run's steps and nothing after them. */
export const killedOnceStarted = (journal: JournalRun): JournalRun => {
  const killed = () => Promise.reject(new Error("killed"));
  return {
    ...journal,
    markChanging: killed,
    markDone: killed,
    recordFolder: killed,
    recordRemovedFolder: killed,
    startRollback: killed,
    markUndone: killed,
    finish: killed,
  };
};

/** `journal` for a run that can't end it, as when another program holds it. */
export const heldAtFinish = (journal: JournalRun): JournalRun => ({
  ...journal,
  finish: () => Promise.reject(new Error("held by a scanner")),
});
