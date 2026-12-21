import { describe, expect, it } from 'vitest';
import {
  AMBIGUOUS_RUNNER_UP,
  APPLY_MAX_SPLITS,
  APPLY_MIN_CONFIDENCE,
  APPLY_MIN_CORRELATION,
  APPLY_MIN_SPEECH_MS,
  ASK_MIN_CONFIDENCE,
  ASK_MIN_CORRELATION,
  CONTRADICTED_MAX_SHARE,
  PSR_FLOOR,
  PSR_FULL,
  align,
  alignPiecewise,
  confidenceFromPsr,
  countSplits,
  decideAlignment,
  type AlignmentSegment,
  type Fit,
  type GlobalOffset,
  type PiecewiseAlignment,
} from '../src/index';
import {
  concat,
  createRandom,
  minutes,
  randomDialogue,
  seconds,
  shifted,
  stretched,
  withRemoval,
} from './support/synth';
import { asMap, makeFilm } from './support/trials';

function globalWith(psr: number, runnerUpPsr = 5, runnerUpOffsetMs = 400_000): GlobalOffset {
  const best = { offsetMs: 12_000, psr, correlation: 0.9, overlapMs: 3_600_000 };
  const runnerUp = { offsetMs: runnerUpOffsetMs, psr: runnerUpPsr, correlation: 0.1, overlapMs: 3_000_000 };
  return { ...best, confidence: confidenceFromPsr(psr), runnerUp, candidates: [best, runnerUp] };
}

const one: AlignmentSegment[] = [{ refStartMs: 0, refEndMs: 3_600_000, offsetMs: 12_000, matched: 0.95 }];

const confirming: Fit = {
  comparedMs: 3_510_000,
  referenceSpeechMs: 480_000,
  localSpeechMs: 470_000,
  matchedSpeechMs: 460_000,
  correlation: 0.9,
};

function alignment(overrides: Partial<PiecewiseAlignment> = {}): PiecewiseAlignment {
  return {
    segments: one,
    correlation: 0.9,
    matched: 0.95,
    comparedMs: 3_600_000,
    comparedSpeechMs: 500_000,
    confirming,
    judgedMinutes: 58,
    contradictedMinutes: 0,
    global: globalWith(80),
    ...overrides,
  };
}

/** The peak-to-sidelobe ratio that gives a confidence. */
const psrFor = (confidence: number) => PSR_FLOOR + confidence * (PSR_FULL - PSR_FLOOR);

