import type { Cue } from './types';

/**
 * Converts a position on the media clock to a position on the subtitle
 * timeline. `offsetMs` is how much later the subtitles must appear on this
 * stream (positive when the stream has extra lead-in before the master's
 * start). The result may be negative: nothing is spoken there, and every
 * lookup below treats it as "before the first cue".
 */
export function toSubtitleTime(mediaTimeMs: number, offsetMs = 0): number {
  return mediaTimeMs - offsetMs;
}

/** Inverse of `toSubtitleTime`. */
export function toMediaTime(subtitleTimeMs: number, offsetMs = 0): number {
  return subtitleTimeMs + offsetMs;
}

export interface CueIndex {
  /** Cues sorted by start (then end). */
  readonly cues: readonly Cue[];
  readonly length: number;

  /**
   * Index of the cue being spoken at `timeMs` (`start <= t < end`), or -1.
   * In a gap, before the first cue, after the last one, for negative or
   * non-finite times: -1. When cues overlap, the one that started last wins.
   */
  indexAt(timeMs: number): number;
  at(timeMs: number): Cue | undefined;

  /**
   * Index of the first cue that starts strictly after `timeMs`, or -1.
   * A negative time returns the first cue.
   */
  nextIndex(timeMs: number): number;
  next(timeMs: number): Cue | undefined;

  /**
   * Index of the last cue that starts strictly before `timeMs - graceMs`, or -1.
   * With no grace, calling it inside a cue returns that cue (restart the
   * line); a player passes a small grace so that a second press steps back.
   */
  previousIndex(timeMs: number, graceMs?: number): number;
  previous(timeMs: number, graceMs?: number): Cue | undefined;

  /**
   * The active cue, or else the closest cue whose edge is within
   * `toleranceMs` of `timeMs`. For hover previews on the seek bar.
   */
  nearestIndex(timeMs: number, toleranceMs?: number): number;

  /**
   * Indices, ascending, of every cue that overlaps the window `[fromMs, toMs)`
   * (`start < toMs` and `end > fromMs`). Not always a contiguous run: a long
   * cue (a song, a sign) can span the window while the short cues that
   * started after it have already ended. Empty for an empty or inverted window.
   */
  range(fromMs: number, toMs: number): readonly number[];
}

function isSorted(cues: readonly Cue[]): boolean {
  for (let i = 1; i < cues.length; i++) {
    const a = cues[i - 1]!;
    const b = cues[i]!;
    if (a.start > b.start || (a.start === b.start && a.end > b.end)) return false;
  }
  return true;
}

/** First index whose start is strictly greater than `t`. */
function upperBound(starts: Float64Array, t: number): number {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** First index whose start is greater than or equal to `t`. */
function lowerBound(starts: Float64Array, t: number): number {
  let lo = 0;
  let hi = starts.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Builds a lookup over cues. Input does not have to be sorted; the index keeps
 * its own sorted copy. Lookups are O(log n) (plus the depth of any overlap).
 */
export function createCueIndex(input: readonly Cue[]): CueIndex {
  const cues: readonly Cue[] = isSorted(input) ? input : [...input].sort((a, b) => a.start - b.start || a.end - b.end);
  const n = cues.length;
  const starts = new Float64Array(n);
  /** Largest end among cues[0..i], and which cue has it. */
  const maxEnd = new Float64Array(n);
  const maxEndAt = new Int32Array(n);
  let runningEnd = -Infinity;
  let runningAt = -1;
  for (let i = 0; i < n; i++) {
    const cue = cues[i]!;
    starts[i] = cue.start;
    if (cue.end > runningEnd) {
      runningEnd = cue.end;
      runningAt = i;
    }
    maxEnd[i] = runningEnd;
    maxEndAt[i] = runningAt;
  }

  const indexAt = (t: number): number => {
    if (n === 0 || !Number.isFinite(t)) return -1;
    const last = upperBound(starts, t) - 1;
    if (last < 0 || maxEnd[last]! <= t) return -1;
    for (let i = last; i >= 0; i--) {
      if (cues[i]!.end > t) return i;
    }
    return -1;
  };

  const nextIndex = (t: number): number => {
    if (n === 0 || Number.isNaN(t)) return -1;
    const i = upperBound(starts, t);
    return i < n ? i : -1;
  };

  const previousIndex = (t: number, graceMs = 0): number => {
    if (n === 0 || Number.isNaN(t)) return -1;
    return lowerBound(starts, t - Math.max(0, graceMs)) - 1;
  };

  const nearestIndex = (t: number, toleranceMs = Infinity): number => {
    if (n === 0 || !Number.isFinite(t)) return -1;
    const active = indexAt(t);
    if (active !== -1) return active;
    const after = upperBound(starts, t);
    const before = after - 1;
    const gapBefore = before >= 0 ? t - maxEnd[before]! : Infinity;
    const gapAfter = after < n ? starts[after]! - t : Infinity;
    if (Math.min(gapBefore, gapAfter) > toleranceMs) return -1;
    return gapBefore <= gapAfter ? maxEndAt[before]! : after;
  };

  const range = (fromMs: number, toMs: number): readonly number[] => {
    if (n === 0 || !(toMs > fromMs)) return [];
    const to = lowerBound(starts, toMs);
    // maxEnd never decreases, so the first cue that can reach the window is found by bisection.
    let lo = 0;
    let hi = to;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (maxEnd[mid]! <= fromMs) lo = mid + 1;
      else hi = mid;
    }
    const out: number[] = [];
    for (let i = lo; i < to; i++) {
      if (cues[i]!.end > fromMs) out.push(i);
    }
    return out;
  };

  const pick = (i: number): Cue | undefined => (i >= 0 ? cues[i] : undefined);

  return {
    cues,
    length: n,
    indexAt,
    at: (t) => pick(indexAt(t)),
    nextIndex,
    next: (t) => pick(nextIndex(t)),
    previousIndex,
    previous: (t, graceMs) => pick(previousIndex(t, graceMs)),
    nearestIndex,
    range,
  };
}
