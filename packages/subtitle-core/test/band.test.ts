import { describe, expect, it } from 'vitest';
import {
  bandRuns,
  binBand,
  deriveBand,
  dialogueShare,
  intervalAt,
  normalizeIntervals,
  type Cue,
  type Interval,
} from '../src/index';

const cue = (start: number, end: number): Cue => ({ start, end, text: { zh: 'x' } });

describe('normalizeIntervals', () => {
  it('sorts and merges overlapping and touching intervals', () => {
    expect(
      normalizeIntervals([
        [5000, 6000],
        [0, 1000],
        [900, 2000],
        [2000, 2500],
      ]),
    ).toEqual([
      [0, 2500],
      [5000, 6000],
    ]);
  });

  it('joins intervals closer than the merge gap', () => {
    const band: Interval[] = [
      [0, 1000],
      [1400, 2000],
      [4000, 5000],
    ];
    expect(normalizeIntervals(band, { mergeGapMs: 500 })).toEqual([
      [0, 2000],
      [4000, 5000],
    ]);
    expect(normalizeIntervals(band, { mergeGapMs: 399 })).toEqual(band);
  });

  it('clamps to the duration and drops what falls outside', () => {
    expect(
      normalizeIntervals(
        [
          [-500, 300],
          [900, 1500],
          [2000, 3000],
        ],
        { durationMs: 1000 },
      ),
    ).toEqual([
      [0, 300],
      [900, 1000],
    ]);
  });

  it('drops empty, inverted and non-finite intervals', () => {
    expect(
      normalizeIntervals([
        [100, 100],
        [300, 200],
        [Number.NaN, 5],
        [0, 50],
      ]),
    ).toEqual([[0, 50]]);
  });

  it('does not mutate its input', () => {
    const input: Interval[] = [
      [10, 20],
      [0, 15],
    ];
    normalizeIntervals(input);
    expect(input).toEqual([
      [10, 20],
      [0, 15],
    ]);
  });
});

describe('deriveBand', () => {
  const cues = [cue(1000, 3000), cue(3600, 5000), cue(5000, 6000), cue(9000, 10_000)];

  it('merges pauses shorter than one second by default', () => {
    expect(deriveBand(cues)).toEqual([
      [1000, 6000],
      [9000, 10_000],
    ]);
  });

  it('honours a custom merge gap', () => {
    expect(deriveBand(cues, { mergeGapMs: 0 })).toEqual([
      [1000, 3000],
      [3600, 6000],
      [9000, 10_000],
    ]);
    expect(deriveBand(cues, { mergeGapMs: 3000 })).toEqual([[1000, 10_000]]);
  });

  it('accepts unsorted cues and clamps to the duration', () => {
    expect(deriveBand([cue(9000, 12_000), cue(1000, 2000)], { durationMs: 10_000 })).toEqual([
      [1000, 2000],
      [9000, 10_000],
    ]);
  });

  it('returns an empty band for no cues', () => {
    expect(deriveBand([])).toEqual([]);
  });
});

describe('dialogueShare', () => {
  it('is the covered fraction of the runtime', () => {
    expect(
      dialogueShare(
        [
          [0, 1000],
          [5000, 6000],
        ],
        10_000,
      ),
    ).toBeCloseTo(0.2);
  });

  it('counts overlapping intervals once and ignores what lies past the end', () => {
    expect(
      dialogueShare(
        [
          [0, 3000],
          [2000, 4000],
          [9000, 20_000],
        ],
        10_000,
      ),
    ).toBeCloseTo(0.5);
  });

  it('is zero for an empty band or a missing duration', () => {
    expect(dialogueShare([], 10_000)).toBe(0);
    expect(dialogueShare([[0, 10]], 0)).toBe(0);
    expect(dialogueShare([[0, 10]], Number.NaN)).toBe(0);
  });
});

