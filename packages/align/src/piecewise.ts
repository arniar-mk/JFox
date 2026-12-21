import { toActivityMap } from './activity';
import {
  activeBetween,
  activeRuns,
  lagStatistics,
  pearson,
  prepareTrack,
  searchOffsets,
  type GlobalOffset,
  type OffsetSearchOptions,
  type Track,
} from './correlate';
import { ACTIVITY_MIN_RUN_MS } from './detector';
import { ACTIVITY_HOP_MS, type ActivityInput } from './types';

/*
 * Piecewise alignment: a cut that has material inserted or removed fits the
 * reference in stretches, each with an offset of its own.
 *
 * The reference is divided into cells, one phrase of speech each with half
 * of the silence on either side. A cell placed at an offset earns the
 * covariance between what the reference says there and what the local map
 * holds: speech found counts for it, speech missing and sound in the pauses
 * against it. Dynamic programming then picks, for every cell, one of a
 * handful of candidate offsets or nothing, so that the total is largest;
 * changing the offset costs a penalty, and the order of the film is kept
 * (after a jump back by Δ, at least Δ of the reference must have been
 * skipped: that stretch is what was removed).
 *
 * Candidate offsets are the peaks of the global correlation. A stretch too
 * short to show there is looked for afterwards, where it must be: reference
 * that found no place, against local audio that nothing was placed on.
 *
 * Last, the result is weighed from the side of the local audio, for the
 * decision: how well it fits outside the 90 s where it fits best (a chance
 * fit of a few phrases, or an opening that two films share, has nothing
 * there), and minute by minute, whether the file is silent where the
 * reference speaks, or speaks where the reference is silent.
 */

/** Pauses shorter than this do not end a phrase, ms. */
export const PHRASE_MERGE_GAP_MS = 300;
/** A longer phrase is divided, so that a split can fall inside it, ms. */
export const PHRASE_MAX_MS = 6000;
/** Changing the offset must gain more than this much perfectly matched speech, ms. */
export const SPLIT_PENALTY_MS = 8000;
/** A cell is placed only where it earns at least this share of what a perfect match would. */
export const CELL_MIN_MATCH = 0.5;
/** A peak of the global correlation is a candidate from this peak-to-sidelobe ratio on. */
export const CANDIDATE_MIN_PSR = 7;
/** Unplaced reference and unused local audio are searched from this length on, ms. */
export const RESIDUAL_MIN_MS = 20_000;
/** Placements that hold less speech than this and stand alone inside such a stretch do not divide it, ms. */
export const RESIDUAL_FIRM_SPEECH_MS = 5000;
/** What a peak found there needs: its ratio, and its correlation. */
export const RESIDUAL_MIN_PSR = 9;
export const RESIDUAL_MIN_CORRELATION = 0.3;
/** How often the search for what is left is repeated: a stretch found may uncover another. */
export const RESIDUAL_ROUNDS = 3;
/** Offsets tried at most. */
export const MAX_OFFSETS = 16;
/**
 * The stretch of local audio set aside when the fit is confirmed: the 90 s
 * in which the most speech lines up. As long as an opening that two films
 * may share (a distributor's ident), ms.
 */
export const CONFIRM_WINDOW_MS = 90_000;
/** The fit is judged in minutes of local audio, counted from its start, ms. */
export const JUDGE_WINDOW_MS = 60_000;
/**
 * A minute is judged when the reference, where the segments place it, or the
 * file speaks for at least this long in it, ms. The file's speech counts in
 * runs of at least `ACTIVITY_MIN_RUN_MS`, as the detector makes them.
 */
export const JUDGE_MIN_SPEECH_MS = 3000;
/**
 * A judged minute contradicts the fit when less than this share of the
 * reference's speech in it is active in the local map…
 */
export const JUDGE_MIN_MATCHED = 0.4;
/**
 * …or when less than this share of the file's speech in it lies where the
 * reference speaks. Lower: phrases a detector invents fall into silence.
 */
export const JUDGE_MIN_LOCAL_MATCHED = 0.25;

export interface AlignmentSegment {
  /** The stretch of the reference timeline, ms: `[refStartMs, refEndMs)`. */
  readonly refStartMs: number;
  readonly refEndMs: number;
  /**
   * Local time = reference time + `offsetMs`. `null`: this stretch is not in
   * the local file (it was cut out).
   */
  readonly offsetMs: number | null;
  /**
   * Share of the reference's activity in this stretch that is also active in
   * the local map at its place, 0..1. `null` when nothing could be compared:
   * a removed stretch, or one that maps outside the analysed audio.
   */
  readonly matched: number | null;
}

