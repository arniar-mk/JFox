import {
  ACTIVITY_DETECTOR_VERSION,
  ACTIVITY_HOP_MS,
  align,
  alignBand,
  applyAlignment,
  createActivityDetector,
  decodeActivity,
  type ActivityInput,
  type ActivityMap,
  type Alignment,
  type AlignmentDecision,
} from '@jfox/align';
import type { Cue, Interval, SubtitlePackage } from '@jfox/subtitle-core';
import type { StreamAlignment } from './types';

/*
 * Automatic alignment through @jfox/align, ready for the player. Nothing in
 * the interface uses it yet: the mock's streams carry their alignment, and a
 * real stream needs its audio decoded first. When a screen does, the steps
 * are:
 *
 *   const reference = referenceActivity(pack);               // null: the package has no speech map
 *   const session = createAlignmentSession(reference, audio.sampleRate);
 *   for (const chunk of decodedMono) {                       // the caller decodes
 *     const check = session.push(chunk);                     // from ten minutes on, once a minute
 *     if (check?.decision.action === 'apply') break;
 *   }
 *   const result = session.finish();                         // with everything decoded so far
 *   const { cues, band } = alignedSubtitles(pack, result, clock.duration);
 *   describeAlignment(result.decision);                      // i18n/format.ts: 已自动对齐, 对齐不太确定 …
 *
 * `toStreamAlignment` says the outcome as `Stream.alignment` does. An 'ask'
 * is offered as a suggestion with the manual nudge; a 'reject' leaves the
 * file alone. Not before ten minutes: the first minutes are where different
 * films resemble each other most (a distributor's ident, the same trailers),
 * as the library's README measures.
 */

/** No check before this much audio: ten minutes. */
export const FIRST_CHECK_MS = 10 * 60_000;
/** Then once a minute. */
export const CHECK_EVERY_MS = 60_000;

/** The speech map a package was published with, or `null` (no map, another method, another detector version). */
export function referenceActivity(pack: Pick<SubtitlePackage, 'alignment'>): ActivityMap | null {
  const block = pack.alignment;
  if (!block || block.method !== 'speech-map') return null;
  const reference = block.reference as { readonly v?: unknown; readonly map?: unknown } | undefined;
  if (!reference || reference.v !== ACTIVITY_DETECTOR_VERSION || typeof reference.map !== 'string') return null;
  return decodeActivity(reference.map);
}

/** One check of the audio decoded so far. */
export type AlignmentCheck = Alignment;

export interface AlignmentSession {
  /** Audio decoded so far, ms. */
  readonly analysedMs: number;
  /** Mono samples, in order. A check runs from ten minutes on, once a minute; otherwise `null`. */
  push(samples: Float32Array): AlignmentCheck | null;
  /** Aligns with everything decoded so far: when decoding ended, or a file shorter than ten minutes. */
  finish(): AlignmentCheck;
}

/** The README's client loop: the local speech map grows as audio is decoded, and is compared at a measured pace. */
export function createAlignmentSession(reference: ActivityInput, sampleRate: number): AlignmentSession {
  const detector = createActivityDetector(sampleRate);
  let checkedMinute = -1;
  const analysedMs = () => detector.frameCount * ACTIVITY_HOP_MS;
  return {
    get analysedMs() {
      return analysedMs();
    },
    push(samples) {
      detector.push(samples);
      const ms = analysedMs();
      const minute = Math.floor(ms / CHECK_EVERY_MS);
      if (ms < FIRST_CHECK_MS || minute === checkedMinute) return null;
      checkedMinute = minute;
      return align(reference, detector.snapshot());
    },
    finish: () => align(reference, detector.snapshot()),
  };
}

/** An alignment as a stream reports it: an offset when it can be applied, unknown otherwise. */
export function toStreamAlignment(result: Pick<Alignment, 'decision' | 'segments' | 'global'>): StreamAlignment {
  if (result.decision.action !== 'apply') return { state: 'unknown', offsetMs: 0, confidence: null };
  const first = result.segments.find((segment) => segment.offsetMs !== null);
  return {
    state: 'estimated',
    offsetMs: first?.offsetMs ?? result.global?.offsetMs ?? 0,
    confidence: result.global?.confidence ?? null,
  };
}

/** The package's cues and band on the local file's timeline. Unchanged unless the decision is to apply. */
export function alignedSubtitles(
  pack: Pick<SubtitlePackage, 'cues' | 'band'>,
  result: Pick<Alignment, 'decision' | 'segments'>,
  durationMs: number | null,
): { readonly cues: readonly Cue[]; readonly band: readonly Interval[]; readonly dropped: number } {
  if (result.decision.action !== 'apply') return { cues: pack.cues, band: pack.band, dropped: 0 };
  const { cues, dropped } = applyAlignment(pack.cues, result.segments, { durationMs });
  return { cues, band: alignBand(pack.band, result.segments, { durationMs }), dropped };
}

export type { AlignmentDecision };
