/**
 * Drain the queued continuations and microtasks so pending flows settle before a NEGATIVE
 * assertion or a fake-timer step, without betting on a wall-clock delay.
 *
 * TODO: get rid of this once bluebird is out of the picture.
 */
export async function flushAsync(): Promise<void> {
  // enough rounds to run a few chained continuations, each scheduling the next
  const ROUNDS = 5;
  for (let round = 0; round < ROUNDS; round += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/**
 * Wait a wall-clock interval, for a NEGATIVE assertion behind a real timer (a debounce or a
 * scheduled write) that must have had its chance to fire. Positive waits use vi.waitFor.
 *
 * You should not be using this in the first place. A sleep is a guess about how long the code
 * under test needs: too short and the test passes without the thing ever having had its chance
 * to happen, too long and the suite crawls, and on a loaded machine either can flip. Wait for the
 * actual condition with `vi.waitFor`, await the operation or queue that does the work, or drive
 * the timers yourself with `vi.useFakeTimers()` and `vi.advanceTimersByTimeAsync`.
 */
export function settle(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