describe('decideAlignment', () => {
  it('applies a clear peak with a good fit', () => {
    expect(decideAlignment(alignment())).toEqual({ action: 'apply', reason: 'confident' });
  });

  it('gives up without a result', () => {
    expect(decideAlignment(alignment({ global: null, segments: [] }))).toEqual({
      action: 'reject',
      reason: 'no-signal',
    });
    expect(decideAlignment(alignment({ segments: [] }))).toEqual({ action: 'reject', reason: 'no-signal' });
  });

  it('gives up on a peak that chance could have made, and asks about one that is merely weak', () => {
    const at = (confidence: number) => decideAlignment(alignment({ global: globalWith(psrFor(confidence)) }));
    expect(at(0)).toEqual({ action: 'reject', reason: 'no-match' });
    expect(at(ASK_MIN_CONFIDENCE - 0.01)).toEqual({ action: 'reject', reason: 'no-match' });
    expect(at(ASK_MIN_CONFIDENCE + 0.01)).toEqual({ action: 'ask', reason: 'weak-peak' });
    expect(at(APPLY_MIN_CONFIDENCE - 0.01)).toEqual({ action: 'ask', reason: 'weak-peak' });
    expect(at(APPLY_MIN_CONFIDENCE + 0.01)).toEqual({ action: 'apply', reason: 'confident' });
  });

  it('puts the thresholds at ratios of 11 and 14', () => {
    expect(psrFor(ASK_MIN_CONFIDENCE)).toBeCloseTo(11, 9);
    expect(psrFor(APPLY_MIN_CONFIDENCE)).toBeCloseTo(14, 9);
  });

  it('judges the fit as well as the peak', () => {
    const at = (correlation: number) => decideAlignment(alignment({ correlation }));
    expect(at(ASK_MIN_CORRELATION - 0.01)).toEqual({ action: 'reject', reason: 'no-match' });
    expect(at(-0.5)).toEqual({ action: 'reject', reason: 'no-match' });
    expect(at(ASK_MIN_CORRELATION + 0.01)).toEqual({ action: 'ask', reason: 'poor-fit' });
    expect(at(APPLY_MIN_CORRELATION - 0.01)).toEqual({ action: 'ask', reason: 'poor-fit' });
    expect(at(APPLY_MIN_CORRELATION + 0.01)).toEqual({ action: 'apply', reason: 'confident' });
  });

  it('asks when too little speech was compared', () => {
    expect(decideAlignment(alignment({ comparedSpeechMs: APPLY_MIN_SPEECH_MS - 10 }))).toEqual({
      action: 'ask',
      reason: 'little-speech',
    });
    expect(decideAlignment(alignment({ comparedSpeechMs: APPLY_MIN_SPEECH_MS })).action).toBe('apply');
  });

  it('gives up when the minutes that contradict the fit are more than a third of those judged', () => {
    const at = (contradictedMinutes: number) => decideAlignment(alignment({ judgedMinutes: 20, contradictedMinutes }));
    expect(20 * CONTRADICTED_MAX_SHARE).toBe(7);
    expect(at(8)).toEqual({ action: 'reject', reason: 'contradicted' });
    expect(at(7)).toEqual({ action: 'apply', reason: 'confident' });
    // Evidence against outweighs a weak peak: give up rather than ask.
    expect(
      decideAlignment(alignment({ judgedMinutes: 4, contradictedMinutes: 2, global: globalWith(psrFor(0.2)) })),
    ).toEqual({ action: 'reject', reason: 'contradicted' });
    // Nothing judged, nothing contradicted.
    expect(decideAlignment(alignment({ judgedMinutes: 0, contradictedMinutes: 0 })).action).toBe('apply');
  });

  it('asks when everything that fits lies in one stretch', () => {
    const outside = (fit: Partial<Fit>) => decideAlignment(alignment({ confirming: { ...confirming, ...fit } }));
    expect(outside({ matchedSpeechMs: APPLY_MIN_SPEECH_MS - 10 })).toEqual({ action: 'ask', reason: 'one-stretch' });
    expect(outside({ matchedSpeechMs: APPLY_MIN_SPEECH_MS }).action).toBe('apply');
    expect(outside({ correlation: APPLY_MIN_CORRELATION - 0.01 })).toEqual({ action: 'ask', reason: 'one-stretch' });
    expect(outside({ correlation: APPLY_MIN_CORRELATION }).action).toBe('apply');
    // Too little speech altogether is said first.
    expect(
      decideAlignment(
        alignment({ comparedSpeechMs: 5000, confirming: { ...confirming, matchedSpeechMs: 0, correlation: 0 } }),
      ),
    ).toEqual({ action: 'ask', reason: 'little-speech' });
  });

  it('asks when the offset changes more often than a re-cut plausibly does', () => {
    const pieces = (count: number): AlignmentSegment[] =>
      Array.from({ length: count }, (_, i) => ({
        refStartMs: i * 100_000,
        refEndMs: (i + 1) * 100_000,
        offsetMs: 12_000 + i * 1000,
        matched: 0.9,
      }));
    expect(decideAlignment(alignment({ segments: pieces(APPLY_MAX_SPLITS + 1) })).action).toBe('apply');
    expect(decideAlignment(alignment({ segments: pieces(APPLY_MAX_SPLITS + 2) }))).toEqual({
      action: 'ask',
      reason: 'many-splits',
    });
  });

  it('asks when a second offset fits nearly as well and no segment uses it', () => {
    const close = globalWith(80, 80 * AMBIGUOUS_RUNNER_UP + 1);
    expect(decideAlignment(alignment({ global: close }))).toEqual({ action: 'ask', reason: 'ambiguous' });
    const clear = globalWith(80, 80 * AMBIGUOUS_RUNNER_UP - 1);
    expect(decideAlignment(alignment({ global: clear })).action).toBe('apply');
    // The same strong second peak is no cause for doubt when it is the offset of another stretch of the film.
    const two: AlignmentSegment[] = [
      { refStartMs: 0, refEndMs: 1_800_000, offsetMs: 12_000, matched: 0.95 },
      { refStartMs: 1_800_000, refEndMs: 3_600_000, offsetMs: 400_000, matched: 0.95 },
    ];
    expect(decideAlignment(alignment({ global: close, segments: two })).action).toBe('apply');
  });
});