/** How two maps agree over some of the local audio that the segments put the reference on. */
export interface Fit {
  /** Local audio compared, ms. */
  readonly comparedMs: number;
  /** Activity of the reference in it, ms. */
  readonly referenceSpeechMs: number;
  /** Activity of the local map in it, ms. */
  readonly localSpeechMs: number;
  /** Activity in both, ms: the speech that lines up. */
  readonly matchedSpeechMs: number;
  /** Pearson correlation of the two maps over it, -1..1; 0 when either is constant there. */
  readonly correlation: number;
}

export interface PiecewiseAlignment {
  /**
   * In order, without gaps, covering the reference from 0 to its end. Empty
   * when nothing could be correlated. A cut the local file does not have is
   * a segment with `offsetMs: null`; material only the local file has lies
   * between the images of two segments.
   */
  readonly segments: readonly AlignmentSegment[];
  /** Pearson correlation of the two maps over everything the segments put on analysed audio, -1..1. */
  readonly correlation: number;
  /** Share of the reference's activity, where it could be compared, found active in the local map, 0..1. */
  readonly matched: number;
  /** How much of the reference the segments put on analysed audio, ms. */
  readonly comparedMs: number;
  /** How much of that is activity in the reference, ms: the evidence the result rests on. */
  readonly comparedSpeechMs: number;
  /**
   * The fit outside the `CONFIRM_WINDOW_MS` of local audio in which the most
   * speech lines up: the evidence that no single stretch accounts for. A
   * chance fit of a few phrases, or a different film behind a shared
   * opening, has next to nothing here. Empty when less than that was compared.
   */
  readonly confirming: Fit;
  /**
   * Minutes of local audio (`JUDGE_WINDOW_MS`, counted from its start) in
   * which the reference, where the segments place it, or the file speaks
   * enough to judge the fit (`JUDGE_MIN_SPEECH_MS`).
   */
  readonly judgedMinutes: number;
  /**
   * Of those, the minutes that contradict the fit: the reference speaks and
   * the file mostly does not (`JUDGE_MIN_MATCHED`), or the file speaks where
   * the reference is silent (`JUDGE_MIN_LOCAL_MATCHED`). Next to none for the
   * same film; most of them for a different film that fits in one place
   * only, such as an opening the two share. Each minute counts once, however
   * much is said in it, so a talkative opening cannot outweigh the rest.
   */
  readonly contradictedMinutes: number;
  /** The single-offset result the alignment started from. */
  readonly global: GlobalOffset | null;
}

export interface PiecewiseOptions extends OffsetSearchOptions {
  /** The result of `globalOffset` for the same two maps and options, to save computing it again. */
  readonly global?: GlobalOffset | null;
  /** See `SPLIT_PENALTY_MS`. */
  readonly splitPenaltyMs?: number;
}

const NO_FIT: Fit = { comparedMs: 0, referenceSpeechMs: 0, localSpeechMs: 0, matchedSpeechMs: 0, correlation: 0 };

const NOTHING: PiecewiseAlignment = {
  segments: [],
  correlation: 0,
  matched: 0,
  comparedMs: 0,
  comparedSpeechMs: 0,
  confirming: NO_FIT,
  judgedMinutes: 0,
  contradictedMinutes: 0,
  global: null,
};

/**
 * Fits the local map to the reference in stretches.
 *
 *   const { segments } = alignPiecewise(referenceIntervals, localMap);
 *   // [{ refStartMs: 0, refEndMs: 1_504_300, offsetMs: 12_000, matched: 0.97 },
 *   //  { refStartMs: 1_504_300, refEndMs: 1_574_300, offsetMs: null, matched: null },   cut out
 *   //  { refStartMs: 1_574_300, refEndMs: 6_840_000, offsetMs: -58_000, matched: 0.96 }]
 *
 * A file that differs by one offset only gives one segment.
 */
