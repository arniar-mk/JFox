/*
 * Automatic recovery of a stream that fails while it plays. A stream's
 * address at its site is often signed for a short while (a minute, a few):
 * once it has expired, the media stops loading although nothing is wrong.
 * Asking the play address again makes the backend resolve the stream anew
 * (spec M8 §4.3), so the player retries by itself, with the same address and
 * the position kept. A stream that fails at once must still stop: it gets
 * one retry, given back once it has played a while since the last one, so
 * every expiry window gets a recovery of its own.
 */

/** Retries a stream gets at a time. */
export const RETRIES = 1;
/** Playback (real time spent playing) since the last recovery that gives the retries back. */
export const RESTORE_AFTER_MS = 30_000;

export class RecoveryBudget {
  private left: number;
  /** Ms spent playing since the last recovery, in runs that have ended. */
  private played = 0;
  /** When the current run of playing began, or `null` while not playing. */
  private since: number | null = null;

  constructor(
    private readonly retries: number = RETRIES,
    private readonly restoreAfterMs: number = RESTORE_AFTER_MS,
  ) {
    this.left = retries;
  }

  /** Whether the stream is playing at `now` (epoch ms): time spent playing gives the retries back. */
  observe(playing: boolean, now: number): void {
    if (playing && this.since === null) this.since = now;
    if (!playing && this.since !== null) {
      this.played += now - this.since;
      this.since = null;
    }
    const total = this.played + (this.since === null ? 0 : now - this.since);
    if (this.left < this.retries && total >= this.restoreAfterMs) {
      this.left = this.retries;
      this.played = 0;
      this.since = playing ? now : null;
    }
  }

  /** The stream failed at `now`: `true` spends a retry (try again), `false` when none is left (say so). */
  take(now: number): boolean {
    this.observe(false, now);
    if (this.left === 0) return false;
    this.left -= 1;
    this.played = 0;
    return true;
  }
}
