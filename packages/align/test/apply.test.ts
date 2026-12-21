import { describe, expect, it } from 'vitest';
import {
  alignBand,
  alignPiecewise,
  applyAlignment,
  toLocalTime,
  toReferenceTime,
  type AlignmentSegment,
  type Interval,
} from '../src/index';
import {
  compose,
  createRandom,
  minutes,
  randomDialogue,
  seconds,
  shifted,
  withInsertion,
  withRemoval,
} from './support/synth';
import { asMap, makeFiller } from './support/trials';

interface TestCue {
  readonly start: number;
  readonly end: number;
  readonly text: { readonly zh: string };
  readonly flags?: readonly string[];
}
const cue = (start: number, end: number, zh = '好久不见。'): TestCue => ({ start, end, text: { zh } });

/** 0-60 s at +5 s; 60-80 s cut out; from 80 s at -15 s; so 60 s and 80 s of the reference meet at 65 s. */
const removal: AlignmentSegment[] = [
  { refStartMs: 0, refEndMs: 60_000, offsetMs: 5000, matched: 1 },
  { refStartMs: 60_000, refEndMs: 80_000, offsetMs: null, matched: null },
  { refStartMs: 80_000, refEndMs: 200_000, offsetMs: -15_000, matched: 1 },
];
/** 0-60 s as it is; then 30 s of something else; from 60 s at +30 s. */
const insertion: AlignmentSegment[] = [
  { refStartMs: 0, refEndMs: 60_000, offsetMs: 0, matched: 1 },
  { refStartMs: 60_000, refEndMs: 200_000, offsetMs: 30_000, matched: 1 },
];
const single = (offsetMs: number): AlignmentSegment[] => [{ refStartMs: 0, refEndMs: 200_000, offsetMs, matched: 1 }];