describe('countSplits', () => {
  it('counts changes of offset between stretches that are present', () => {
    const segment = (offsetMs: number | null, i: number): AlignmentSegment => ({
      refStartMs: i * 1000,
      refEndMs: (i + 1) * 1000,
      offsetMs,
      matched: offsetMs === null ? null : 1,
    });
    const count = (offsets: Array<number | null>) => countSplits(alignment({ segments: offsets.map(segment) }));
    expect(count([])).toBe(0);
    expect(count([500])).toBe(0);
    expect(count([0, 4000])).toBe(1);
    // A removal is one change: before it and after it.
    expect(count([0, null, -4000])).toBe(1);
    expect(count([null, -4000])).toBe(0);
    expect(count([0, 4000, null, 1000, 0])).toBe(3);
  });
});

describe('align', () => {
  const film = (seed: string, lengthMinutes = 45) =>
    randomDialogue(createRandom(seed), { frames: minutes(lengthMinutes), density: 0.15 });

  it('returns the piecewise result with its decision', () => {
    const reference = film('one-call');
    const local = asMap(withRemoval(reference, minutes(20), minutes(21)).frames);
    const result = align(asMap(reference), local);
    const { decision, ...rest } = result;
    expect(rest).toEqual(alignPiecewise(asMap(reference), local));
    expect(decision).toEqual({ action: 'apply', reason: 'confident' });
  });

  it('rejects another film', () => {
    const random = createRandom('another');
    for (let trial = 0; trial < 5; trial++) {
      const result = align(asMap(makeFilm(random)), asMap(makeFilm(random)));
      expect(result.decision).toEqual({ action: 'reject', reason: 'no-match' });
    }
  });

  it('rejects silence, and a map that is the reverse of the reference', () => {
    const reference = film('reverse');
    expect(align(asMap(reference), asMap(new Uint8Array(reference.length))).decision).toEqual({
      action: 'reject',
      reason: 'no-signal',
    });
    const inverted = reference.map((frame) => (frame ? 0 : 1));
    expect(align(asMap(reference), asMap(inverted)).decision.action).toBe('reject');
    const backwards = reference.slice().reverse();
    expect(align(asMap(reference), asMap(backwards)).decision.action).toBe('reject');
  });

  it('asks when the film is in the file twice', () => {
    const reference = film('twice', 30);
    const result = align(asMap(reference), asMap(concat(reference, reference)));
    expect(result.decision).toEqual({ action: 'ask', reason: 'ambiguous' });
  });

  it('does not apply to a file that runs at another speed', () => {
    // 25 frames a second against 24: the offset drifts by 2.4 s every minute. Not handled, and not mistaken.
    const reference = film('speed', 90);
    expect(align(asMap(reference), asMap(stretched(reference, 24 / 25))).decision.action).toBe('reject');
    expect(align(asMap(reference), asMap(stretched(reference, 25 / 24))).decision.action).toBe('reject');
  });

  it('does not apply to a perfectly regular map: every period fits', () => {
    const regular = new Uint8Array(minutes(30));
    for (let i = 0; i < regular.length; i++) regular[i] = i % 400 < 150 ? 1 : 0;
    const result = align(asMap(regular), asMap(shifted(regular, seconds(13)).frames));
    expect(result.decision.action).not.toBe('apply');
  });

  it('asks or gives up, and never applies, on a few seconds of audio', () => {
    const reference = film('seconds', 60);
    const local = shifted(reference, seconds(5)).frames;
    for (const length of [5, 20, 45]) {
      expect(align(asMap(reference), asMap(local.subarray(0, seconds(length)))).decision.action).not.toBe('apply');
    }
  });
});
