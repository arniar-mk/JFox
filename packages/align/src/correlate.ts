import { toActivityMap } from './activity';
import { createFftPlan, fft, nextPowerOfTwo } from './fft';
import { ACTIVITY_HOP_MS, type ActivityInput } from './types';

/*
 * The global offset by cross-correlation. Both maps are brought to 40 ms
 * bins and correlated at every lag with one pair of FFTs; the strongest
 * peaks are then placed to the frame by counting the overlap exactly.
 *
 * A peak is judged by its peak-to-sidelobe ratio: how many standard
 * deviations it stands above the correlation at all the other lags. On the
 * synthetic films of the tests two unrelated films give about 5 (the largest
 * of several hundred thousand chance values; up to 11 when only two minutes
 * of one of them are known), the same film 100 to 250, and five minutes of
 * the same film 15 to 50. Films of sparse dialogue reach 18 from five
 * minutes: two phrases that fit by chance can decide the whole correlation.
 * The decision therefore never rests on the peak alone (see `decide.ts`).
 */

/** Frames per correlation bin: the search runs at 40 ms and is refined to 10 ms. */
export const CORRELATION_DECIMATION = 4;
/**
 * The correlation keeps rhythm and drops the rest. Below about 1 Hz a map
 * mostly says which scenes talk, and that is alike at lags minutes apart: it
 * puts a broad hill under the peak. Above about 4 Hz it is the exact frame
 * of each edge, which two encodes of the same sound do not share.
 */
export const CORRELATION_HIGHPASS_HZ = 1;
export const CORRELATION_LOWPASS_HZ = 4;
/**
 * A lag at which less than this share of the shorter map is covered counts
 * for less, in proportion: chance peaks gather where little is compared.
 */
export const OVERLAP_FULL_WEIGHT = 0.25;
/** Lags at which the two maps share less than this are not considered, ms. */
export const MIN_OVERLAP_MS = 60_000;
/** Lags this close to a peak belong to it: they are neither sidelobe nor a second peak, ms. */
export const PEAK_EXCLUSION_MS = 5000;
/** How many peaks are kept as candidates for the piecewise alignment. */
export const MAX_CANDIDATES = 6;
/** A peak-to-sidelobe ratio at or below this is what chance produces: confidence 0. */
export const PSR_FLOOR = 8;
/** A peak-to-sidelobe ratio at or above this is beyond doubt: confidence 1. */
export const PSR_FULL = 28;

export interface OffsetCandidate {
  /** Local time = reference time + `offsetMs`. Positive: the subtitles must appear later on this file. */
  readonly offsetMs: number;
  /** Peak-to-sidelobe ratio of the correlation at this offset. */
  readonly psr: number;
  /** Pearson correlation of the two maps over what they share at this offset, -1..1. */
  readonly correlation: number;
  /** How much of the two maps lies over each other at this offset, ms. */
  readonly overlapMs: number;
}

export interface GlobalOffset extends OffsetCandidate {
  /** 0..1, from the peak-to-sidelobe ratio: `confidenceFromPsr`. */
  readonly confidence: number;
  /** The strongest peak elsewhere (further than `PEAK_EXCLUSION_MS` away), or `null` when there is none. */
  readonly runnerUp: OffsetCandidate | null;
  /** Every peak that was kept, strongest first; the first is this result itself. */
  readonly candidates: readonly OffsetCandidate[];
}

export interface OffsetSearchOptions {
  /** Offsets below this are not considered, ms. Default: no limit. */
  readonly minOffsetMs?: number;
  /** Offsets above this are not considered, ms. Default: no limit. */
  readonly maxOffsetMs?: number;
  /** See `MIN_OVERLAP_MS`. Maps shorter than twice this use half their length. */
  readonly minOverlapMs?: number;
  /** Length of the reference, ms, when it is given as intervals. Default: the end of its last interval. */
  readonly referenceDurationMs?: number;
  /** Length of the local audio that was analysed, ms, when its map is given as intervals. */
  readonly localDurationMs?: number;
}