describe('intervalAt', () => {
  const band: Interval[] = [
    [1000, 2000],
    [5000, 6000],
    [6000, 7000],
  ];
  it('finds the interval containing a time', () => {
    expect(intervalAt(band, 1000)).toBe(0);
    expect(intervalAt(band, 1999)).toBe(0);
    expect(intervalAt(band, 6000)).toBe(2);
  });
  it('returns -1 in silence', () => {
    expect(intervalAt(band, 0)).toBe(-1);
    expect(intervalAt(band, 2000)).toBe(-1);
    expect(intervalAt(band, 9000)).toBe(-1);
    expect(intervalAt([], 0)).toBe(-1);
  });
});

describe('binBand', () => {
  it('reports the covered fraction of each bin', () => {
    expect(
      binBand(
        [
          [0, 500],
          [2000, 4000],
        ],
        4000,
        4,
      ),
    ).toEqual([0.5, 0, 1, 1]);
  });

  it('spreads an interval across the bins it spans', () => {
    const bins = binBand([[500, 2500]], 4000, 4);
    expect(bins[0]).toBeCloseTo(0.5);
    expect(bins[1]).toBeCloseTo(1);
    expect(bins[2]).toBeCloseTo(0.5);
    expect(bins[3]).toBe(0);
  });

  it('adds up several intervals inside one bin', () => {
    expect(
      binBand(
        [
          [0, 100],
          [200, 300],
          [900, 1000],
        ],
        2000,
        2,
      )[0],
    ).toBeCloseTo(0.3);
  });

  it('preserves the total share', () => {
    const band: Interval[] = [
      [120, 870],
      [1500, 4200],
      [7000, 7100],
    ];
    const bins = binBand(band, 9000, 37);
    const share = bins.reduce((a, b) => a + b, 0) / bins.length;
    expect(share).toBeCloseTo(dialogueShare(band, 9000));
  });

  it('returns zeros for a bad width or duration', () => {
    expect(binBand([[0, 10]], 100, 0)).toEqual([]);
    expect(binBand([[0, 10]], 0, 3)).toEqual([0, 0, 0]);
    expect(binBand([[0, 10]], 100, 2.9)).toHaveLength(2);
  });
});

describe('bandRuns', () => {
  it('rounds intervals to whole pixels', () => {
    expect(bandRuns([[1000, 2000]], 10_000, 100)).toEqual([{ x: 10, width: 10 }]);
    expect(bandRuns([[1040, 1960]], 10_000, 100)).toEqual([{ x: 10, width: 10 }]);
    expect(bandRuns([[1060, 1940]], 10_000, 100)).toEqual([{ x: 11, width: 8 }]);
  });

  it('gives every interval at least the minimum width', () => {
    expect(bandRuns([[5000, 5001]], 10_000, 100)).toEqual([{ x: 50, width: 1 }]);
    expect(bandRuns([[5000, 5001]], 10_000, 100, { minRunPx: 3 })).toEqual([{ x: 50, width: 3 }]);
  });

  it('joins runs that touch after rounding and keeps the others apart', () => {
    expect(
      bandRuns(
        [
          [1000, 1010],
          [1020, 1030],
          [5000, 5100],
        ],
        10_000,
        100,
      ),
    ).toEqual([
      { x: 10, width: 1 },
      { x: 50, width: 1 },
    ]);
    expect(
      bandRuns(
        [
          [1000, 1990],
          [2010, 3000],
        ],
        10_000,
        100,
      ),
    ).toEqual([{ x: 10, width: 20 }]);
    expect(
      bandRuns(
        [
          [1000, 1100],
          [1300, 1400],
        ],
        10_000,
        100,
      ),
    ).toEqual([
      { x: 10, width: 1 },
      { x: 13, width: 1 },
    ]);
  });

  it('does not inflate the drawn share of a band of long intervals', () => {
    const band: Interval[] = [];
    for (let t = 30_000; t < 7_000_000; t += 400_000) band.push([t, t + 90_000 + (t % 70_000)]);
    const drawn = bandRuns(band, 7_080_000, 640).reduce((sum, run) => sum + run.width, 0) / 640;
    expect(Math.abs(drawn - dialogueShare(band, 7_080_000))).toBeLessThan(0.02);
  });

  it('never leaves the strip', () => {
    expect(bandRuns([[9990, 10_000]], 10_000, 100, { minRunPx: 4 })).toEqual([{ x: 96, width: 4 }]);
    expect(bandRuns([[0, 50_000]], 10_000, 100)).toEqual([{ x: 0, width: 100 }]);
    const runs = bandRuns(
      [
        [0, 10],
        [9_995, 10_000],
      ],
      10_000,
      7,
      { minRunPx: 20 },
    );
    expect(runs).toEqual([{ x: 0, width: 7 }]);
  });

  it('stays sorted and non-overlapping on a dense band', () => {
    const band: Interval[] = [];
    for (let t = 0; t < 7_080_000; t += 61_000) band.push([t, t + 4000 + (t % 23_000)]);
    const runs = bandRuns(band, 7_080_000, 212);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]!.x).toBeGreaterThan(runs[i - 1]!.x + runs[i - 1]!.width);
    }
    const last = runs[runs.length - 1]!;
    expect(last.x + last.width).toBeLessThanOrEqual(212);
  });

  it('returns nothing without a width or duration', () => {
    expect(bandRuns([[0, 10]], 100, 0)).toEqual([]);
    expect(bandRuns([[0, 10]], 0, 100)).toEqual([]);
    expect(bandRuns([], 100, 100)).toEqual([]);
  });
});

