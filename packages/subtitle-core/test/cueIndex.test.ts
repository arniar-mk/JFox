import { describe, expect, it } from 'vitest';
import { createCueIndex, toMediaTime, toSubtitleTime, type Cue } from '../src/index';

const cue = (start: number, end: number, zh = `${start}`): Cue => ({ start, end, text: { zh } });

// 1000-2000, 2000-3000 (touching), gap, 5000-6000, gap, 9000-9500
const cues = [cue(1000, 2000), cue(2000, 3000), cue(5000, 6000), cue(9000, 9500)];
const index = createCueIndex(cues);

describe('createCueIndex', () => {
  it('keeps an already sorted list as is and reports its length', () => {
    expect(index.cues).toBe(cues);
    expect(index.length).toBe(4);
  });

  it('sorts unsorted input without touching the original', () => {
    const shuffled = [cue(5000, 6000), cue(1000, 2000), cue(1000, 1500)];
    const sorted = createCueIndex(shuffled);
    expect(sorted.cues.map((c) => [c.start, c.end])).toEqual([
      [1000, 1500],
      [1000, 2000],
      [5000, 6000],
    ]);
    expect(shuffled[0]!.start).toBe(5000);
  });

  it('handles an empty list', () => {
    const empty = createCueIndex([]);
    expect(empty.indexAt(0)).toBe(-1);
    expect(empty.at(0)).toBeUndefined();
    expect(empty.nextIndex(0)).toBe(-1);
    expect(empty.previousIndex(0)).toBe(-1);
    expect(empty.nearestIndex(0)).toBe(-1);
    expect(empty.range(0, 1000)).toEqual([]);
  });
});

describe('indexAt', () => {
  it('treats start as inclusive and end as exclusive', () => {
    expect(index.indexAt(1000)).toBe(0);
    expect(index.indexAt(1999)).toBe(0);
    expect(index.indexAt(2000)).toBe(1);
    expect(index.indexAt(3000)).toBe(-1);
  });

  it('returns -1 in a gap, before the first cue and after the last', () => {
    expect(index.indexAt(4000)).toBe(-1);
    expect(index.indexAt(0)).toBe(-1);
    expect(index.indexAt(9500)).toBe(-1);
    expect(index.indexAt(1e9)).toBe(-1);
  });

  it('returns -1 for negative and non-finite times', () => {
    expect(index.indexAt(-1)).toBe(-1);
    expect(index.indexAt(Number.NaN)).toBe(-1);
    expect(index.indexAt(Infinity)).toBe(-1);
    expect(index.at(-500)).toBeUndefined();
  });

  it('prefers the cue that started last when cues overlap', () => {
    const overlapping = createCueIndex([cue(0, 10_000, 'long'), cue(2000, 3000, 'short'), cue(4000, 5000, 'later')]);
    expect(overlapping.at(2500)?.text.zh).toBe('short');
    expect(overlapping.at(3500)?.text.zh).toBe('long');
    expect(overlapping.at(4500)?.text.zh).toBe('later');
    expect(overlapping.at(9000)?.text.zh).toBe('long');
    expect(overlapping.at(10_000)).toBeUndefined();
  });

  it('never returns a cue without duration', () => {
    const odd = createCueIndex([cue(1000, 1000), cue(2000, 1500)]);
    expect(odd.indexAt(1000)).toBe(-1);
    expect(odd.indexAt(1700)).toBe(-1);
  });

  it('agrees with a linear scan on a long list', () => {
    const many: Cue[] = [];
    for (let i = 0, t = 0; i < 500; i++) {
      const start = t + ((i * 37) % 900);
      const end = start + 400 + ((i * 53) % 2600);
      many.push(cue(start, end));
      t = end + (i % 7 === 0 ? 0 : (i * 11) % 4000);
    }
    const big = createCueIndex(many);
    for (let t = -500; t < many[many.length - 1]!.end + 500; t += 173) {
      let expected = -1;
      many.forEach((c, i) => {
        if (t >= c.start && t < c.end) expected = i;
      });
      expect(big.indexAt(t)).toBe(expected);
    }
  });
});

describe('nextIndex', () => {
  it('finds the first cue starting strictly after the time', () => {
    expect(index.nextIndex(0)).toBe(0);
    expect(index.nextIndex(1000)).toBe(1);
    expect(index.nextIndex(1500)).toBe(1);
    expect(index.nextIndex(4000)).toBe(2);
    expect(index.next(6000)?.start).toBe(9000);
  });

  it('returns the first cue for negative times and -1 after the last start', () => {
    expect(index.nextIndex(-10_000)).toBe(0);
    expect(index.nextIndex(9000)).toBe(-1);
    expect(index.next(9200)).toBeUndefined();
    expect(index.nextIndex(Number.NaN)).toBe(-1);
  });
});

