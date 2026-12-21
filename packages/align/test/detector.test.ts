import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_CONTEXT_MS,
  ACTIVITY_DETECTOR_VERSION,
  ACTIVITY_HOP_MS,
  activityFromPcm,
  activityToIntervals,
  createActivityDetector,
  type Interval,
} from '../src/index';
import { decideActivity } from '../src/detector';
import { fingerprint, sameNumbers } from './support/env';
import { addNoiseBurst, createRandom, synthBuzz, synthVoice } from './support/synth';

const SPEECH: Interval[] = [
  [1200, 2900],
  [3600, 4100],
  [9000, 12_400],
  [12_900, 13_700],
  [21_000, 21_600],
  [26_500, 29_000],
];
const DURATION = 32_000;

function truthFrames(intervals: readonly Interval[], count: number): Uint8Array {
  const out = new Uint8Array(count);
  for (const [a, b] of intervals) out.fill(1, a / 10, Math.min(count, b / 10));
  return out;
}

function agreement(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length);
  let same = 0;
  for (let i = 0; i < n; i++) if (!!a[i] === !!b[i]) same++;
  return n > 0 ? same / n : 1;
}

/** Each true phrase is found once, with both edges within `toleranceMs`. */
function expectSamePhrases(found: readonly Interval[], truth: readonly Interval[], toleranceMs: number): void {
  expect(found.length).toBe(truth.length);
  found.forEach(([start, end], i) => {
    expect(Math.abs(start - truth[i]![0])).toBeLessThanOrEqual(toleranceMs);
    expect(Math.abs(end - truth[i]![1])).toBeLessThanOrEqual(toleranceMs);
  });
}

