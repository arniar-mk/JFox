import type { AlignmentSegment } from './piecewise';
import type { Interval } from './types';

/*
 * Carrying a result over to what the player shows: cues, single times, and
 * the dialogue band.
 */

/** Index of the segment that holds `referenceMs`; times outside fall to the first or the last. -1 without segments. */
function segmentAt(segments: readonly AlignmentSegment[], referenceMs: number): number {
  let low = 0;
  let high = segments.length - 1;
  if (high < 0) return -1;
  while (low < high) {
    const middle = (low + high + 1) >>> 1;
    if (segments[middle]!.refStartMs <= referenceMs) low = middle;
    else high = middle - 1;
  }
  return low;
}

/**
 * Where a moment of the reference is in the local file, ms. `null`: that
 * moment was cut out (or there are no segments). The result may be negative
 * or past the end of the file when the file starts later or ends earlier.
 */
export function toLocalTime(segments: readonly AlignmentSegment[], referenceMs: number): number | null {
  const index = segmentAt(segments, referenceMs);
  if (index < 0) return null;
  const { offsetMs } = segments[index]!;
  return offsetMs === null ? null : referenceMs + offsetMs;
}

/**
 * Which moment of the reference plays at a local time, ms. `null`: the
 * local file shows something there that the reference does not have (an
 * inserted stretch), or there are no segments.
 */
export function toReferenceTime(segments: readonly AlignmentSegment[], localMs: number): number | null {
  const last = segments.length - 1;
  for (let i = 0; i <= last; i++) {
    const segment = segments[i]!;
    if (segment.offsetMs === null) continue;
    // The first and the last stretch run on beyond the reference: lead-in and tail keep their offset.
    const from = i === 0 ? Number.NEGATIVE_INFINITY : segment.refStartMs + segment.offsetMs;
    const to = i === last ? Number.POSITIVE_INFINITY : segment.refEndMs + segment.offsetMs;
    if (localMs >= from && localMs < to) return localMs - segment.offsetMs;
  }
  return null;
}

export interface ApplyOptions {
  /** Length of the local file, ms. Cues are cut off there, and those wholly beyond are dropped. */
  readonly durationMs?: number | null;
  /** A cue that keeps less than this after cutting is dropped, ms. Default 100. */
  readonly minCueMs?: number;
}

export interface AppliedCues<T> {
  /** The cues on the local timeline, sorted by start. Copies: the input is not changed. */
  readonly cues: T[];
  /** Cues left out: cut from the local file, or outside it. */
  readonly dropped: number;
}

/**
 * Moves cues from the reference timeline to the local one. Each cue goes
 * with the segment that holds most of it and is moved as a whole; where it
 * reaches over the end of its segment it is cut there, so that it cannot
 * run into inserted material or into the next cue's place. Cues of a
 * removed stretch are dropped, as are cues that end before the file starts.
 * Works on any object with `start` and `end` in ms: the other fields are kept.
 * Without segments (nothing was aligned) the cues come back as they are.
 */
export function applyAlignment<T extends { readonly start: number; readonly end: number }>(
  cues: readonly T[],
  segments: readonly AlignmentSegment[],
  options: ApplyOptions = {},
): AppliedCues<T> {
  const limit =
    options.durationMs != null && Number.isFinite(options.durationMs) ? Math.max(0, options.durationMs) : Infinity;
  const least = Math.max(1, options.minCueMs ?? 100);
  const out: T[] = [];
  let dropped = 0;
  if (segments.length === 0) return { cues: cues.map((cue) => ({ ...cue })), dropped: 0 };
  const last = segments.length - 1;

  for (const cue of cues) {
    if (!Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.end <= cue.start) {
      dropped++;
      continue;
    }
    // The segment that holds most of the cue; the earlier one on a tie.
    let index = segmentAt(segments, cue.start);
    let most = -1;
    for (let i = index; i <= last && segments[i]!.refStartMs < cue.end; i++) {
      const segment = segments[i]!;
      const from = i === 0 ? cue.start : Math.max(cue.start, segment.refStartMs);
      const to = i === last ? cue.end : Math.min(cue.end, segment.refEndMs);
      if (to - from > most) {
        most = to - from;
        index = i;
      }
    }
    const segment = segments[index]!;
    if (segment.offsetMs === null) {
      dropped++;
      continue;
    }
    const from = index === 0 ? cue.start : Math.max(cue.start, segment.refStartMs);
    const to = index === last ? cue.end : Math.min(cue.end, segment.refEndMs);
    const start = Math.max(0, from + segment.offsetMs);
    const end = Math.min(limit, to + segment.offsetMs);
    if (end - start < Math.min(least, cue.end - cue.start)) {
      dropped++;
      continue;
    }
    out.push({ ...cue, start, end });
  }
  // Segments keep the order of the film, so this only settles ties and unsorted input.
  out.sort((a, b) => a.start - b.start || a.end - b.end);
  return { cues: out, dropped };
}

/**
 * Moves the dialogue band (sorted intervals, ms) to the local timeline, for
 * a seek bar that matches the file being played. Unlike a cue an interval
 * may be divided: the part in a removed stretch disappears and the rest
 * moves with its own segment.
 */
export function alignBand(
  band: readonly Interval[],
  segments: readonly AlignmentSegment[],
  options: Pick<ApplyOptions, 'durationMs'> = {},
): Interval[] {
  const limit =
    options.durationMs != null && Number.isFinite(options.durationMs) ? Math.max(0, options.durationMs) : Infinity;
  if (segments.length === 0) return band.map(([start, end]) => [start, end] as const);
  const last = segments.length - 1;
  const moved: Array<[number, number]> = [];
  for (const [start, end] of band) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    for (let i = segmentAt(segments, start); i <= last && (i === last || segments[i]!.refStartMs < end); i++) {
      const segment = segments[i]!;
      if (segment.offsetMs !== null) {
        const from = Math.max(0, (i === 0 ? start : Math.max(start, segment.refStartMs)) + segment.offsetMs);
        const to = Math.min(limit, (i === last ? end : Math.min(end, segment.refEndMs)) + segment.offsetMs);
        if (to > from) moved.push([from, to]);
      }
      if (i === last) break;
    }
  }
  moved.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out: Array<[number, number]> = [];
  for (const interval of moved) {
    const previous = out[out.length - 1];
    if (previous && interval[0] <= previous[1]) previous[1] = Math.max(previous[1], interval[1]);
    else out.push(interval);
  }
  return out;
}