describe('previousIndex', () => {
  it('returns the current cue when called inside it without grace', () => {
    expect(index.previousIndex(1500)).toBe(0);
    expect(index.previousIndex(5600)).toBe(2);
  });

  it('never returns a cue that starts exactly at the time', () => {
    expect(index.previousIndex(2000)).toBe(0);
    expect(index.previousIndex(1000)).toBe(-1);
  });

  it('returns the cue before a gap', () => {
    expect(index.previousIndex(4000)).toBe(1);
    expect(index.previous(8000)?.start).toBe(5000);
  });

  it('steps back over the current cue when it started within the grace', () => {
    expect(index.previousIndex(5300, 600)).toBe(1);
    expect(index.previousIndex(5700, 600)).toBe(2);
  });

  it('returns -1 before the first cue and for negative times', () => {
    expect(index.previousIndex(500)).toBe(-1);
    expect(index.previousIndex(-1)).toBe(-1);
    expect(index.previous(Number.NaN)).toBeUndefined();
  });

  it('returns the last cue for times past the end', () => {
    expect(index.previousIndex(1e9)).toBe(3);
  });
});

describe('nearestIndex', () => {
  it('returns the active cue first', () => {
    expect(index.nearestIndex(5500)).toBe(2);
  });

  it('picks the closer neighbour in a gap', () => {
    expect(index.nearestIndex(3500)).toBe(1);
    expect(index.nearestIndex(4700)).toBe(2);
    expect(index.nearestIndex(0)).toBe(0);
    expect(index.nearestIndex(20_000)).toBe(3);
  });

  it('respects the tolerance', () => {
    expect(index.nearestIndex(4000, 500)).toBe(-1);
    expect(index.nearestIndex(4700, 500)).toBe(2);
    expect(index.nearestIndex(3400, 500)).toBe(1);
  });
});

describe('range', () => {
  it('returns the indices of the cues overlapping a window', () => {
    expect(index.range(0, 20_000)).toEqual([0, 1, 2, 3]);
    expect(index.range(1500, 5500)).toEqual([0, 1, 2]);
    expect(index.range(2000, 5000)).toEqual([1]);
    expect(index.range(3000, 5000)).toEqual([]);
  });

  it('is empty for an inverted or empty window', () => {
    expect(index.range(5000, 5000)).toEqual([]);
    expect(index.range(6000, 1000)).toEqual([]);
    expect(index.range(Number.NaN, 1000)).toEqual([]);
  });

  it('leaves out short cues that ended before the window when a long cue spans it', () => {
    // A song or sign cue that lasts minutes, with ordinary lines inside it.
    const long = createCueIndex([cue(0, 100_000), cue(10, 20), cue(30, 40), cue(200_000, 200_010)]);
    expect(long.range(50_000, 60_000)).toEqual([0]);
    expect(long.range(15, 35)).toEqual([0, 1, 2]);
    expect(long.range(100_000, 200_000)).toEqual([]);
    expect(long.range(99_999, 200_001)).toEqual([0, 3]);
  });

  it('agrees with a linear scan on overlapping cues', () => {
    const many: Cue[] = [];
    for (let i = 0; i < 60; i++) many.push(cue(i * 700, i * 700 + 300 + ((i * 7919) % 9) * 900));
    const dense = createCueIndex(many);
    for (const [from, to] of [
      [0, 500],
      [4100, 4200],
      [9000, 30_000],
      [41_000, 41_001],
      [60_000, 90_000],
    ] as const) {
      const expected = dense.cues.flatMap((c, i) => (c.start < to && c.end > from ? [i] : []));
      expect(dense.range(from, to)).toEqual(expected);
    }
  });
});

describe('time conversion', () => {
  it('subtracts the offset going to subtitle time and adds it coming back', () => {
    expect(toSubtitleTime(10_000, 2400)).toBe(7600);
    expect(toMediaTime(7600, 2400)).toBe(10_000);
    expect(toSubtitleTime(10_000)).toBe(10_000);
    expect(toSubtitleTime(10_000, -500)).toBe(10_500);
  });

  it('may go negative, where no cue is active', () => {
    const t = toSubtitleTime(1200, 2400);
    expect(t).toBe(-1200);
    expect(index.indexAt(t)).toBe(-1);
    expect(index.nextIndex(t)).toBe(0);
  });

  it('shifts which cue is active', () => {
    expect(index.indexAt(toSubtitleTime(3200, 0))).toBe(-1);
    expect(index.indexAt(toSubtitleTime(3200, 400))).toBe(1);
  });
});