describe('activityFromPcm', () => {
  it('finds speech-like sound to within two frames at every common sample rate', () => {
    for (const rate of [8000, 16_000, 22_050, 32_000, 44_100, 48_000]) {
      const map = activityFromPcm(synthVoice('rates', rate, DURATION, SPEECH), rate);
      expect(map.hopMs).toBe(ACTIVITY_HOP_MS);
      expect(agreement(map.frames, truthFrames(SPEECH, map.frames.length))).toBeGreaterThan(0.995);
      expectSamePhrases(activityToIntervals(map), SPEECH, 20);
    }
  });

  it('gives nearly the same map for the same sound at different sample rates', () => {
    const at16 = activityFromPcm(synthVoice('same', 16_000, DURATION, SPEECH), 16_000);
    for (const rate of [8000, 44_100, 48_000]) {
      const other = activityFromPcm(synthVoice('same', rate, DURATION, SPEECH), rate);
      expect(Math.abs(other.frames.length - at16.frames.length)).toBeLessThanOrEqual(1);
      expect(agreement(other.frames, at16.frames)).toBeGreaterThan(0.995);
    }
  });

  it('still finds it 13 dB above the background, and most of it at 8 dB', () => {
    // The voice at level 0.12 has an RMS of about 0.023.
    const clear = activityFromPcm(synthVoice('snr', 16_000, DURATION, SPEECH, { noise: 0.005 }), 16_000);
    expect(agreement(clear.frames, truthFrames(SPEECH, clear.frames.length))).toBeGreaterThan(0.99);
    expectSamePhrases(activityToIntervals(clear), SPEECH, 20);
    const harder = activityFromPcm(synthVoice('snr', 16_000, DURATION, SPEECH, { noise: 0.01 }), 16_000);
    expect(agreement(harder.frames, truthFrames(SPEECH, harder.frames.length))).toBeGreaterThan(0.97);
  });

  it('marks nothing that does not stand out from the background', () => {
    const buried = activityFromPcm(synthVoice('snr', 16_000, DURATION, SPEECH, { noise: 0.04 }), 16_000);
    expect(activityToIntervals(buried)).toEqual([]);
  });

  it('marks nothing in silence, in digital zero and in steady noise', () => {
    expect(activityToIntervals(activityFromPcm(new Float32Array(16_000 * 20), 16_000))).toEqual([]);
    expect(activityToIntervals(activityFromPcm(synthVoice('quiet', 16_000, 20_000, []), 16_000))).toEqual([]);
    const loud = synthVoice('hiss', 16_000, 20_000, [], { noise: 0.2 });
    expect(activityToIntervals(activityFromPcm(loud, 16_000))).toEqual([]);
  });

  it('does not take a loud burst of noise for speech, and does take a tone', () => {
    const samples = synthVoice('burst', 16_000, DURATION, SPEECH);
    addNoiseBurst(createRandom('burst'), samples, 16_000, 15_000, 19_000, 0.25);
    expectSamePhrases(activityToIntervals(activityFromPcm(samples, 16_000)), SPEECH, 20);

    const tone = synthVoice('tone', 16_000, 10_000, []);
    for (let i = 16_000 * 4; i < 16_000 * 6; i++)
      tone[i] = tone[i]! + 0.1 * Math.sin((2 * Math.PI * 1000 * i) / 16_000);
    expectSamePhrases(activityToIntervals(activityFromPcm(tone, 16_000)), [[4000, 6000]], 20);
  });

  it('does not depend on the volume: exactly for a power of two, nearly for any gain', () => {
    const samples = synthVoice('gain', 16_000, DURATION, SPEECH);
    const reference = activityFromPcm(samples, 16_000);
    // (Not a quarter: that much quieter, the ends of these phrases sink below the absolute gate.)
    for (const gain of [0.5, 2, 4]) {
      const scaled = activityFromPcm(
        samples.map((v) => v * gain),
        16_000,
      );
      expect(sameNumbers(scaled.frames, reference.frames)).toBe(true);
    }
    for (const gain of [0.3, 0.6, 1.7, 5.3]) {
      const scaled = activityFromPcm(
        samples.map((v) => v * gain),
        16_000,
      );
      expect(agreement(scaled.frames, reference.frames)).toBeGreaterThan(0.998);
    }
  });

  it('ignores sound below the gate however much it stands out', () => {
    const samples = synthVoice('faint', 16_000, DURATION, SPEECH, { level: 0.0004, noise: 0.000_005 });
    expect(activityToIntervals(activityFromPcm(samples, 16_000))).toEqual([]);
  });

  it('gives as many frames as whole windows fit', () => {
    // 16 kHz is averaged to 8 kHz: a hop of 80 and a window of 128 samples there.
    expect(activityFromPcm(new Float32Array(255), 16_000).frames.length).toBe(0);
    expect(activityFromPcm(new Float32Array(256), 16_000).frames.length).toBe(1);
    expect(activityFromPcm(new Float32Array(256 + 159), 16_000).frames.length).toBe(1);
    expect(activityFromPcm(new Float32Array(256 + 160), 16_000).frames.length).toBe(2);
    expect(activityFromPcm(new Float32Array(16_000 * 60), 16_000).frames.length).toBe(5999);
    expect(activityFromPcm(new Float32Array(0), 16_000).frames.length).toBe(0);
  });

  it('keeps time at a rate whose hop is not a whole number of samples', () => {
    // 44.1 kHz becomes 7350 Hz: 73.5 samples per frame.
    const map = activityFromPcm(synthVoice('odd', 44_100, 120_000, [[118_000, 119_000]]), 44_100);
    expect(map.frames.length).toBe(11_999);
    expectSamePhrases(activityToIntervals(map), [[118_000, 119_000]], 20);
  });

  it('reads samples that are not numbers as silence', () => {
    const samples = synthVoice('nan', 16_000, DURATION, SPEECH);
    const clean = activityFromPcm(samples, 16_000);
    const dirty = samples.slice();
    for (let i = 16_000 * 15; i < 16_000 * 15 + 2000; i++) dirty[i] = i % 3 === 0 ? Number.NaN : Infinity;
    const map = activityFromPcm(dirty, 16_000);
    expect(agreement(map.frames, clean.frames)).toBeGreaterThan(0.99);
    expectSamePhrases(activityToIntervals(map), SPEECH, 20);
  });

  it('accepts a nonsensical sample rate without failing', () => {
    for (const rate of [0, -1, Number.NaN, 4000, Infinity]) {
      expect(() => activityFromPcm(new Float32Array(4000), rate)).not.toThrow();
    }
    expect(createActivityDetector(Number.NaN).sampleRate).toBe(8000);
  });
});

