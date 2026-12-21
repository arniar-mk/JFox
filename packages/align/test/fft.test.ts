import { describe, expect, it } from 'vitest';
import { createFftPlan, fft, inverseFft, isPowerOfTwo, nextPowerOfTwo } from '../src/fft';
import { sameNumbers } from './support/env';
import { createRandom } from './support/synth';

/** The definition, for comparison. */
function dft(re: Float64Array, im: Float64Array): [Float64Array, Float64Array] {
  const n = re.length;
  const outRe = new Float64Array(n);
  const outIm = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    for (let t = 0; t < n; t++) {
      const angle = (-2 * Math.PI * k * t) / n;
      outRe[k] = outRe[k]! + re[t]! * Math.cos(angle) - im[t]! * Math.sin(angle);
      outIm[k] = outIm[k]! + re[t]! * Math.sin(angle) + im[t]! * Math.cos(angle);
    }
  }
  return [outRe, outIm];
}

function randomSignal(seed: string, n: number): [Float64Array, Float64Array] {
  const random = createRandom(seed);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = random.range(-1, 1);
    im[i] = random.range(-1, 1);
  }
  return [re, im];
}

const worstDifference = (a: Float64Array, b: Float64Array) =>
  a.reduce((w, v, i) => Math.max(w, Math.abs(v - b[i]!)), 0);

describe('fft', () => {
  it('matches the definition for every size from 2 to 512', () => {
    for (let n = 2; n <= 512; n *= 2) {
      const [re, im] = randomSignal(`dft-${n}`, n);
      const [wantRe, wantIm] = dft(re, im);
      fft(createFftPlan(n), re, im);
      expect(worstDifference(re, wantRe)).toBeLessThan(1e-10 * n);
      expect(worstDifference(im, wantIm)).toBeLessThan(1e-10 * n);
    }
  });

  it('comes back through the inverse', () => {
    for (const n of [2, 4, 8, 64, 1024, 1 << 15]) {
      const [re, im] = randomSignal(`round-${n}`, n);
      const [backRe, backIm] = [re.slice(), im.slice()];
      const plan = createFftPlan(n);
      fft(plan, backRe, backIm);
      inverseFft(plan, backRe, backIm);
      expect(worstDifference(backRe, re)).toBeLessThan(1e-12);
      expect(worstDifference(backIm, im)).toBeLessThan(1e-12);
    }
  });

  it('keeps the energy (Parseval)', () => {
    const n = 4096;
    const [re, im] = randomSignal('energy', n);
    const before = re.reduce((s, v) => s + v * v, 0) + im.reduce((s, v) => s + v * v, 0);
    fft(createFftPlan(n), re, im);
    const after = (re.reduce((s, v) => s + v * v, 0) + im.reduce((s, v) => s + v * v, 0)) / n;
    expect(Math.abs(after - before) / before).toBeLessThan(1e-12);
  });

  it('is linear', () => {
    const n = 256;
    const plan = createFftPlan(n);
    const [aRe, aIm] = randomSignal('lin-a', n);
    const [bRe, bIm] = randomSignal('lin-b', n);
    const sumRe = aRe.map((v, i) => 2 * v - 3 * bRe[i]!);
    const sumIm = aIm.map((v, i) => 2 * v - 3 * bIm[i]!);
    fft(plan, aRe, aIm);
    fft(plan, bRe, bIm);
    fft(plan, sumRe, sumIm);
    expect(
      worstDifference(
        sumRe,
        aRe.map((v, i) => 2 * v - 3 * bRe[i]!),
      ),
    ).toBeLessThan(1e-11);
    expect(
      worstDifference(
        sumIm,
        aIm.map((v, i) => 2 * v - 3 * bIm[i]!),
      ),
    ).toBeLessThan(1e-11);
  });

  it('turns an impulse into a constant and a delay into a phase ramp', () => {
    const n = 64;
    const plan = createFftPlan(n);
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    re[0] = 1;
    fft(plan, re, im);
    expect(Array.from(re)).toEqual(new Array(n).fill(1));
    expect(Array.from(im).every((v) => v === 0)).toBe(true);

    re.fill(0);
    im.fill(0);
    re[5] = 1;
    fft(plan, re, im);
    for (let k = 0; k < n; k++) {
      expect(re[k]!).toBeCloseTo(Math.cos((2 * Math.PI * 5 * k) / n), 12);
      expect(im[k]!).toBeCloseTo(-Math.sin((2 * Math.PI * 5 * k) / n), 12);
    }
  });

  it('puts a pure tone into one bin', () => {
    const n = 128;
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    for (let t = 0; t < n; t++) re[t] = Math.cos((2 * Math.PI * 9 * t) / n);
    fft(createFftPlan(n), re, im);
    for (let k = 0; k < n; k++) {
      const magnitude = Math.hypot(re[k]!, im[k]!);
      if (k === 9 || k === n - 9) expect(magnitude).toBeCloseTo(n / 2, 9);
      else expect(magnitude).toBeLessThan(1e-10);
    }
  });

  it('gives the same bits every time', () => {
    const n = 2048;
    const [re, im] = randomSignal('bits', n);
    const [re2, im2] = [re.slice(), im.slice()];
    fft(createFftPlan(n), re, im);
    fft(createFftPlan(n), re2, im2);
    expect(sameNumbers(re, re2)).toBe(true);
    expect(sameNumbers(im, im2)).toBe(true);
  });

  it('touches only the first `size` entries of longer arrays', () => {
    const re = new Float64Array(12).fill(1);
    const im = new Float64Array(12);
    fft(createFftPlan(8), re, im);
    expect(Array.from(re.subarray(8))).toEqual([1, 1, 1, 1]);
    expect(re[0]).toBe(8);
  });
});

describe('plans and sizes', () => {
  it('rounds sizes up to a power of two', () => {
    expect(nextPowerOfTwo(0)).toBe(2);
    expect(nextPowerOfTwo(2)).toBe(2);
    expect(nextPowerOfTwo(3)).toBe(4);
    expect(nextPowerOfTwo(1024)).toBe(1024);
    expect(nextPowerOfTwo(1025)).toBe(2048);
    expect(createFftPlan(100).size).toBe(128);
    expect(createFftPlan(Number.NaN).size).toBe(2);
    expect(createFftPlan(-5).size).toBe(2);
  });

  it('knows a power of two', () => {
    expect([2, 4, 1 << 20].every(isPowerOfTwo)).toBe(true);
    expect([0, 1, 3, 6, 2.5, -4, Number.NaN].some(isPowerOfTwo)).toBe(false);
  });

  it('reuses a plan, and still works after many sizes have pushed it out', () => {
    const first = createFftPlan(64);
    expect(createFftPlan(64)).toBe(first);
    for (const n of [4, 8, 16, 32, 128, 256]) createFftPlan(n);
    const again = createFftPlan(64);
    expect(again.cos).toEqual(first.cos);
    expect(again.reversed).toEqual(first.reversed);
  });

  it('does not hold on to the tables of a large transform', () => {
    const large = createFftPlan(1 << 17);
    expect(createFftPlan(1 << 17)).not.toBe(large);
    expect(sameNumbers(createFftPlan(1 << 17).sin, large.sin)).toBe(true);
  });
});