export function alignPiecewise(
  reference: ActivityInput,
  local: ActivityInput,
  options: PiecewiseOptions = {},
): PiecewiseAlignment {
  const ref = prepareTrack(toActivityMap(reference, options.referenceDurationMs).frames);
  const loc = prepareTrack(toActivityMap(local, options.localDurationMs).frames);
  const global = options.global !== undefined ? options.global : searchOffsets(ref, loc, options);
  if (!global || ref.length === 0 || loc.length === 0) return NOTHING;

  const refRuns = activeRuns(ref.frames);
  const cells = buildCells(ref, refRuns);
  const lags: number[] = [];
  const addLag = (offsetMs: number): boolean => {
    const lag = Math.round(offsetMs / ACTIVITY_HOP_MS) || 0;
    if (lags.length >= MAX_OFFSETS || lags.some((known) => Math.abs(known - lag) <= 2)) return false;
    lags.push(lag);
    return true;
  };
  addLag(global.offsetMs);
  for (const candidate of global.candidates) if (candidate.psr >= CANDIDATE_MIN_PSR) addLag(candidate.offsetMs);

  // Without a peak that stands out there is nothing to build on: the answer is the one weak offset.
  let chain: Placement[] = [];
  if (global.psr >= CANDIDATE_MIN_PSR) {
    const penaltyFrames = Math.max(0, options.splitPenaltyMs ?? SPLIT_PENALTY_MS) / ACTIVITY_HOP_MS;
    chain = placeCells(cells, loc, lags, penaltyFrames);
    for (let round = 0; round < RESIDUAL_ROUNDS; round++) {
      if (!searchResidue(ref, loc, cells, chain, lags, addLag)) break;
      chain = placeCells(cells, loc, lags, penaltyFrames);
    }
  }

  return describe(ref, refRuns, loc, cells, chain, lags, global);
}

// ---------------------------------------------------------------------------
// Cells
// ---------------------------------------------------------------------------

interface Cells {
  readonly count: number;
  /** The phrase: `[start, end)` in reference frames. */
  readonly start: Int32Array;
  readonly end: Int32Array;
  /** The cell around it. Cells follow each other without gaps from 0 to the end of the reference. */
  readonly from: Int32Array;
  readonly to: Int32Array;
  /** Share of the reference that lies inside phrases. */
  readonly density: number;
}

function buildCells(ref: Track, runs: Int32Array): Cells {
  const mergeGap = PHRASE_MERGE_GAP_MS / ACTIVITY_HOP_MS;
  const longest = PHRASE_MAX_MS / ACTIVITY_HOP_MS;
  const starts: number[] = [];
  const ends: number[] = [];
  for (let i = 0; i < runs.length; i += 2) {
    const start = runs[i]!;
    let end = runs[i + 1]!;
    while (i + 2 < runs.length && runs[i + 2]! - end < mergeGap) {
      i += 2;
      end = runs[i + 1]!;
    }
    const pieces = Math.ceil((end - start) / longest);
    for (let p = 0; p < pieces; p++) {
      starts.push(start + Math.floor(((end - start) * p) / pieces));
      ends.push(start + Math.floor(((end - start) * (p + 1)) / pieces));
    }
  }
  const count = starts.length;
  const from = new Int32Array(count);
  const to = new Int32Array(count);
  let inside = 0;
  for (let i = 0; i < count; i++) {
    from[i] = i === 0 ? 0 : to[i - 1]!;
    to[i] = i === count - 1 ? ref.length : (ends[i]! + starts[i + 1]!) >> 1;
    inside += ends[i]! - starts[i]!;
  }
  return {
    count,
    start: Int32Array.from(starts),
    end: Int32Array.from(ends),
    from,
    to,
    density: ref.length > 0 ? inside / ref.length : 0,
  };
}

/** One placed cell: which cell, at which of the offsets. In order of the reference. */
interface Placement {
  readonly cell: number;
  readonly lag: number;
}

// ---------------------------------------------------------------------------
// Dynamic programming
// ---------------------------------------------------------------------------