describe('createActivityDetector', () => {
  const samples = synthVoice('stream', 16_000, DURATION, SPEECH);
  const whole = activityFromPcm(samples, 16_000);

  it('gives the same bits however the samples are cut into chunks (property)', () => {
    const random = createRandom('chunks');
    for (let trial = 0; trial < 12; trial++) {
      const detector = createActivityDetector(16_000);
      let at = 0;
      while (at < samples.length) {
        const size = random.chance(0.2) ? random.int(0, 3) : random.int(1, random.pick([7, 160, 1000, 50_000]));
        detector.push(samples.subarray(at, at + size));
        at += size;
      }
      expect(detector.frameCount).toBe(whole.frames.length);
      expect(sameNumbers(detector.snapshot().frames, whole.frames)).toBe(true);
    }
  });

  it('does the same at a rate that is averaged down by an odd factor', () => {
    const odd = synthVoice('odd-chunks', 44_100, 12_000, [[2000, 5000]]);
    const expected = activityFromPcm(odd, 44_100);
    const detector = createActivityDetector(44_100);
    for (let at = 0; at < odd.length; at += 997) detector.push(odd.subarray(at, at + 997));
    expect(sameNumbers(detector.snapshot().frames, expected.frames)).toBe(true);
  });

  it('can be asked for a snapshot at any time without changing what follows', () => {
    const detector = createActivityDetector(16_000);
    const half = samples.length >> 1;
    detector.push(samples.subarray(0, half));
    const early = detector.snapshot();
    expect(sameNumbers(detector.snapshot().frames, early.frames)).toBe(true);
    detector.push(samples.subarray(half));
    expect(sameNumbers(detector.snapshot().frames, whole.frames)).toBe(true);
    // What lies further back than the context was already final.
    const settled = early.frames.length - ACTIVITY_CONTEXT_MS / 10 - 40;
    expect(sameNumbers(early.frames.subarray(0, settled), whole.frames.subarray(0, settled))).toBe(true);
  });

  it('starts empty', () => {
    const detector = createActivityDetector(48_000);
    expect(detector.frameCount).toBe(0);
    expect(detector.sampleRate).toBe(48_000);
    expect(detector.snapshot().frames.length).toBe(0);
  });
});

describe('locality', () => {
  // Two minutes with a phrase every few seconds.
  const random = createRandom('locality');
  const phrases: Interval[] = [];
  for (let t = 800; t < 118_000;) {
    const length = random.int(40, 300) * 10;
    phrases.push([t, t + length]);
    t += length + random.int(40, 500) * 10;
  }
  const rate = 16_000;
  const samples = synthVoice('locality', rate, 120_000, phrases);
  const whole = activityFromPcm(samples, rate);
  /** Frames an edit can reach: the context of the floor, plus gap closing and the window. */
  const reach = ACTIVITY_CONTEXT_MS / 10 + 40;

  it('the map of the beginning of a file is the beginning of the map of the file', () => {
    for (const secondsIn of [20, 45, 90]) {
      const part = activityFromPcm(samples.subarray(0, secondsIn * rate), rate);
      const settled = part.frames.length - reach;
      expect(sameNumbers(part.frames.subarray(0, settled), whole.frames.subarray(0, settled))).toBe(true);
    }
  });

  it('a cut changes the map only next to the cut', () => {
    // Remove 50 s..70 s: a whole number of frames.
    const cut = new Float32Array(samples.length - 20 * rate);
    cut.set(samples.subarray(0, 50 * rate));
    cut.set(samples.subarray(70 * rate), 50 * rate);
    const map = activityFromPcm(cut, rate);
    expect(sameNumbers(map.frames.subarray(0, 5000 - reach), whole.frames.subarray(0, 5000 - reach))).toBe(true);
    expect(sameNumbers(map.frames.subarray(5000 + reach), whole.frames.subarray(7000 + reach))).toBe(true);
  });

  it('an insertion changes the map only next to the insertion', () => {
    const extra = synthVoice('inserted', rate, 15_000, [
      [2000, 6000],
      [9000, 13_000],
    ]);
    const longer = new Float32Array(samples.length + extra.length);
    longer.set(samples.subarray(0, 60 * rate));
    longer.set(extra, 60 * rate);
    longer.set(samples.subarray(60 * rate), 60 * rate + extra.length);
    const map = activityFromPcm(longer, rate);
    expect(sameNumbers(map.frames.subarray(0, 6000 - reach), whole.frames.subarray(0, 6000 - reach))).toBe(true);
    expect(sameNumbers(map.frames.subarray(7500 + reach), whole.frames.subarray(6000 + reach))).toBe(true);
  });
});