/** 0 at `PSR_FLOOR` and below, 1 at `PSR_FULL` and above, linear in between. */
export function confidenceFromPsr(psr: number): number {
  if (!(psr > PSR_FLOOR)) return 0;
  return Math.min(1, (psr - PSR_FLOOR) / (PSR_FULL - PSR_FLOOR));
}

/**
 * The offset at which the local map fits the reference best.
 *
 *   const found = globalOffset(pack.alignment.reference, localMap);
 *   if (found && found.confidence > 0.5) cueIndex.at(toSubtitleTime(clock.currentTime, found.offsetMs));
 *
 * `null` when there is nothing to correlate: a map without activity, without
 * silence, or too short. A result is always the best peak, however weak:
 * read `confidence`, or pass the result to `decideAlignment`.
 */
export function globalOffset(
  reference: ActivityInput,
  local: ActivityInput,
  options: OffsetSearchOptions = {},
): GlobalOffset | null {
  const ref = prepareTrack(toActivityMap(reference, options.referenceDurationMs).frames);
  const loc = prepareTrack(toActivityMap(local, options.localDurationMs).frames);
  return searchOffsets(ref, loc, options);
}

// ---------------------------------------------------------------------------
// Internals, shared with the piecewise alignment
// ---------------------------------------------------------------------------

/** A map with what the search needs beside it. */
export interface Track {
  readonly frames: Uint8Array;
  readonly length: number;
  /** `prefix[i]`: active frames before frame `i`. */
  readonly prefix: Uint32Array;
  readonly active: number;
  readonly density: number;
}

export function prepareTrack(frames: Uint8Array): Track {
  const length = frames.length;
  const prefix = new Uint32Array(length + 1);
  let active = 0;
  for (let i = 0; i < length; i++) {
    if (frames[i]) active++;
    prefix[i + 1] = active;
  }
  return { frames, length, prefix, active, density: length > 0 ? active / length : 0 };
}

/** Active frames of `track` in `[from, to)`; the range may reach outside the track. */
export function activeBetween(track: Track, from: number, to: number): number {
  const a = from < 0 ? 0 : from > track.length ? track.length : from;
  const b = to < 0 ? 0 : to > track.length ? track.length : to;
  return b > a ? track.prefix[b]! - track.prefix[a]! : 0;
}

/** Runs of active frames as flat pairs: start, end, start, end… */
export function activeRuns(frames: Uint8Array): Int32Array {
  let count = 0;
  for (let i = 0; i < frames.length; i++) if (frames[i] && (i === 0 || !frames[i - 1])) count++;
  const runs = new Int32Array(count * 2);
  let at = 0;
  let start = -1;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i]) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      runs[at++] = start;
      runs[at++] = i;
      start = -1;
    }
  }
  if (start >= 0) {
    runs[at++] = start;
    runs[at] = frames.length;
  }
  return runs;
}

/** What two tracks share at a lag (in frames; local frame = reference frame + lag). */
export interface LagStatistics {
  /** Frames both tracks cover. */
  readonly overlap: number;
  /** Frames active in both. */
  readonly both: number;
  /** Reference frames active inside the overlap. */
  readonly referenceActive: number;
  /** Local frames active inside the overlap. */
  readonly localActive: number;
  /** Pearson correlation over the overlap; 0 when either side is constant there. */
  readonly correlation: number;
}

/**
 * Compares the two tracks at a lag, over the whole reference or over the
 * reference frames `[rangeFrom, rangeTo)` only.
 */
export function lagStatistics(
  ref: Track,
  refRuns: Int32Array,
  loc: Track,
  lag: number,
  rangeFrom = 0,
  rangeTo = ref.length,
): LagStatistics {
  const from = Math.max(0, rangeFrom, -lag);
  const to = Math.min(ref.length, rangeTo, loc.length - lag);
  const overlap = Math.max(0, to - from);
  if (overlap === 0) return { overlap: 0, both: 0, referenceActive: 0, localActive: 0, correlation: 0 };
  let both = 0;
  // The first run that ends after `from`.
  let low = 0;
  let high = refRuns.length >>> 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (refRuns[middle * 2 + 1]! <= from) low = middle + 1;
    else high = middle;
  }
  for (let i = low * 2; i < refRuns.length; i += 2) {
    const start = refRuns[i]!;
    if (start >= to) break;
    both += activeBetween(loc, Math.max(start, from) + lag, Math.min(refRuns[i + 1]!, to) + lag);
  }
  const referenceActive = activeBetween(ref, from, to);
  const localActive = activeBetween(loc, from + lag, to + lag);
  return {
    overlap,
    both,
    referenceActive,
    localActive,
    correlation: pearson(overlap, both, referenceActive, localActive),
  };
}

