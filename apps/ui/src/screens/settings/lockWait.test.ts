import { describe, expect, it } from 'vitest';
import { untilNextChange, waitAmount, waitUntil } from './lockWait';

describe('the wait after too many wrong passcodes', () => {
  it('is a time from when the figure arrived, or none', () => {
    expect(waitUntil(30_000, 1_000)).toBe(31_000);
    expect(waitUntil(0, 1_000)).toBe(0);
    expect(waitUntil(null, 1_000)).toBe(0);
    expect(waitUntil(undefined, 1_000)).toBe(0);
  });

  it('is said in seconds under a minute, then in whole minutes, rounded up', () => {
    expect(waitAmount(30_000)).toEqual({ unit: 'seconds', n: 30 });
    expect(waitAmount(29_001)).toEqual({ unit: 'seconds', n: 30 });
    expect(waitAmount(59_000)).toEqual({ unit: 'seconds', n: 59 });
    expect(waitAmount(59_001)).toEqual({ unit: 'minutes', n: 1 });
    expect(waitAmount(60_000)).toEqual({ unit: 'minutes', n: 1 });
    expect(waitAmount(61_000)).toEqual({ unit: 'minutes', n: 2 });
    expect(waitAmount(15 * 60_000)).toEqual({ unit: 'minutes', n: 15 });
    // Never "0 秒": a wait that is still on has at least a second left.
    expect(waitAmount(1)).toEqual({ unit: 'seconds', n: 1 });
  });

  it('is redrawn exactly when what it says changes', () => {
    const check = (left: number) => {
      const next = untilNextChange(left);
      expect(next).toBeGreaterThan(0);
      // Nothing changes before then, and something does at that moment.
      expect(waitAmount(left - next + 1)).toEqual(waitAmount(left));
      if (left - next > 0) expect(waitAmount(left - next)).not.toEqual(waitAmount(left));
    };
    for (const left of [30_000, 29_995, 1_500, 999, 60_000, 60_500, 61_000, 300_000, 299_000, 15 * 60_000]) check(left);
    expect(untilNextChange(0)).toBe(0);
  });
});
