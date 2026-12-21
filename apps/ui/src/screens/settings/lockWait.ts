/*
 * The wait the backend imposes after too many wrong passcodes (`Api`, "App
 * lock"), as the passcode dialog counts it down, in the lock screen's words
 * (30 秒后再试).
 */

/**
 * When a wait of `ms` learnt at `at` ends, epoch ms; 0 when there is none.
 * The backend's figure (`AppLockStatus.retryAfterMs`, or a `throttled`
 * `ApiError`'s) does not count down on its own, so it is turned into a time
 * as soon as it arrives.
 */
export function waitUntil(ms: number | null | undefined, at: number): number {
  return ms != null && ms > 0 ? at + ms : 0;
}

/** How a wait of `ms` is said: seconds under a minute, then whole minutes, both rounded up (30 秒, 5 分钟). */
export function waitAmount(ms: number): { unit: 'seconds' | 'minutes'; n: number } {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  return seconds < 60 ? { unit: 'seconds', n: seconds } : { unit: 'minutes', n: Math.ceil(seconds / 60) };
}

/** How long until what `waitAmount` says changes, ms: the countdown redraws then, and no more often. */
export function untilNextChange(left: number): number {
  if (left <= 0) return 0;
  const step = left > 60_000 ? 60_000 : 1000;
  return left % step || step;
}
