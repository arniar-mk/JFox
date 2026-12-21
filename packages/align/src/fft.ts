import { cosSinTurns } from './dmath';

/*
 * A radix-2 fast Fourier transform, in place, on separate real and imaginary
 * arrays. Sizes are powers of two. The twiddle factors come from the
 * deterministic cosine in `dmath`, so a transform gives the same bits on
 * every engine.
 */

export interface FftPlan {
  readonly size: number;
  /** `cos(2πj / size)` for `j < size / 2`. */
  readonly cos: Float64Array;
  /** `sin(2πj / size)` for `j < size / 2`. */
  readonly sin: Float64Array;
  /** Bit-reversed index of every position. */
  readonly reversed: Uint32Array;
}

/** The smallest power of two that is not below `n` (and at least 2). */
export function nextPowerOfTwo(n: number): number {
  let size = 2;
  while (size < n) size *= 2;
  return size;
}

export function isPowerOfTwo(n: number): boolean {
  return Number.isInteger(n) && n >= 2 && n <= 2 ** 30 && (n & (n - 1)) === 0;
}

const plans = new Map<number, FftPlan>();
/** Plans kept for reuse: the frame transform of the detector and the last few small correlations. */
const MAX_CACHED_PLANS = 4;
/**
 * Larger plans are built each time: the tables of a two-hour correlation
 * take 12 MB and a few milliseconds, and are not worth holding on to.
 */
const MAX_CACHED_PLAN_SIZE = 1 << 16;

/** Tables for one size. `size` is rounded up to a power of two. Small plans are cached. */
export function createFftPlan(size: number): FftPlan {
  const n = isPowerOfTwo(size) ? size : nextPowerOfTwo(Math.min(2 ** 30, Math.max(2, Math.ceil(size) || 2)));
  const cached = plans.get(n);
  if (cached) {
    // Most recently used last.
    plans.delete(n);
    plans.set(n, cached);
    return cached;
  }
  const half = n >>> 1;
  const cos = new Float64Array(half);
  const sin = new Float64Array(half);
  const pair = new Float64Array(2);
  for (let j = 0; j < half; j++) {
    cosSinTurns(j / n, pair);
    cos[j] = pair[0]!;
    sin[j] = pair[1]!;
  }
  const reversed = new Uint32Array(n);
  let bitsCount = 0;
  while (1 << bitsCount < n) bitsCount++;
  for (let i = 1; i < n; i++) {
    reversed[i] = (reversed[i >>> 1]! >>> 1) | ((i & 1) << (bitsCount - 1));
  }
  const plan: FftPlan = { size: n, cos, sin, reversed };
  if (n > MAX_CACHED_PLAN_SIZE) return plan;
  plans.set(n, plan);
  if (plans.size > MAX_CACHED_PLANS) {
    const oldest = plans.keys().next().value;
    if (oldest !== undefined) plans.delete(oldest);
  }
  return plan;
}

/**
 * Forward transform, in place: `X[k] = Σ x[n]·e^(-2πi·kn/N)`. Both arrays
 * must be at least `plan.size` long; only that many entries are touched.
 */
export function fft(plan: FftPlan, re: Float64Array, im: Float64Array): void {
  const n = plan.size;
  const { cos, sin, reversed } = plan;

  for (let i = 0; i < n; i++) {
    const j = reversed[i]!;
    if (j > i) {
      const tr = re[i]!;
      re[i] = re[j]!;
      re[j] = tr;
      const ti = im[i]!;
      im[i] = im[j]!;
      im[j] = ti;
    }
  }

  // First stage: pairs, the twiddle is 1.
  for (let i = 0; i < n; i += 2) {
    const ar = re[i]!;
    const ai = im[i]!;
    const br = re[i + 1]!;
    const bi = im[i + 1]!;
    re[i] = ar + br;
    im[i] = ai + bi;
    re[i + 1] = ar - br;
    im[i + 1] = ai - bi;
  }
  if (n === 2) return;

  // Second stage: the twiddles are 1 and -i.
  for (let i = 0; i < n; i += 4) {
    let ar = re[i]!;
    let ai = im[i]!;
    let br = re[i + 2]!;
    let bi = im[i + 2]!;
    re[i] = ar + br;
    im[i] = ai + bi;
    re[i + 2] = ar - br;
    im[i + 2] = ai - bi;
    ar = re[i + 1]!;
    ai = im[i + 1]!;
    br = im[i + 3]!;
    bi = -re[i + 3]!;
    re[i + 1] = ar + br;
    im[i + 1] = ai + bi;
    re[i + 3] = ar - br;
    im[i + 3] = ai - bi;
  }

  for (let length = 8; length <= n; length *= 2) {
    const half = length >>> 1;
    const step = n / length;
    for (let start = 0; start < n; start += length) {
      for (let j = 0, t = 0; j < half; j++, t += step) {
        const wr = cos[t]!;
        const wi = -sin[t]!;
        const a = start + j;
        const b = a + half;
        const xr = re[b]!;
        const xi = im[b]!;
        const tr = xr * wr - xi * wi;
        const ti = xr * wi + xi * wr;
        const ur = re[a]!;
        const ui = im[a]!;
        re[a] = ur + tr;
        im[a] = ui + ti;
        re[b] = ur - tr;
        im[b] = ui - ti;
      }
    }
  }
}

/** Inverse transform, in place, including the division by the size. */
export function inverseFft(plan: FftPlan, re: Float64Array, im: Float64Array): void {
  const n = plan.size;
  // The inverse is the forward transform with real and imaginary parts swapped.
  fft(plan, im, re);
  const scale = 1 / n;
  for (let i = 0; i < n; i++) {
    re[i] = re[i]! * scale;
    im[i] = im[i]! * scale;
  }
}
