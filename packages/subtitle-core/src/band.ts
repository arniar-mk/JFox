import type { Cue, Interval } from './types';

export interface NormalizeOptions {
  /** Intervals closer than this are joined. Default 0 (only touching or overlapping). */
  readonly mergeGapMs?: number;
  /** Clamp to `[0, durationMs]`. */
  readonly durationMs?: number;
}

/** Sorts, clamps and merges intervals. Empty and inverted intervals are dropped. */
export function normalizeIntervals(intervals: readonly Interval[], options: NormalizeOptions = {}): Interval[] {
  const gap = Math.max(0, options.mergeGapMs ?? 0);
  const limit = options.durationMs ?? Infinity;
  const clean: Array<[number, number]> = [];
  for (const [a, b] of intervals) {
    const start = Math.max(0, a);
    const end = Math.min(limit, b);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) clean.push([start, end]);
  }
  clean.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const interval of clean) {
    const last = out[out.length - 1];
    if (last && interval[0] - last[1] <= gap) last[1] = Math.max(last[1], interval[1]);
    else out.push(interval);
  }
  return out;
}

export interface DeriveBandOptions extends NormalizeOptions {
  /** Pauses shorter than this inside a conversation do not split the band. Default 1000. */
  readonly mergeGapMs?: number;
}

/** Derives a dialogue band from cues. Used for imported files that carry no band. */
export function deriveBand(cues: readonly Cue[], options: DeriveBandOptions = {}): Interval[] {
  return normalizeIntervals(
    cues.map((cue) => [cue.start, cue.end] as const),
    { mergeGapMs: options.mergeGapMs ?? 1000, durationMs: options.durationMs },
  );
}

/** Fraction of the runtime (0..1) covered by dialogue. */
export function dialogueShare(band: readonly Interval[], durationMs: number): number {
  if (!(durationMs > 0)) return 0;
  let covered = 0;
  for (const [a, b] of normalizeIntervals(band, { durationMs })) covered += b - a;
  return Math.min(1, covered / durationMs);
}

/** Index of the interval containing `timeMs`, or -1. Expects a normalised band. */
export function intervalAt(band: readonly Interval[], timeMs: number): number {
  let lo = 0;
  let hi = band.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const [a, b] = band[mid]!;
    if (timeMs < a) hi = mid - 1;
    else if (timeMs >= b) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/**
 * Coverage per bin: splits the runtime into `bins` equal slots and returns,
 * for each, the fraction (0..1) of the slot that is dialogue.
 */
export function binBand(band: readonly Interval[], durationMs: number, bins: number): number[] {
  const count = Math.max(0, Math.floor(bins));
  const out = new Array<number>(count).fill(0);
  if (count === 0 || !(durationMs > 0)) return out;
  const size = durationMs / count;
  for (const [a, b] of normalizeIntervals(band, { durationMs })) {
    const first = Math.min(count - 1, Math.floor(a / size));
    const last = Math.min(count - 1, Math.ceil(b / size) - 1);
    for (let i = first; i <= last; i++) {
      const overlap = Math.min(b, (i + 1) * size) - Math.max(a, i * size);
      if (overlap > 0) out[i] = Math.min(1, out[i]! + overlap / size);
    }
  }
  return out;
}

export interface BandRun {
  /** Left edge, whole pixels. */
  readonly x: number;
  /** Width, whole pixels. */
  readonly width: number;
}

export interface BandRunOptions {
  /** Narrowest mark that is still drawn. Default 1. */
  readonly minRunPx?: number;
  /**
   * Marks closer than this many pixels are drawn as one. Default 0 (only
   * touching marks join). A small strip uses it to show stretches of
   * conversation instead of a row of equal dots; a seek bar keeps 0.
   */
  readonly mergeGapPx?: number;
}

/**
 * Lays the band out on a strip `widthPx` wide. Every interval becomes a run
 * rounded to whole pixels (so the drawn share stays close to the real one)
 * and at least `minRunPx` wide; runs that touch after rounding, or sit within
 * `mergeGapPx` of each other, are joined. The result is sorted and never
 * leaves the strip.
 */
export function bandRuns(
  band: readonly Interval[],
  durationMs: number,
  widthPx: number,
  options: BandRunOptions = {},
): BandRun[] {
  const width = Math.floor(widthPx);
  if (width <= 0 || !(durationMs > 0)) return [];
  const min = Math.min(width, Math.max(1, Math.floor(options.minRunPx ?? 1)));
  const gap = Math.max(0, Math.floor(options.mergeGapPx ?? 0));
  const scale = width / durationMs;
  const runs: Array<{ x: number; width: number }> = [];
  for (const [a, b] of normalizeIntervals(band, { durationMs })) {
    let x0 = Math.round(a * scale);
    let x1 = Math.max(x0 + min, Math.round(b * scale));
    if (x1 > width) {
      x0 = Math.max(0, x0 - (x1 - width));
      x1 = width;
    }
    const last = runs[runs.length - 1];
    if (last && x0 - (last.x + last.width) <= gap) last.width = Math.max(last.width, x1 - last.x);
    else runs.push({ x: x0, width: x1 - x0 });
  }
  return runs;
}