describe('applyAlignment', () => {
  it('shifts every cue by the offset and keeps the rest of the cue', () => {
    const cues: TestCue[] = [
      { start: 1000, end: 3000, text: { zh: '外面雨很大。' }, flags: ['unclear'] },
      cue(4000, 6000, '先进来吧。'),
    ];
    const { cues: moved, dropped } = applyAlignment(cues, single(12_340));
    expect(moved).toEqual([
      { start: 13_340, end: 15_340, text: { zh: '外面雨很大。' }, flags: ['unclear'] },
      { start: 16_340, end: 18_340, text: { zh: '先进来吧。' } },
    ]);
    expect(dropped).toBe(0);
    // Copies: the input is untouched.
    expect(cues[0]!.start).toBe(1000);
    expect(moved[0]).not.toBe(cues[0]);
  });

  it('drops cues of a removed stretch and moves the rest with their own segment', () => {
    const { cues, dropped } = applyAlignment(
      [cue(10_000, 12_000), cue(61_000, 63_000), cue(70_000, 79_000), cue(90_000, 92_000)],
      removal,
    );
    expect(cues.map((c) => [c.start, c.end])).toEqual([
      [15_000, 17_000],
      [75_000, 77_000],
    ]);
    expect(dropped).toBe(2);
  });

  it('gives a cue that straddles a boundary to the segment that holds most of it, and cuts it there', () => {
    // Mostly before the cut: kept, and ended where the film jumps.
    const before = applyAlignment([cue(57_000, 61_000)], removal).cues;
    expect(before.map((c) => [c.start, c.end])).toEqual([[62_000, 65_000]]);
    // Mostly inside the cut: gone.
    expect(applyAlignment([cue(59_000, 64_000)], removal)).toEqual({ cues: [], dropped: 1 });
    // Mostly after the cut: starts where the film goes on.
    const after = applyAlignment([cue(78_000, 83_000)], removal).cues;
    expect(after.map((c) => [c.start, c.end])).toEqual([[65_000, 68_000]]);
    // Across an insertion: it stays on its side and does not run into the inserted material.
    const first = applyAlignment([cue(58_000, 61_000)], insertion).cues;
    expect(first.map((c) => [c.start, c.end])).toEqual([[58_000, 60_000]]);
    const second = applyAlignment([cue(59_500, 62_000)], insertion).cues;
    expect(second.map((c) => [c.start, c.end])).toEqual([[90_000, 92_000]]);
  });

  it('breaks a tie towards the earlier segment', () => {
    const tie = applyAlignment([cue(59_000, 61_000)], insertion).cues;
    expect(tie.map((c) => [c.start, c.end])).toEqual([[59_000, 60_000]]);
  });

  it('drops what falls before the start of the file and cuts what straddles it', () => {
    const { cues, dropped } = applyAlignment(
      [cue(1000, 3000), cue(9000, 11_000), cue(12_000, 14_000)],
      single(-10_000),
    );
    expect(cues.map((c) => [c.start, c.end])).toEqual([
      [0, 1000],
      [2000, 4000],
    ]);
    expect(dropped).toBe(1);
  });

  it('cuts at the end of the file when its length is given', () => {
    const cues = [cue(1000, 3000), cue(9000, 11_000), cue(20_000, 22_000)];
    const { cues: moved, dropped } = applyAlignment(cues, single(5000), { durationMs: 15_000 });
    expect(moved.map((c) => [c.start, c.end])).toEqual([
      [6000, 8000],
      [14_000, 15_000],
    ]);
    expect(dropped).toBe(1);
    expect(applyAlignment(cues, single(5000), { durationMs: Number.NaN }).dropped).toBe(0);
  });

  it('drops a cue that keeps too little after cutting', () => {
    // 50 ms would remain at the start of the file.
    expect(applyAlignment([cue(8000, 10_050)], single(-10_000)).dropped).toBe(1);
    expect(applyAlignment([cue(8000, 10_050)], single(-10_000), { minCueMs: 20 }).cues).toHaveLength(1);
    // A cue that was short to begin with is not dropped for being short.
    expect(applyAlignment([cue(20_000, 20_040)], single(-10_000)).cues).toHaveLength(1);
  });

  it('moves cues beyond the end of the reference with the last segment', () => {
    const { cues } = applyAlignment([cue(199_000, 203_000), cue(210_000, 212_000)], removal);
    expect(cues.map((c) => [c.start, c.end])).toEqual([
      [184_000, 188_000],
      [195_000, 197_000],
    ]);
  });

  it('returns copies unchanged when there are no segments, and drops cues that are not cues', () => {
    const cues = [cue(1000, 2000)];
    const result = applyAlignment(cues, []);
    expect(result).toEqual({ cues, dropped: 0 });
    expect(result.cues[0]).not.toBe(cues[0]);
    expect(applyAlignment([cue(5, 5), cue(9, 3), cue(Number.NaN, 4)], single(0))).toEqual({ cues: [], dropped: 3 });
  });

  it('gives sorted cues that keep their order and never overlap more than they did (property)', () => {
    const random = createRandom('cues');
    for (let trial = 0; trial < 60; trial++) {
      // Random segments that keep the order of the film.
      const segments: AlignmentSegment[] = [];
      let at = 0;
      let offset = random.int(-30, 120) * 1000;
      const count = random.int(1, 5);
      for (let i = 0; i < count; i++) {
        const length = random.int(20, 400) * 1000;
        if (i > 0 && random.chance(0.5)) {
          // A removal: the offset drops by its length.
          const removed = random.int(5, 60) * 1000;
          segments.push({ refStartMs: at, refEndMs: at + removed, offsetMs: null, matched: null });
          at += removed;
          offset -= removed;
        } else if (i > 0) {
          offset += random.int(5, 60) * 1000;
        }
        segments.push({ refStartMs: at, refEndMs: at + length, offsetMs: offset, matched: 1 });
        at += length;
      }
      // Cues in order, not overlapping.
      const cues: TestCue[] = [];
      for (let t = random.int(0, 3000); t < at + 5000;) {
        const length = random.int(300, 6000);
        cues.push(cue(t, t + length));
        t += length + random.int(0, 4000);
      }
      const { cues: moved, dropped } = applyAlignment(cues, segments);
      expect(moved.length + dropped).toBe(cues.length);
      for (let i = 0; i < moved.length; i++) {
        expect(moved[i]!.start).toBeGreaterThanOrEqual(0);
        expect(moved[i]!.end).toBeGreaterThan(moved[i]!.start);
        if (i > 0) expect(moved[i]!.start).toBeGreaterThanOrEqual(moved[i - 1]!.end);
      }
    }
  });
});

