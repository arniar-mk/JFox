import { ACTIVITY_DETECTOR_VERSION, activityFromIntervals, align, encodeActivity, type Interval } from '@jfox/align';
import type { SubtitlePackage } from '@jfox/subtitle-core';
import { describe, expect, it } from 'vitest';
import { describeAlignment } from '../i18n/format';
import {
  alignedSubtitles,
  CHECK_EVERY_MS,
  createAlignmentSession,
  FIRST_CHECK_MS,
  referenceActivity,
  toStreamAlignment,
} from './alignment';
import { setLocale } from '../i18n';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

/** Phrases of dialogue at uneven places over `minutes`, seeded. */
function dialogue(minutes: number, seed = 7): Interval[] {
  let state = seed;
  const next = () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
  const out: Interval[] = [];
  for (let at = 2000; at < minutes * 60_000 - 5000;) {
    const length = 600 + Math.round(next() * 2600);
    out.push([at, at + length]);
    at += length + 300 + Math.round(next() * (next() < 0.1 ? 40_000 : 4000));
  }
  return out;
}

const shift = (intervals: readonly Interval[], ms: number): Interval[] =>
  intervals.map(([start, end]) => [start + ms, end + ms] as const);

describe('the speech map a package carries', () => {
  const map = activityFromIntervals(dialogue(20), 20 * 60_000);
  const pack = (alignment: SubtitlePackage['alignment']) => ({ alignment });

  it('is read when it is a speech map of this detector', () => {
    const read = referenceActivity(
      pack({ method: 'speech-map', reference: { v: ACTIVITY_DETECTOR_VERSION, map: encodeActivity(map) } }),
    );
    expect(read?.frames).toEqual(map.frames);
  });

  it('is nothing for another method, another detector version or no map', () => {
    expect(referenceActivity(pack(undefined))).toBeNull();
    expect(referenceActivity(pack({ method: 'fingerprint', reference: {} }))).toBeNull();
    expect(
      referenceActivity(pack({ method: 'speech-map', reference: { v: -1, map: encodeActivity(map) } })),
    ).toBeNull();
    expect(referenceActivity(pack({ method: 'speech-map', reference: { v: ACTIVITY_DETECTOR_VERSION } }))).toBeNull();
  });
});

describe('an alignment, applied', () => {
  const reference = dialogue(40);
  const cues = reference.map(([start, end], i) => ({ start, end, text: { zh: `第 ${i} 句` } }));

  it('moves cues and band by the offset found, and says so as a stream does', () => {
    // The local file starts 2.4 s later: every line comes 2.4 s later.
    const result = align(reference, shift(reference, 2400));
    expect(result.decision).toEqual({ action: 'apply', reason: 'confident' });
    expect(toStreamAlignment(result)).toMatchObject({ state: 'estimated' });
    expect(Math.abs(toStreamAlignment(result).offsetMs - 2400)).toBeLessThanOrEqual(20);
    const aligned = alignedSubtitles({ cues, band: reference }, result, 41 * 60_000);
    expect(Math.abs(aligned.cues[0]!.start - (cues[0]!.start + 2400))).toBeLessThanOrEqual(20);
    expect(aligned.band.length).toBeGreaterThan(0);
    expect(describeAlignment(result.decision)).toBe('已自动对齐');
  });

  it('leaves the subtitles alone when another film is playing', () => {
    const result = align(reference, dialogue(40, 99));
    expect(result.decision.action).not.toBe('apply');
    expect(toStreamAlignment(result)).toEqual({ state: 'unknown', offsetMs: 0, confidence: null });
    expect(alignedSubtitles({ cues, band: reference }, result, null).cues).toBe(cues);
    expect(describeAlignment(result.decision)).not.toBe('');
  });

  it('has words for every decision', () => {
    const reasons = {
      ask: ['weak-peak', 'poor-fit', 'little-speech', 'one-stretch', 'many-splits', 'ambiguous'],
      reject: ['no-signal', 'no-match', 'contradicted'],
    } as const;
    const said = new Set<string>();
    for (const [action, list] of Object.entries(reasons) as ['ask' | 'reject', readonly string[]][]) {
      for (const reason of list) said.add(describeAlignment({ action, reason } as never));
    }
    expect(said.size).toBe(9);
    expect([...said].some((text) => text.startsWith('align.'))).toBe(false);
  });
});

describe('a session over decoding audio', () => {
  const RATE = 8000;
  /** One second of audio: a 1 kHz tone where `speaking`, near silence elsewhere. */
  const second = (speaking: boolean) => {
    const samples = new Float32Array(RATE);
    for (let i = 0; i < RATE; i++) {
      samples[i] = speaking && i % 4000 < 2400 ? 0.3 * Math.sin((2 * Math.PI * 1000 * i) / RATE) : 1e-4 * Math.sin(i);
    }
    return samples;
  };

  it('checks from ten minutes on, once a minute, and aligns with everything at the end', () => {
    const reference = activityFromIntervals(dialogue(14), 14 * 60_000);
    const session = createAlignmentSession(reference, RATE);
    const checks: number[] = [];
    for (let s = 0; s < 13 * 60 + 30; s++) {
      if (session.push(second(s % 7 < 4)) !== null) checks.push(session.analysedMs);
    }
    expect(checks.length).toBe(4);
    expect(checks[0]).toBeGreaterThanOrEqual(FIRST_CHECK_MS);
    for (let i = 1; i < checks.length; i++) {
      expect(checks[i]! - checks[i - 1]!).toBeGreaterThanOrEqual(CHECK_EVERY_MS - 1000);
    }
    expect(session.finish().decision.action).toMatch(/^(apply|ask|reject)$/);
  });
});
