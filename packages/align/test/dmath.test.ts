import { describe, expect, it } from 'vitest';
import { LOG2_MIN_ARGUMENT, cosSinTurns, log2 } from '../src/dmath';
import { createRandom } from './support/synth';

describe('cosSinTurns', () => {
  const pair = new Float64Array(2);

  it('is exact at the quarter turns', () => {
    const expected: Array<[number, number, number]> = [
      [0, 1, 0],
      [0.25, 0, 1],
      [0.5, -1, 0],
      [0.75, 0, -1],
      [1, 1, 0],
    ];
    for (const [turns, cos, sin] of expected) {
      cosSinTurns(turns, pair);
      expect(Math.abs(pair[0]!)).toBe(Math.abs(cos));
      expect(Math.abs(pair[1]!)).toBe(Math.abs(sin));
      expect(pair[0]! + 0).toBe(cos + 0);
      expect(pair[1]! + 0).toBe(sin + 0);
    }
  });

  it('agrees with the platform to the last few bits everywhere on the circle', () => {
    const random = createRandom('trig');
    let worst = 0;
    for (let i = 0; i < 20_000; i++) {
      const turns = i < 4096 ? i / 4096 : random.range(-3, 3);
      cosSinTurns(turns, pair);
      worst = Math.max(
        worst,
        Math.abs(pair[0]! - Math.cos(2 * Math.PI * turns)),
        Math.abs(pair[1]! - Math.sin(2 * Math.PI * turns)),
      );
    }
    // The argument reduction of the comparison itself costs a few ulps at three turns.
    expect(worst).toBeLessThan(4e-15);
  });

  it('stays on the unit circle', () => {
    for (let i = 0; i < 1024; i++) {
      cosSinTurns(i / 1024, pair);
      expect(Math.abs(pair[0]! * pair[0]! + pair[1]! * pair[1]! - 1)).toBeLessThan(4e-16);
    }
  });

  it('writes where it is told to', () => {
    const out = new Float64Array(6).fill(7);
    cosSinTurns(0.5, out, 2);
    expect(Array.from(out)).toEqual([7, 7, -1, -0, 7, 7]);
  });
});

describe('log2', () => {
  it('is exact for powers of two', () => {
    for (let e = -990; e <= 990; e += 7) expect(log2(2 ** e)).toBe(e);
  });

  it('agrees with the platform to 1e-10 over every magnitude', () => {
    const random = createRandom('log');
    let worst = 0;
    for (let i = 0; i < 50_000; i++) {
      const x = random.range(1, 2) * 2 ** random.int(-200, 200);
      worst = Math.max(worst, Math.abs(log2(x) - Math.log2(x)));
    }
    expect(worst).toBeLessThan(1e-10);
  });

  it('shifts by exactly one when the argument doubles', () => {
    const random = createRandom('double');
    for (let i = 0; i < 2000; i++) {
      const x = random.range(1e-9, 1e9);
      expect(log2(2 * x) - log2(x)).toBe(1);
    }
  });

  it('never decreases', () => {
    let previous = -Infinity;
    for (let x = 0.5; x < 4; x += 0.0007) {
      const value = log2(x);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('reads zero, negatives and nonsense as the smallest argument instead of failing', () => {
    const lowest = log2(LOG2_MIN_ARGUMENT);
    expect(lowest).toBeLessThan(-990);
    for (const x of [0, -1, Number.NaN, -Infinity, 1e-320]) expect(log2(x)).toBe(lowest);
    expect(Number.isFinite(log2(Infinity))).toBe(true);
  });
});
