/*
 * Deterministic maths. `Math.sin`, `Math.cos` and `Math.log2` may differ in
 * the last bit between JavaScript engines; `+ - * /` and typed-array bit
 * access may not. The publisher (Node) and the clients (Chromium in the
 * desktop shell, WebKit on a phone) must reach the same activity map from the
 * same samples, so everything the detector and the FFT need is built from
 * exact operations only.
 */

const HALF_PI = Math.PI / 2;

/**
 * `cos(2π·turns)` and `sin(2π·turns)`, written to `out[at]` and `out[at + 1]`.
 * Reduces to `[-π/4, π/4]` around the nearest quarter turn, then sums the
 * Taylor series there (the first neglected term is below 3e-18).
 */
export function cosSinTurns(turns: number, out: Float64Array, at = 0): void {
  const x = turns - Math.floor(turns);
  const quarter = Math.round(x * 4);
  const r = (x * 4 - quarter) * HALF_PI;
  const r2 = r * r;
  const c =
    1 -
    (r2 / 2) *
      (1 -
        (r2 / 12) *
          (1 - (r2 / 30) * (1 - (r2 / 56) * (1 - (r2 / 90) * (1 - (r2 / 132) * (1 - (r2 / 182) * (1 - r2 / 240)))))));
  const s =
    r *
    (1 -
      (r2 / 6) *
        (1 -
          (r2 / 20) *
            (1 -
              (r2 / 42) * (1 - (r2 / 72) * (1 - (r2 / 110) * (1 - (r2 / 156) * (1 - (r2 / 210) * (1 - r2 / 272))))))));
  switch (quarter & 3) {
    case 0:
      out[at] = c;
      out[at + 1] = s;
      break;
    case 1:
      out[at] = -s;
      out[at + 1] = c;
      break;
    case 2:
      out[at] = -c;
      out[at + 1] = -s;
      break;
    default:
      out[at] = s;
      out[at + 1] = -c;
  }
}

const bits = new DataView(new ArrayBuffer(8));
const SQRT2 = 1.4142135623730951;
// 2 / ln 2, divided by 1, 3, 5, 7, 9, 11: the series of 2·atanh(s) in base 2.
const L1 = 2.8853900817779268;
const L3 = 0.9617966939259756;
const L5 = 0.5770780163555854;
const L7 = 0.41219858311113244;
const L9 = 0.32059889797532516;
const L11 = 0.2623081892525388;

/** Smallest argument `log2` accepts as it is; anything below (zero, negatives, NaN) reads as this. */
export const LOG2_MIN_ARGUMENT = 1e-300;

/**
 * Base-2 logarithm of a positive, finite, normal number, to about 1e-10.
 * The exponent is read from the bits; the mantissa, brought into
 * `[√½, √2)`, goes through six terms of the atanh series.
 */
export function log2(x: number): number {
  const value = x >= LOG2_MIN_ARGUMENT ? (x < 1e300 ? x : 1e300) : LOG2_MIN_ARGUMENT;
  bits.setFloat64(0, value);
  const high = bits.getUint32(0);
  let exponent = (high >>> 20) - 1023;
  bits.setUint32(0, (high & 0x000fffff) | 0x3ff00000);
  let mantissa = bits.getFloat64(0);
  if (mantissa > SQRT2) {
    mantissa *= 0.5;
    exponent += 1;
  }
  const s = (mantissa - 1) / (mantissa + 1);
  const s2 = s * s;
  return exponent + s * (L1 + s2 * (L3 + s2 * (L5 + s2 * (L7 + s2 * (L9 + s2 * L11)))));
}