describe('determinism', () => {
  it('gives the same map for the same samples, run after run', () => {
    const samples = synthVoice('again', 22_050, 20_000, [[3000, 9000]]);
    expect(sameNumbers(activityFromPcm(samples, 22_050).frames, activityFromPcm(samples, 22_050).frames)).toBe(true);
  });

  it('has not changed: publisher and clients must run the very same rule', () => {
    // Samples made with whole-number arithmetic, the same on every engine. If this
    // fingerprint changes, the detector changed: raise ACTIVITY_DETECTOR_VERSION and
    // re-issue the reference maps.
    const phrases: Interval[] = [
      [500, 2300],
      [2450, 3000],
      [8000, 8090],
      [12_000, 17_500],
      [25_000, 25_400],
    ];
    const map16 = activityFromPcm(synthBuzz('golden', 16_000, 30_000, phrases), 16_000);
    const map44 = activityFromPcm(synthBuzz('golden', 44_100, 30_000, phrases), 44_100);
    expect(ACTIVITY_DETECTOR_VERSION).toBe(1);
    // The pause of 150 ms is closed; the buzz of 90 ms is on the edge of the shortest run that is kept.
    expect(activityToIntervals(map16)).toEqual([
      [500, 2990],
      [7990, 8090],
      [11_990, 17_500],
      [24_990, 25_400],
    ]);
    expect(activityToIntervals(map44)).toEqual([
      [490, 3000],
      [12_000, 17_500],
      [25_000, 25_390],
    ]);
    expect([fingerprint(map16.frames), fingerprint(map44.frames)]).toEqual(['bcd8806c', '79c59627']);
  });
});

describe('decideActivity', () => {
  /** Levels in log2 units: -20 is quiet (about -60 dB), -8 is loud. Flatness 0.1 unless given. */
  const decide = (levels: number[], flat?: number[]) =>
    Array.from(
      decideActivity(
        Float32Array.from(levels),
        Float32Array.from(flat ?? levels.map(() => Math.log2(0.1))),
        levels.length,
      ),
    ).join('');
  const quiet = (n: number) => new Array<number>(n).fill(-18);
  const loud = (n: number) => new Array<number>(n).fill(-8);

  it('marks what stands out from the floor', () => {
    expect(decide([...quiet(30), ...loud(20), ...quiet(30)])).toBe('0'.repeat(30) + '1'.repeat(20) + '0'.repeat(30));
  });

  it('needs the full margin above the floor', () => {
    // 9 dB is 2.99 log2 units.
    const nearly = new Array<number>(20).fill(-18 + 2.9);
    const enough = new Array<number>(20).fill(-18 + 3.1);
    expect(decide([...quiet(30), ...nearly, ...quiet(30)])).toBe('0'.repeat(80));
    expect(decide([...quiet(30), ...enough, ...quiet(30)])).toContain('1'.repeat(20));
  });

  it('does not mark a level that is loud everywhere', () => {
    expect(decide(loud(200))).toBe('0'.repeat(200));
  });

  it('does not mark noise-like frames', () => {
    const levels = [...quiet(30), ...loud(20), ...quiet(30)];
    const flat = levels.map((level) => (level > -10 ? Math.log2(0.5) : Math.log2(0.1)));
    expect(decide(levels, flat)).toBe('0'.repeat(80));
  });

  it('drops single frames, closes short gaps and drops short runs, in that order', () => {
    // A lone frame; then two runs of 60 ms with a gap of 100 ms: one run of 220 ms; then a run of 90 ms alone.
    const levels = [
      ...quiet(30),
      ...loud(1),
      ...quiet(30),
      ...loud(6),
      ...quiet(10),
      ...loud(6),
      ...quiet(30),
      ...loud(9),
      ...quiet(30),
    ];
    expect(decide(levels)).toBe('0'.repeat(61) + '1'.repeat(22) + '0'.repeat(69));
  });

  it('keeps a gap longer than 200 ms and silence at either end', () => {
    const levels = [...quiet(5), ...loud(15), ...quiet(21), ...loud(15), ...quiet(5)];
    expect(decide(levels)).toBe('0'.repeat(5) + '1'.repeat(15) + '0'.repeat(21) + '1'.repeat(15) + '0'.repeat(5));
  });

  it('is empty for no frames', () => {
    expect(decideActivity(new Float32Array(0), new Float32Array(0), 0).length).toBe(0);
  });
});
