import { alignPiecewise, type PiecewiseAlignment, type PiecewiseOptions } from './piecewise';
import type { ActivityInput } from './types';

/*
 * What to do with a result: shift the subtitles without asking, show them
 * and ask the user to confirm or nudge, or leave the file alone. The
 * numbers below were set on the synthetic trials described in the README:
 * no unrelated film may ever be applied, and no wrong offset either. That
 * includes the two kinds of film made to look alike: one whose few phrases
 * fit somewhere by chance, and one that shares its opening with the film.
 */

/** Confidence needed to apply without asking: a peak-to-sidelobe ratio of 14 and up. */
export const APPLY_MIN_CONFIDENCE = 0.3;
/**
 * Below this confidence (a ratio under 11) the peak is what unrelated films
 * produce, a few minutes of them now and then: give up.
 */
export const ASK_MIN_CONFIDENCE = 0.15;
/** Correlation of the two maps, as aligned, needed to apply without asking: overall, and outside the strongest 90 s. */
export const APPLY_MIN_CORRELATION = 0.25;
/** Below this the maps do not look like the same sound: give up. */
export const ASK_MIN_CORRELATION = 0.2;
/**
 * Speech of the reference that must have been compared before anything is
 * applied, and speech that must line up outside the strongest 90 s (see
 * `confirming`), ms.
 */
export const APPLY_MIN_SPEECH_MS = 8000;
/** More changes of offset than this are not applied without asking: the cut is unusual, or the fit is noise. */
export const APPLY_MAX_SPLITS = 3;
/**
 * A second peak this close in strength to the first, at an offset no
 * segment uses, means the film could sit in two places: ask.
 */
export const AMBIGUOUS_RUNNER_UP = 0.8;
/**
 * Give up when more than this share of the judged minutes contradict the
 * fit (the reference speaks and the file mostly does not, or the other way
 * round): whatever fits elsewhere, this is not the film. See `contradictedMinutes`.
 */
export const CONTRADICTED_MAX_SHARE = 0.35;

/** Two offsets no further apart than this are the same offset, ms. */
const SAME_OFFSET_MS = 50;

export type AlignmentAction = 'apply' | 'ask' | 'reject';

export type AlignmentReason =
  /** apply: a clear peak and a good fit. */
  | 'confident'
  /** ask: the peak stands out, but not by much. */
  | 'weak-peak'
  /** ask: the peak is clear, yet the maps agree poorly once aligned. */
  | 'poor-fit'
  /** ask: too little speech was compared (a short or quiet excerpt). */
  | 'little-speech'
  /**
   * ask: what fits lies within 90 s, and nothing outside confirms it: an
   * opening that other films may share, or a film that has spoken in one
   * scene only so far.
   */
  | 'one-stretch'
  /** ask: another offset fits nearly as well. */
  | 'ambiguous'
  /** ask: the result changes offset more often than a re-cut plausibly does. */
  | 'many-splits'
  /** reject: nothing stands out; most likely a different film. */
  | 'no-match'
  /**
   * reject: it fits in places, but elsewhere the reference speaks and the
   * file does not follow, or the other way round: a different film that
   * shares some of its sound (an ident, an opening), or a chance fit of a
   * few phrases.
   */
  | 'contradicted'
  /** reject: one of the maps has no activity, or there is too little of either to compare. */
  | 'no-signal';

export interface AlignmentDecision {
  readonly action: AlignmentAction;
  readonly reason: AlignmentReason;
}

/** How often the offset changes between consecutive stretches that are present in the local file. */
export function countSplits(alignment: PiecewiseAlignment): number {
  let splits = 0;
  let last: number | null = null;
  for (const segment of alignment.segments) {
    if (segment.offsetMs === null) continue;
    if (last !== null && segment.offsetMs !== last) splits++;
    last = segment.offsetMs;
  }
  return splits;
}

/**
 * Apply, ask, or give up.
 *
 *   const alignment = alignPiecewise(reference, localMap);
 *   const { action } = decideAlignment(alignment);
 *   if (action === 'apply') cues = applyAlignment(cues, alignment.segments).cues;
 */
export function decideAlignment(alignment: PiecewiseAlignment): AlignmentDecision {
  const { global } = alignment;
  if (!global || alignment.segments.length === 0) return { action: 'reject', reason: 'no-signal' };
  if (global.confidence < ASK_MIN_CONFIDENCE || alignment.correlation < ASK_MIN_CORRELATION) {
    return { action: 'reject', reason: 'no-match' };
  }
  if (alignment.contradictedMinutes > CONTRADICTED_MAX_SHARE * alignment.judgedMinutes) {
    return { action: 'reject', reason: 'contradicted' };
  }
  if (global.confidence < APPLY_MIN_CONFIDENCE) return { action: 'ask', reason: 'weak-peak' };
  if (alignment.correlation < APPLY_MIN_CORRELATION) return { action: 'ask', reason: 'poor-fit' };
  if (alignment.comparedSpeechMs < APPLY_MIN_SPEECH_MS) return { action: 'ask', reason: 'little-speech' };
  const { confirming } = alignment;
  if (confirming.matchedSpeechMs < APPLY_MIN_SPEECH_MS || confirming.correlation < APPLY_MIN_CORRELATION) {
    return { action: 'ask', reason: 'one-stretch' };
  }
  if (countSplits(alignment) > APPLY_MAX_SPLITS) return { action: 'ask', reason: 'many-splits' };
  const { runnerUp } = global;
  if (
    runnerUp &&
    runnerUp.psr >= AMBIGUOUS_RUNNER_UP * global.psr &&
    !alignment.segments.some(
      (segment) => segment.offsetMs !== null && Math.abs(segment.offsetMs - runnerUp.offsetMs) <= SAME_OFFSET_MS,
    )
  ) {
    return { action: 'ask', reason: 'ambiguous' };
  }
  return { action: 'apply', reason: 'confident' };
}

export interface Alignment extends PiecewiseAlignment {
  readonly decision: AlignmentDecision;
}

/**
 * The whole procedure in one call: the global offset, the piecewise fit and
 * the decision.
 *
 *   const result = align(pack.alignment.reference, detector.snapshot());
 *   if (result.decision.action === 'apply') show(applyAlignment(pack.cues, result.segments).cues);
 */
export function align(reference: ActivityInput, local: ActivityInput, options: PiecewiseOptions = {}): Alignment {
  const alignment = alignPiecewise(reference, local, options);
  return { ...alignment, decision: decideAlignment(alignment) };
}