function placeCells(cells: Cells, loc: Track, lags: readonly number[], penaltyFrames: number): Placement[] {
  const n = cells.count;
  const k = lags.length;
  if (n === 0 || k === 0) return [];
  const refDensity = cells.density;
  const locDensity = loc.density;
  const speechGain = 1 - refDensity;
  const pauseGain = refDensity;
  const penalty = penaltyFrames * (1 - refDensity) * (1 - locDensity);

  /** Best total of a chain that ends with cell `i` placed at offset `j`; -Infinity when it cannot be placed there. */
  const total = new Float64Array(n * k).fill(Number.NEGATIVE_INFINITY);
  /** The placement before it in that chain: `cell * k + offset`, or -1. */
  const previous = new Int32Array(n * k).fill(-1);
  /** Per offset: the best `total` among cells `0..i`, and where it is. */
  const bestTotal = new Float64Array(k * n).fill(Number.NEGATIVE_INFINITY);
  const bestCell = new Int32Array(k * n).fill(-1);
  /** For a jump back from offset `a` to offset `j`: the last cell that ends early enough, found by a moving pointer. */
  const pointer = new Int32Array(k * k).fill(-1);

  for (let i = 0; i < n; i++) {
    const start = cells.start[i]!;
    const end = cells.end[i]!;
    const from = cells.from[i]!;
    const to = cells.to[i]!;
    for (let j = 0; j < k; j++) {
      const lag = lags[j]!;
      const seenIn = clampedLength(start + lag, end + lag, loc.length);
      if (seenIn * 2 >= end - start) {
        const seenCell = clampedLength(from + lag, to + lag, loc.length);
        const activeIn = activeBetween(loc, start + lag, end + lag);
        const activeOut = activeBetween(loc, from + lag, to + lag) - activeIn;
        const seenOut = seenCell - seenIn;
        const gain = speechGain * (activeIn - locDensity * seenIn) - pauseGain * (activeOut - locDensity * seenOut);
        const perfect = speechGain * (1 - locDensity) * seenIn + pauseGain * locDensity * seenOut;
        if (gain >= CELL_MIN_MATCH * perfect && gain > 0) {
          // Start a chain here, or continue the best one that may come before.
          let best = 0;
          let before = -1;
          if (i > 0) {
            for (let a = 0; a < k; a++) {
              let last: number;
              let cost = penalty;
              if (a === j) {
                last = i - 1;
                cost = 0;
              } else if (lags[a]! < lag) {
                // Material was inserted: nothing to check, the order holds.
                last = i - 1;
              } else {
                // Material was removed: as much reference as the jump must lie in between.
                const limit = start - (lags[a]! - lag);
                let p = pointer[a * k + j]!;
                while (p + 1 < i && cells.end[p + 1]! <= limit) p++;
                pointer[a * k + j] = p;
                last = p;
              }
              if (last < 0) continue;
              const value = bestTotal[a * n + last]! - cost;
              if (value > best) {
                best = value;
                before = bestCell[a * n + last]! * k + a;
              }
            }
          }
          total[i * k + j] = gain + best;
          previous[i * k + j] = before;
        }
      }
      const mine = total[i * k + j]!;
      const carried = i > 0 ? bestTotal[j * n + i - 1]! : Number.NEGATIVE_INFINITY;
      if (mine > carried) {
        bestTotal[j * n + i] = mine;
        bestCell[j * n + i] = i;
      } else {
        bestTotal[j * n + i] = carried;
        bestCell[j * n + i] = i > 0 ? bestCell[j * n + i - 1]! : -1;
      }
    }
  }

  let at = -1;
  let most = 0;
  for (let j = 0; j < k; j++) {
    const value = bestTotal[j * n + n - 1]!;
    if (value > most) {
      most = value;
      at = bestCell[j * n + n - 1]! * k + j;
    }
  }
  const chain: Placement[] = [];
  while (at >= 0) {
    chain.push({ cell: Math.floor(at / k), lag: lags[at % k]! });
    at = previous[at]!;
  }
  return chain.reverse();
}

function clampedLength(from: number, to: number, length: number): number {
  const a = from < 0 ? 0 : from;
  const b = to > length ? length : to;
  return b > a ? b - a : 0;
}

// ---------------------------------------------------------------------------
// What the first pass could not see
// ---------------------------------------------------------------------------

/**
 * Looks at every hole of the chain: reference that was not placed, and the
 * local audio between the placements around it. Where both are long enough
 * the two are correlated on their own. Returns whether an offset was added.
 *
 * A few phrases always find a place somewhere by chance. Such a lone
 * placement inside a hole must not divide it, so placements that stand
 * apart from the rest and hold little speech are not counted as its edge.
 */