describe('toLocalTime and toReferenceTime', () => {
  it('map a moment through its segment', () => {
    expect(toLocalTime(removal, 10_000)).toBe(15_000);
    expect(toLocalTime(removal, 59_999)).toBe(64_999);
    expect(toLocalTime(removal, 60_000)).toBeNull();
    expect(toLocalTime(removal, 79_999)).toBeNull();
    expect(toLocalTime(removal, 80_000)).toBe(65_000);
    expect(toReferenceTime(removal, 15_000)).toBe(10_000);
    expect(toReferenceTime(removal, 64_999)).toBe(59_999);
    expect(toReferenceTime(removal, 65_000)).toBe(80_000);
  });

  it('know inserted material: no moment of the reference plays there', () => {
    expect(toReferenceTime(insertion, 59_999)).toBe(59_999);
    expect(toReferenceTime(insertion, 60_000)).toBeNull();
    expect(toReferenceTime(insertion, 89_999)).toBeNull();
    expect(toReferenceTime(insertion, 90_000)).toBe(60_000);
    expect(toLocalTime(insertion, 60_000)).toBe(90_000);
  });

  it('carry on before the first and after the last segment', () => {
    expect(toLocalTime(single(5000), -2000)).toBe(3000);
    expect(toLocalTime(single(5000), 900_000)).toBe(905_000);
    expect(toLocalTime(single(-5000), 1000)).toBe(-4000);
    expect(toReferenceTime(single(5000), 1000)).toBe(-4000);
    expect(toReferenceTime(removal, 999_000)).toBe(1_014_000);
  });

  it('have no answer without segments', () => {
    expect(toLocalTime([], 1000)).toBeNull();
    expect(toReferenceTime([], 1000)).toBeNull();
  });

  it('undo each other wherever the film is present (property)', () => {
    const random = createRandom('inverse');
    for (const segments of [removal, insertion, single(-7000)]) {
      for (let i = 0; i < 300; i++) {
        const reference = random.int(0, 199_999);
        const local = toLocalTime(segments, reference);
        if (local !== null) expect(toReferenceTime(segments, local)).toBe(reference);
        const back = toReferenceTime(segments, reference);
        if (back !== null) expect(toLocalTime(segments, back)).toBe(reference);
      }
    }
  });
});

describe('alignBand', () => {
  const band: Interval[] = [
    [10_000, 20_000],
    [55_000, 62_000],
    [70_000, 85_000],
    [150_000, 160_000],
  ];

  it('moves intervals, dividing those that reach across a boundary', () => {
    expect(alignBand(band, removal)).toEqual([
      [15_000, 25_000],
      // 55-60 s before the cut and 80-85 s after it meet at 65 s and join.
      [60_000, 70_000],
      [135_000, 145_000],
    ]);
    expect(alignBand(band, insertion)).toEqual([
      [10_000, 20_000],
      [55_000, 60_000],
      [90_000, 92_000],
      [100_000, 115_000],
      [180_000, 190_000],
    ]);
  });

  it('cuts at both ends of the file', () => {
    expect(alignBand(band, single(-15_000), { durationMs: 140_000 })).toEqual([
      [0, 5000],
      [40_000, 47_000],
      [55_000, 70_000],
      [135_000, 140_000],
    ]);
  });

  it('is sorted and free of overlaps for unsorted, overlapping input', () => {
    const messy: Interval[] = [
      [70_000, 85_000],
      [10_000, 20_000],
      [15_000, 30_000],
      [5, 5],
      [Number.NaN, 9],
    ];
    expect(alignBand(messy, single(1000))).toEqual([
      [11_000, 31_000],
      [71_000, 86_000],
    ]);
  });

  it('returns a copy unchanged without segments', () => {
    expect(alignBand(band, [])).toEqual(band);
    expect(alignBand(band, [])).not.toBe(band);
  });
});

describe('from maps to cues', () => {
  it('puts every line of a re-cut film where it is spoken', () => {
    const random = createRandom('end-to-end');
    const reference = randomDialogue(random, { frames: minutes(50), density: 0.18 });
    // One cue per phrase of the reference.
    const cues: TestCue[] = [];
    for (let i = 0, start = -1; i <= reference.length; i++) {
      const active = i < reference.length && reference[i];
      if (active && start < 0) start = i;
      if (!active && start >= 0) {
        cues.push(cue(start * 10, i * 10));
        start = -1;
      }
    }
    const cut = compose(
      compose(withRemoval(reference, minutes(30), minutes(32)), (frames) =>
        withInsertion(frames, minutes(8), makeFiller(random, 40, 40)),
      ),
      (frames) => shifted(frames, seconds(9)),
    );
    const { segments } = alignPiecewise(asMap(reference), asMap(cut.frames));
    const { cues: moved, dropped } = applyAlignment(cues, segments, { durationMs: cut.frames.length * 10 });
    // Every line that was kept lies on speech of the local file, start to end.
    for (const line of moved) {
      expect(cut.frames.subarray(line.start / 10, line.end / 10).every((frame) => frame === 1)).toBe(true);
    }
    // What was dropped is what was cut out: about two minutes in fifty.
    const removedCues = cues.filter((line) => line.start >= minutes(30) * 10 && line.end <= minutes(32) * 10).length;
    expect(Math.abs(dropped - removedCues)).toBeLessThanOrEqual(1);
    expect(moved.length).toBeGreaterThan(cues.length * 0.9);
  });
});