/** Pearson correlation of two 0/1 sequences from their counts; 0 when either is constant. */
export function pearson(frames: number, both: number, firstActive: number, secondActive: number): number {
  if (frames <= 0) return 0;
  const covariance = both - (firstActive * secondActive) / frames;
  const spread =
    (firstActive - (firstActive * firstActive) / frames) * (secondActive - (secondActive * secondActive) / frames);
  return spread > 0 ? Math.max(-1, Math.min(1, covariance / Math.sqrt(spread))) : 0;
}

/** The search itself, on prepared tracks. Lags and lengths are frames inside; the result is in ms. */
export function searchOffsets(ref: Track, loc: Track, options: OffsetSearchOptions = {}): GlobalOffset | null {
  // A constant map carries nothing to correlate.
  if (ref.active === 0 || loc.active === 0 || ref.active === ref.length || loc.active === loc.length) return null;

  const q = CORRELATION_DECIMATION;
  const refBins = Math.ceil(ref.length / q);
  const locBins = Math.ceil(loc.length / q);
  const size = nextPowerOfTwo(refBins + locBins);
  const plan = createFftPlan(size);
  const re = new Float64Array(size);
  const im = new Float64Array(size);
  fillBins(ref, q, re);
  fillBins(loc, q, im);

  // One transform for both: with z = a + i·b, A[k] and B[k] follow from Z[k] and Z[-k].
  fft(plan, re, im);
  const half = size >>> 1;
  const hzPerBin = 1000 / (size * q * ACTIVITY_HOP_MS);
  const highpassSquared = CORRELATION_HIGHPASS_HZ * CORRELATION_HIGHPASS_HZ;
  for (let k = 0; k <= half; k++) {
    const m = (size - k) & (size - 1);
    const zr = re[k]!;
    const zi = im[k]!;
    const wr = re[m]!;
    const wi = im[m]!;
    const ar = (zr + wr) * 0.5;
    const ai = (zi - wi) * 0.5;
    const br = (zi + wi) * 0.5;
    const bi = (wr - zr) * 0.5;
    // conj(A)·B: its inverse transform is Σ a[t]·b[t + lag].
    // Weight of this frequency: see CORRELATION_HIGHPASS_HZ.
    const f = k * hzPerBin;
    const ratio = f / CORRELATION_LOWPASS_HZ;
    const weight = ((f * f) / (f * f + highpassSquared)) * gaussian(ratio * ratio);
    const xr = (ar * br + ai * bi) * weight;
    const xi = (ar * bi - ai * br) * weight;
    re[k] = xr;
    im[k] = xi;
    re[m] = xr;
    im[m] = -xi;
  }
  // Inverse transform without the scale: only ratios of its values are used.
  fft(plan, im, re);

  const shortest = Math.min(ref.length, loc.length);
  const wantedOverlap = Math.max(0, options.minOverlapMs ?? MIN_OVERLAP_MS) / ACTIVITY_HOP_MS;
  const minOverlapBins = Math.max(1, Math.floor(Math.min(wantedOverlap, shortest / 2) / q));
  const lowest = -(refBins - 1);
  const highest = locBins - 1;
  const binMs = q * ACTIVITY_HOP_MS;
  const first = Math.max(lowest, Math.ceil((options.minOffsetMs ?? -Infinity) / binMs));
  const last = Math.min(highest, Math.floor((options.maxOffsetMs ?? Infinity) / binMs));

  // The correlation at each lag over the square root of the shared length: equal noise at every lag.
  // A lag that shares only a sliver is noisier than that (few phrases decide it), so it is held back.
  const fullWeightBins = OVERLAP_FULL_WEIGHT * Math.min(refBins, locBins);
  const count = last - first + 1;
  if (count <= 0) return null;
  const score = new Float64Array(count);
  let valid = 0;
  for (let lag = first; lag <= last; lag++) {
    const overlap = Math.min(refBins, locBins - lag) - Math.max(0, -lag);
    if (overlap < minOverlapBins) {
      score[lag - first] = Number.NEGATIVE_INFINITY;
      continue;
    }
    score[lag - first] = re[(lag + size) & (size - 1)]! / Math.sqrt(Math.max(overlap, fullWeightBins));
    valid++;
  }
  if (valid === 0) return null;

  const exclusion = Math.max(1, Math.round(PEAK_EXCLUSION_MS / binMs));
  const peaks: number[] = [];
  const taken = new Uint8Array(count);
  for (let n = 0; n < MAX_CANDIDATES; n++) {
    let best = -1;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (let i = 0; i < count; i++) {
      if (!taken[i] && score[i]! > bestScore) {
        bestScore = score[i]!;
        best = i;
      }
    }
    if (best < 0) break;
    peaks.push(best);
    taken.fill(1, Math.max(0, best - exclusion), Math.min(count, best + exclusion + 1));
  }
  if (peaks.length === 0) return null;

  // Sidelobe: every lag that is not part of the main peak.
  const main = peaks[0]!;
  let sum = 0;
  let squares = 0;
  let sidelobes = 0;
  for (let i = 0; i < count; i++) {
    const value = score[i]!;
    if (value === Number.NEGATIVE_INFINITY || (i >= main - exclusion && i <= main + exclusion)) continue;
    sum += value;
    squares += value * value;
    sidelobes++;
  }
  const mean = sidelobes > 0 ? sum / sidelobes : 0;
  const variance = sidelobes > 1 ? Math.max(0, squares / sidelobes - mean * mean) : 0;
  const deviation = Math.sqrt(variance);

  const refRuns = activeRuns(ref.frames);
  const candidates: OffsetCandidate[] = [];
  for (const peak of peaks) {
    // With no sidelobe to compare against (a tiny search range) nothing can be claimed.
    const psr = deviation > 0 ? (score[peak]! - mean) / deviation : 0;
    const centre = (peak + first) * q;
    let bestLag = centre;
    let bestStatistics = lagStatistics(ref, refRuns, loc, centre);
    for (let delta = -(q + 1); delta <= q + 1; delta++) {
      if (delta === 0) continue;
      const statistics = lagStatistics(ref, refRuns, loc, centre + delta);
      if (
        statistics.correlation > bestStatistics.correlation ||
        (statistics.correlation === bestStatistics.correlation && Math.abs(delta) < Math.abs(bestLag - centre))
      ) {
        bestStatistics = statistics;
        bestLag = centre + delta;
      }
    }
    candidates.push({
      offsetMs: bestLag * ACTIVITY_HOP_MS,
      psr,
      correlation: bestStatistics.correlation,
      overlapMs: bestStatistics.overlap * ACTIVITY_HOP_MS,
    });
  }

  const best = candidates[0]!;
  return {
    ...best,
    confidence: confidenceFromPsr(best.psr),
    runnerUp: candidates[1] ?? null,
    candidates,
  };
}

/**
 * `e^(-x)` for `x >= 0` from exact operations only (see `dmath`): halve the
 * argument until the series converges in a few terms, then square back.
 */
function gaussian(x: number): number {
  if (x > 40) return 0;
  let halvings = 0;
  let y = x;
  while (y > 0.5) {
    y *= 0.5;
    halvings++;
  }
  let value = 1 - y * (1 - (y / 2) * (1 - (y / 3) * (1 - (y / 4) * (1 - (y / 5) * (1 - (y / 6) * (1 - y / 7))))));
  for (let i = 0; i < halvings; i++) value *= value;
  return value;
}

/** Active frames per bin, minus what the track's density predicts: a zero-mean signal. */
function fillBins(track: Track, q: number, out: Float64Array): void {
  const { prefix, length, density } = track;
  const bins = Math.ceil(length / q);
  for (let i = 0; i < bins; i++) {
    const from = i * q;
    const to = Math.min(length, from + q);
    out[i] = prefix[to]! - prefix[from]! - density * (to - from);
  }
}