function searchResidue(
  ref: Track,
  loc: Track,
  cells: Cells,
  chain: readonly Placement[],
  lags: readonly number[],
  addLag: (offsetMs: number) => boolean,
): boolean {
  const least = RESIDUAL_MIN_MS / ACTIVITY_HOP_MS;
  const anchors = firmPlacements(cells, chain, least);
  let added = false;
  for (let i = 0; i <= anchors.length; i++) {
    const before = i > 0 ? anchors[i - 1]! : null;
    const after = i < anchors.length ? anchors[i]! : null;
    const refFrom = before ? cells.end[before.cell]! : 0;
    const refTo = after ? cells.start[after.cell]! : ref.length;
    const locFrom = Math.max(0, before ? cells.end[before.cell]! + before.lag : 0);
    const locTo = Math.min(loc.length, after ? cells.start[after.cell]! + after.lag : loc.length);
    if (refTo - refFrom < least || locTo - locFrom < least) continue;
    // Everything against everything is the global search over again.
    if (refTo - refFrom === ref.length && locTo - locFrom === loc.length) continue;
    if (activeBetween(ref, refFrom, refTo) * 20 < least || activeBetween(loc, locFrom, locTo) * 20 < least) continue;
    const found = searchOffsets(
      prepareTrack(ref.frames.subarray(refFrom, refTo)),
      prepareTrack(loc.frames.subarray(locFrom, locTo)),
      { minOverlapMs: RESIDUAL_MIN_MS / 2 },
    );
    if (!found) continue;
    for (const candidate of found.candidates.slice(0, 2)) {
      if (candidate.psr < RESIDUAL_MIN_PSR || candidate.correlation < RESIDUAL_MIN_CORRELATION) continue;
      // From the two excerpts back to the whole maps.
      const offsetMs = candidate.offsetMs + (locFrom - refFrom) * ACTIVITY_HOP_MS;
      if (addLag(offsetMs)) added = true;
    }
    if (lags.length >= MAX_OFFSETS) break;
  }
  return added;
}

/**
 * The placements that count as the edge of a hole: those in a group that
 * holds at least `RESIDUAL_FIRM_SPEECH_MS` of speech, a group being
 * placements at one offset with less than a hole's length between them.
 */
function firmPlacements(cells: Cells, chain: readonly Placement[], hole: number): Placement[] {
  const firm: Placement[] = [];
  const needed = RESIDUAL_FIRM_SPEECH_MS / ACTIVITY_HOP_MS;
  let groupStart = 0;
  let speech = 0;
  for (let i = 0; i < chain.length; i++) {
    const placement = chain[i]!;
    speech += cells.end[placement.cell]! - cells.start[placement.cell]!;
    const next = chain[i + 1];
    const ends = !next || next.lag !== placement.lag || cells.start[next.cell]! - cells.end[placement.cell]! >= hole;
    if (!ends) continue;
    if (speech >= needed) for (let j = groupStart; j <= i; j++) firm.push(chain[j]!);
    groupStart = i + 1;
    speech = 0;
  }
  return firm;
}

// ---------------------------------------------------------------------------
// From the chain to segments
// ---------------------------------------------------------------------------

/**
 * Where exactly the offset changes between two placed phrases: the frame
 * `c` in `[lowest, highest - removed]` for which the reference before `c`
 * at the old offset and the reference from `c + removed` on at the new one
 * disagree least with the local map, counted frame by frame. `removed` is 0
 * for an insertion. Where it makes no difference (silence on both sides)
 * the middle of the range that does equally well is taken.
 */
function placeBoundary(
  ref: Track,
  loc: Track,
  lowest: number,
  highest: number,
  lagBefore: number,
  lagAfter: number,
): number {
  const removed = Math.max(0, lagBefore - lagAfter);
  const last = highest - removed;
  if (last <= lowest) return lowest;
  const differs = (frame: number, lag: number): number => {
    const at = frame + lag;
    if (at < 0 || at >= loc.length) return 0;
    return (ref.frames[frame] ? 1 : 0) === (loc.frames[at] ? 1 : 0) ? 0 : 1;
  };
  /** `after[x]`: disagreements at the new offset from `lowest + x` to `highest`. */
  const after = new Int32Array(highest - lowest + 1);
  for (let frame = highest - 1; frame >= lowest; frame--) {
    after[frame - lowest] = after[frame - lowest + 1]! + differs(frame, lagAfter);
  }
  let before = 0;
  let least = Number.POSITIVE_INFINITY;
  let first = lowest;
  let end = lowest;
  for (let c = lowest; c <= last; c++) {
    const cost = before + after[c + removed - lowest]!;
    if (cost < least) {
      least = cost;
      first = c;
      end = c;
    } else if (cost === least && end === c - 1) {
      end = c;
    }
    before += differs(c, lagBefore);
  }
  return (first + end) >> 1;
}