describe('bandRuns with a merge gap', () => {
  it('fuses runs that sit closer than the gap, in pixels', () => {
    const band: Interval[] = [
      [1000, 1100],
      [1300, 1400],
      [1700, 1800],
      [5000, 5200],
    ];
    expect(bandRuns(band, 10_000, 100)).toEqual([
      { x: 10, width: 1 },
      { x: 13, width: 1 },
      { x: 17, width: 1 },
      { x: 50, width: 2 },
    ]);
    expect(bandRuns(band, 10_000, 100, { mergeGapPx: 2 })).toEqual([
      { x: 10, width: 4 },
      { x: 17, width: 1 },
      { x: 50, width: 2 },
    ]);
    expect(bandRuns(band, 10_000, 100, { mergeGapPx: 3 })).toEqual([
      { x: 10, width: 8 },
      { x: 50, width: 2 },
    ]);
  });

  it('changes nothing at zero and ignores a negative gap', () => {
    const band: Interval[] = [
      [1000, 1100],
      [1300, 1400],
    ];
    const plain = bandRuns(band, 10_000, 100);
    expect(bandRuns(band, 10_000, 100, { mergeGapPx: 0 })).toEqual(plain);
    expect(bandRuns(band, 10_000, 100, { mergeGapPx: -4 })).toEqual(plain);
  });

  it('turns a dotted rule into marks of mixed length', () => {
    // A film's worth of short conversations (about 25 s) with 30 to 160 s of silence between them.
    const band: Interval[] = [];
    let t = 90_000;
    for (let c = 0; t < 6_900_000; c++) {
      band.push([t, t + 20_000 + ((c * 13) % 4) * 4000]);
      t += 32_000 + 30_000 + ((c * 37) % 14) * 10_000;
    }
    const dotted = bandRuns(band, 7_080_000, 640, { minRunPx: 2 });
    const merged = bandRuns(band, 7_080_000, 640, { minRunPx: 2, mergeGapPx: 5 });
    expect(dotted.length).toBe(band.length);
    expect(dotted.every((run) => run.width === 2 || run.width === 3)).toBe(true);
    expect(merged.length).toBeLessThan(dotted.length * 0.8);
    expect(new Set(merged.map((run) => run.width)).size).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < merged.length; i++) {
      expect(merged[i]!.x - (merged[i - 1]!.x + merged[i - 1]!.width)).toBeGreaterThan(5);
    }
    // Merging only ever joins neighbours: the strip still starts and ends where it did.
    expect(merged[0]!.x).toBe(dotted[0]!.x);
    const end = (runs: typeof merged) => runs[runs.length - 1]!.x + runs[runs.length - 1]!.width;
    expect(end(merged)).toBe(end(dotted));
  });
});
