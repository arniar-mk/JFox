import type { ApiError } from '../../data/api';
import type { Stream } from '../../data/types';
import type { MediaClockSnapshot, MediaErrorCode } from '../../state/mediaClock';
import { standIns, troubleOf, type Trouble } from './logic';

/*
 * Automatic recovery of a stream that fails while it plays. A stream's
 * address at its site is often signed for a short while (a minute, a few):
 * once it has expired, the media stops loading although nothing is wrong.
 * Asking the play address again makes the backend resolve the stream anew
 * (spec M8 §4.3), so the player retries by itself, with the same address and
 * the position kept. A stream that fails at once must still stop: it gets
 * one retry, given back once it has played a while since the last one, so
 * every expiry window gets a recovery of its own.
 *
 * When that fails too, `whatNext` finds out what is the matter by asking the
 * play addresses, and one rule decides: a stream takes over only if its own
 * play address answers. A source that is gone answers for none of its
 * qualities, so nothing is gained by going through them: the player stays
 * with the stream it has and looks after it until it is back. Beside a
 * stream that is broken itself the others of its source answer, and so does
 * another source.
 */

/** Retries a stream gets at a time. */
export const RETRIES = 1;
/** Playback (real time spent playing) since the last recovery that gives the retries back. */
export const RESTORE_AFTER_MS = 30_000;
/** How long the player waits before each look after a stream that is gone, ms: about six minutes in all, then it is up to the viewer. */
export const LOOK_AFTER_MS: readonly number[] = [
  3000, 5000, 10_000, 20_000, 30_000, 60_000, 60_000, 60_000, 60_000, 60_000,
];
/** A source that takes this long to refuse a stream is not asked for its others, ms. */
export const PATIENCE_MS = 5000;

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

  /** Retries taken and not given back. */
  get spent(): number {
    return this.retries - this.left;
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

/** What has been tried for a film since it last played for a while, whichever stream it played from. */
export class Recovery {
  private readonly retries = new Map<string, RecoveryBudget>();
  private looks = new RecoveryBudget(LOOK_AFTER_MS.length);
  private readonly shown = new Set<string>();

  /** What the clock of a stream says at `now` (epoch ms). */
  observe(streamId: string, { playing, duration }: Pick<MediaClockSnapshot, 'playing' | 'duration'>, now: number) {
    if (duration > 0) this.shown.add(streamId);
    for (const budget of [this.looks, ...this.retries.values()]) budget.observe(playing, now);
  }

  /** A stream failed: `true` when it is opened once more. */
  retry(streamId: string, now: number): boolean {
    const budget = this.retries.get(streamId) ?? new RecoveryBudget();
    this.retries.set(streamId, budget);
    return budget.take(now);
  }

  /** The stream has had its retry and failed again. */
  hasFailed(streamId: string): boolean {
    return this.retries.get(streamId)?.spent === RETRIES;
  }

  /** The stream has shown something: its format is one that plays here. */
  hasShown(streamId: string): boolean {
    return this.shown.has(streamId);
  }

  /** How long to wait for the next look after a stream that is gone, ms; `null` when there have been enough. */
  nextLook(now: number): number | null {
    const wait = LOOK_AFTER_MS[this.looks.spent] ?? null;
    return this.looks.take(now) ? wait : null;
  }

  /** It was not the stream that failed but its source: it has its retry back. */
  giveBack(streamId: string): void {
    this.retries.delete(streamId);
  }

  /** The viewer asks for it, or the line is back: everything may be tried again. */
  startOver(): void {
    this.retries.clear();
    this.looks = new RecoveryBudget(LOOK_AFTER_MS.length);
  }
}

export interface Failure {
  readonly code: MediaErrorCode;
  readonly stream: Stream;
  /** The viewer's stream, for which `stream` may be standing in. */
  readonly own: Stream;
  readonly streams: readonly Stream[];
  readonly recovery: Recovery;
}

/** Asks a stream's play address: `null` when it answers. */
type Ask = (stream: Stream) => Promise<ApiError | null>;

/** Asks one stream after the other: a source is never asked for all it has at once. */
async function firstToAnswer(streams: readonly Stream[], ask: Ask): Promise<Stream | null> {
  const began = Date.now();
  for (const stream of streams) {
    if ((await ask(stream)) === null) return stream;
    if (Date.now() - began >= PATIENCE_MS) break;
  }
  return null;
}

/** Over after `ms`, or at once when nobody waits any longer. */
const wait = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
  });

/**
 * What to open once a stream has failed and had its retry: another stream,
 * the same one when it is there again, or `null` when that is up to the
 * viewer. `say` hears what the matter is as soon as nothing can take over.
 */
export async function whatNext(
  { code, stream, own, streams, recovery }: Failure,
  ask: Ask,
  say: (trouble: Trouble) => void,
  signal: AbortSignal,
): Promise<Stream | null> {
  const itself = ask(stream);
  const others = standIns(streams, stream, own, (id) => recovery.hasFailed(id)).map((list) => firstToAnswer(list, ask));
  for (const other of others) {
    const found = await other;
    if (found) return found;
  }
  const answer = await itself;
  if (signal.aborted) return null;
  if (answer) recovery.giveBack(stream.id);
  const trouble = troubleOf(code, answer, recovery.hasShown(stream.id));
  say(trouble);
  // The format and the site's check do not mend by themselves.
  if (trouble !== 'network') return null;
  for (let ms = recovery.nextLook(Date.now()); ms !== null; ms = recovery.nextLook(Date.now())) {
    await wait(ms, signal);
    for (const gone of new Set([own, stream])) {
      if (signal.aborted) return null;
      if ((await ask(gone)) === null) return gone;
    }
  }
  return null;
}