function describe(
  ref: Track,
  refRuns: Int32Array,
  loc: Track,
  cells: Cells,
  chain: readonly Placement[],
  lags: readonly number[],
  global: GlobalOffset,
): PiecewiseAlignment {
  /** Reference frames at which a segment begins, the lag from there on (`null`: removed). */
  const cuts: Array<{ at: number; lag: number | null }> = [];
  if (chain.length === 0) {
    // Nothing could be placed: all that is known is the single offset.
    cuts.push({ at: 0, lag: lags[0]! });
  } else {
    cuts.push({ at: 0, lag: chain[0]!.lag });
    for (let i = 1; i < chain.length; i++) {
      const before = chain[i - 1]!;
      const after = chain[i]!;
      if (after.lag === before.lag) continue;
      // Somewhere between the start of the last phrase placed before and the end of the first placed
      // after, and not before the boundary already set.
      const lowest = Math.max(cells.start[before.cell]!, cuts[cuts.length - 1]!.at);
      const at = placeBoundary(ref, loc, lowest, Math.max(lowest, cells.end[after.cell]!), before.lag, after.lag);
      if (after.lag > before.lag) {
        // Inserted material: the film goes on at the later offset.
        cuts.push({ at, lag: after.lag });
      } else {
        // Removed material: as long as the jump back.
        cuts.push({ at, lag: null });
        cuts.push({ at: Math.min(ref.length, at + before.lag - after.lag), lag: after.lag });
      }
    }
  }

  // Stretches of no length fall away; what then lies side by side with the same offset is one stretch.
  const pieces: Array<{ from: number; to: number; lag: number | null }> = [];
  for (let i = 0; i < cuts.length; i++) {
    const { at, lag } = cuts[i]!;
    const until = i + 1 < cuts.length ? cuts[i + 1]!.at : ref.length;
    if (until <= at) continue;
    const previous = pieces[pieces.length - 1];
    if (previous && previous.lag === lag) previous.to = until;
    else pieces.push({ from: at, to: until, lag });
  }

  const segments: AlignmentSegment[] = [];
  let frames = 0;
  let both = 0;
  let refActive = 0;
  let locActive = 0;
  for (const { from, to, lag } of pieces) {
    let matched: number | null = null;
    if (lag !== null) {
      const statistics = lagStatistics(ref, refRuns, loc, lag, from, to);
      frames += statistics.overlap;
      both += statistics.both;
      refActive += statistics.referenceActive;
      locActive += statistics.localActive;
      if (statistics.referenceActive > 0) matched = statistics.both / statistics.referenceActive;
    }
    segments.push({
      refStartMs: from * ACTIVITY_HOP_MS,
      refEndMs: to * ACTIVITY_HOP_MS,
      offsetMs: lag === null ? null : lag * ACTIVITY_HOP_MS,
      matched,
    });
  }

  return {
    segments,
    correlation: pearson(frames, both, refActive, locActive),
    matched: refActive > 0 ? both / refActive : 0,
    comparedMs: frames * ACTIVITY_HOP_MS,
    comparedSpeechMs: refActive * ACTIVITY_HOP_MS,
    ...weigh(ref, loc, pieces),
    global,
  };
}

// ---------------------------------------------------------------------------
// Weighing the result from the side of the local audio
// ---------------------------------------------------------------------------

/** A local frame that a segment puts reference on, and whether each map is active there. */
const COMPARED = 1;
const REFERENCE_ACTIVE = 2;
const LOCAL_ACTIVE = 4;
const BOTH_ACTIVE = REFERENCE_ACTIVE | LOCAL_ACTIVE;
/** Active in the local map in a run of at least `ACTIVITY_MIN_RUN_MS`: speech of the file. */
const LOCAL_SPEECH = 8;

/**
 * What the decision needs beyond the overall fit: the fit outside the
 * strongest `CONFIRM_WINDOW_MS`, and the minutes in which the file is silent
 * where the reference speaks or speaks where it is silent. Both are counted
 * over local frames.
 */
function weigh(
  ref: Track,
  loc: Track,
  pieces: ReadonlyArray<{ from: number; to: number; lag: number | null }>,
): Pick<PiecewiseAlignment, 'confirming' | 'judgedMinutes' | 'contradictedMinutes'> {
  const minute = JUDGE_WINDOW_MS / ACTIVITY_HOP_MS;
  const minutes = Math.ceil(loc.length / minute);
  /** Per minute of local audio: reference frames active, and of those the ones active in the local map too. */
  const spoken = new Int32Array(minutes);
  const heard = new Int32Array(minutes);
  /** The same from the other side: speech of the file, and of that what the reference has too. */
  const said = new Int32Array(minutes);
  const backed = new Int32Array(minutes);
  const codes = new Uint8Array(loc.length);
  const runs = activeRuns(loc.frames);
  const shortest = ACTIVITY_MIN_RUN_MS / ACTIVITY_HOP_MS;
  for (let i = 0; i < runs.length; i += 2)
    if (runs[i + 1]! - runs[i]! >= shortest) codes.fill(LOCAL_SPEECH, runs[i], runs[i + 1]);
  let first = loc.length;
  let last = 0;
  let compared = 0;
  let refActive = 0;
  let locActive = 0;
  let both = 0;
  for (const { from, to, lag } of pieces) {
    if (lag === null) continue;
    const start = Math.max(from, -lag);
    const end = Math.min(to, loc.length - lag);
    if (end <= start) continue;
    first = Math.min(first, start + lag);
    last = Math.max(last, end + lag);
    compared += end - start;
    for (let frame = start; frame < end; frame++) {
      const at = frame + lag;
      const local = loc.frames[at] ? LOCAL_ACTIVE : 0;
      const speech = codes[at]! & LOCAL_SPEECH;
      if (local) locActive++;
      if (speech) said[(at / minute) | 0]!++;
      if (!ref.frames[frame]) {
        codes[at] = COMPARED | local | speech;
        continue;
      }
      codes[at] = COMPARED | REFERENCE_ACTIVE | local | speech;
      refActive++;
      const index = (at / minute) | 0;
      spoken[index]!++;
      if (speech) backed[index]!++;
      if (local) {
        both++;
        heard[index]!++;
      }
    }
  }
  if (last <= first) return { confirming: NO_FIT, judgedMinutes: 0, contradictedMinutes: 0 };

  // Minute by minute: does the file follow where the reference speaks, and keep quiet where it does not?
  const enough = JUDGE_MIN_SPEECH_MS / ACTIVITY_HOP_MS;
  let judged = 0;
  let contradicted = 0;
  for (let index = 0; index < minutes; index++) {
    const byReference = spoken[index]! >= enough;
    const byFile = said[index]! >= enough;
    if (!byReference && !byFile) continue;
    judged++;
    if (
      (byReference && heard[index]! < JUDGE_MIN_MATCHED * spoken[index]!) ||
      (byFile && backed[index]! < JUDGE_MIN_LOCAL_MATCHED * said[index]!)
    ) {
      contradicted++;
    }
  }

  // The window in which the most speech lines up, the earliest of equals; what lies outside it confirms.
  const width = CONFIRM_WINDOW_MS / ACTIVITY_HOP_MS;
  if (last - first <= width) return { confirming: NO_FIT, judgedMinutes: judged, contradictedMinutes: contradicted };
  let inside = 0;
  for (let at = first; at < first + width; at++) if ((codes[at]! & BOTH_ACTIVE) === BOTH_ACTIVE) inside++;
  let most = inside;
  let windowFrom = first;
  for (let start = first + 1; start + width <= last; start++) {
    if ((codes[start - 1]! & BOTH_ACTIVE) === BOTH_ACTIVE) inside--;
    if ((codes[start + width - 1]! & BOTH_ACTIVE) === BOTH_ACTIVE) inside++;
    if (inside > most) {
      most = inside;
      windowFrom = start;
    }
  }
  for (let at = windowFrom; at < windowFrom + width; at++) {
    const code = codes[at]!;
    if (!(code & COMPARED)) continue;
    compared--;
    if (code & REFERENCE_ACTIVE) refActive--;
    if (code & LOCAL_ACTIVE) locActive--;
    if ((code & BOTH_ACTIVE) === BOTH_ACTIVE) both--;
  }
  return {
    confirming: {
      comparedMs: compared * ACTIVITY_HOP_MS,
      referenceSpeechMs: refActive * ACTIVITY_HOP_MS,
      localSpeechMs: locActive * ACTIVITY_HOP_MS,
      matchedSpeechMs: both * ACTIVITY_HOP_MS,
      correlation: pearson(compared, both, refActive, locActive),
    },
    judgedMinutes: judged,
    contradictedMinutes: contradicted,
  };
}
