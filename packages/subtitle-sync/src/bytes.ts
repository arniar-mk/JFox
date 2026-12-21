/*
 * Bytes and text. The compiler sees no platform (no `TextDecoder`, no `atob`),
 * and a verifier wants one reading of every input anyway: all decoders here
 * are strict and return `null` for anything that is not the canonical form.
 * UTF-8 is decoded by the platform's `TextDecoder` where there is one that
 * reads exactly as the library's own decoder does; that one is the fallback.
 */

const HEX: readonly string[] = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** Lowercase hex. */
export function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += HEX[bytes[i]!]!;
  return out;
}

const hexValue = (code: number): number =>
  code >= 48 && code <= 57 ? code - 48 : code >= 97 && code <= 102 ? code - 87 : -1;

/** Lowercase hex only, an even number of digits; anything else is `null`. */
export function fromHex(text: string): Uint8Array | null {
  if (text.length % 2 !== 0) return null;
  const out = new Uint8Array(text.length / 2);
  for (let i = 0; i < out.length; i++) {
    const high = hexValue(text.charCodeAt(2 * i));
    const low = hexValue(text.charCodeAt(2 * i + 1));
    if (high < 0 || low < 0) return null;
    out[i] = (high << 4) | low;
  }
  return out;
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUE = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE64.length; i++) BASE64_VALUE[BASE64.charCodeAt(i)] = i;

/** Standard base64 (RFC 4648 section 4) with padding. */
export function toBase64(bytes: Uint8Array): string {
  let out = '';
  const whole = bytes.length - (bytes.length % 3);
  for (let i = 0; i < whole; i += 3) {
    const n = (bytes[i]! << 16) | (bytes[i + 1]! << 8) | bytes[i + 2]!;
    out += BASE64[n >> 18]! + BASE64[(n >> 12) & 63]! + BASE64[(n >> 6) & 63]! + BASE64[n & 63]!;
  }
  if (bytes.length - whole === 1) {
    const n = bytes[whole]! << 16;
    out += BASE64[n >> 18]! + BASE64[(n >> 12) & 63]! + '==';
  } else if (bytes.length - whole === 2) {
    const n = (bytes[whole]! << 16) | (bytes[whole + 1]! << 8);
    out += BASE64[n >> 18]! + BASE64[(n >> 12) & 63]! + BASE64[(n >> 6) & 63]! + '=';
  }
  return out;
}

/**
 * Standard base64, canonical form only: the padded length, no whitespace, no
 * URL alphabet, and zero in the bits a short last group does not use. Every
 * byte string therefore has exactly one spelling, which lets keys be compared
 * as strings.
 */
export function fromBase64(text: string): Uint8Array | null {
  const length = text.length;
  if (length % 4 !== 0) return null;
  if (length === 0) return new Uint8Array(0);
  const padding = text.charCodeAt(length - 1) !== 61 ? 0 : text.charCodeAt(length - 2) !== 61 ? 1 : 2;
  const out = new Uint8Array((length / 4) * 3 - padding);
  const digit = (index: number): number => {
    const code = text.charCodeAt(index);
    return code < 128 ? BASE64_VALUE[code]! : -1;
  };
  let o = 0;
  for (let i = 0; i < length; i += 4) {
    const last = i + 4 === length;
    const a = digit(i);
    const b = digit(i + 1);
    const c = last && padding === 2 ? 0 : digit(i + 2);
    const d = last && padding >= 1 ? 0 : digit(i + 3);
    if (a < 0 || b < 0 || c < 0 || d < 0) return null;
    const n = (a << 18) | (b << 12) | (c << 6) | d;
    if (last && padding === 2) {
      if ((b & 15) !== 0) return null;
      out[o++] = n >> 16;
    } else if (last && padding === 1) {
      if ((c & 3) !== 0) return null;
      out[o++] = n >> 16;
      out[o++] = (n >> 8) & 255;
    } else {
      out[o++] = n >> 16;
      out[o++] = (n >> 8) & 255;
      out[o++] = n & 255;
    }
  }
  return out;
}

/** UTF-8, as `TextEncoder` writes it: a lone surrogate becomes U+FFFD. */
export function utf8Encode(text: string): Uint8Array {
  let size = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) size += 1;
    else if (unit < 0x800) size += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && isLowSurrogate(text.charCodeAt(i + 1))) {
      size += 4;
      i++;
    } else size += 3;
  }
  const out = new Uint8Array(size);
  let o = 0;
  for (let i = 0; i < text.length; i++) {
    let point = text.charCodeAt(i);
    if (point >= 0xd800 && point <= 0xdfff) {
      const next = text.charCodeAt(i + 1);
      if (point <= 0xdbff && isLowSurrogate(next)) {
        point = 0x10000 + ((point - 0xd800) << 10) + (next - 0xdc00);
        i++;
      } else point = 0xfffd;
    }
    if (point < 0x80) out[o++] = point;
    else if (point < 0x800) {
      out[o++] = 0xc0 | (point >> 6);
      out[o++] = 0x80 | (point & 63);
    } else if (point < 0x10000) {
      out[o++] = 0xe0 | (point >> 12);
      out[o++] = 0x80 | ((point >> 6) & 63);
      out[o++] = 0x80 | (point & 63);
    } else {
      out[o++] = 0xf0 | (point >> 18);
      out[o++] = 0x80 | ((point >> 12) & 63);
      out[o++] = 0x80 | ((point >> 6) & 63);
      out[o++] = 0x80 | (point & 63);
    }
  }
  return out;
}

const isLowSurrogate = (unit: number): boolean => unit >= 0xdc00 && unit <= 0xdfff;

const UNITS = 4096;

let decodeInUse: ((bytes: Uint8Array) => string | null) | undefined;

/**
 * Well-formed UTF-8 only (Unicode table 3-7): no overlong forms, no encoded
 * surrogates, nothing past U+10FFFF, no cut-off sequence. A byte order mark is
 * kept as the character it is. `null` for anything else.
 *
 * The platform's fatal `TextDecoder` when there is one (on Node 25, 7 times as
 * fast on a package and 40 to 80 times on an index), otherwise the library's
 * own. The tests hold both to the same answers.
 */
export function utf8Decode(bytes: Uint8Array): string | null {
  // Chosen on first use, once: the platform does not change while the process runs.
  decodeInUse ??= platformUtf8Decoder(Reflect.get(globalThis, 'TextDecoder')) ?? utf8DecodeFallback;
  return decodeInUse(bytes);
}

/** What is used of the platform's `TextDecoder`; typed here because the compiler sees no platform. */
type PlatformTextDecoder = new (
  label: 'utf-8',
  options: { readonly fatal: true; readonly ignoreBOM: true },
) => { decode(input: Uint8Array): string };

/**
 * Inputs on which a decoder that is not strict, or that drops a byte order
 * mark, gives itself away: a byte order mark, a four-byte character, then an
 * overlong form, an encoded surrogate, a point past U+10FFFF and a cut-off
 * sequence, which must all be refused. Each at most eight bytes long.
 */
const PROBES: readonly (readonly [input: readonly number[], expected: string | null])[] = [
  [[0xef, 0xbb, 0xbf, 0x41], '\ufeffA'],
  [[0xf0, 0xa0, 0xae, 0xb7], '\u{20bb7}'],
  [[0xc0, 0x80], null],
  [[0xed, 0xa0, 0x80], null],
  [[0xf4, 0x90, 0x80, 0x80], null],
  [[0x41, 0xe9, 0x9b], null],
];

/**
 * A decoder over the platform's `TextDecoder` (pass the constructor), or
 * `null` when there is none or it does not read the probes above as the
 * library's own decoder does. Should the platform's decoder throw on a well
 * formed input for a reason of its own (a view of shared memory, say), the
 * library's own decoder answers instead.
 */
export function platformUtf8Decoder(Decoder: unknown): ((bytes: Uint8Array) => string | null) | null {
  if (typeof Decoder !== 'function') return null;
  let decoder: { decode(input: Uint8Array): string };
  try {
    decoder = new (Decoder as PlatformTextDecoder)('utf-8', { fatal: true, ignoreBOM: true });
  } catch {
    return null;
  }
  const decode = (bytes: Uint8Array): string | null => {
    try {
      return decoder.decode(bytes);
    } catch {
      // Malformed input, or a reason of the platform's own: the library's decoder tells which.
      return utf8DecodeFallback(bytes);
    }
  };
  for (const [input, expected] of PROBES) {
    let answer: string | null;
    try {
      answer = decoder.decode(Uint8Array.from(input));
    } catch {
      answer = null;
    }
    if (answer !== expected) return null;
  }
  return decode;
}

/** The library's own strict decoder: `utf8Decode` where the platform has no `TextDecoder`. */
export function utf8DecodeFallback(bytes: Uint8Array): string | null {
  const length = bytes.length;
  const units = new Uint16Array(Math.min(length, UNITS) + 2);
  let out = '';
  let u = 0;
  let i = 0;
  while (i < length) {
    const lead = bytes[i]!;
    if (lead < 0x80) {
      units[u++] = lead;
      i += 1;
    } else {
      let more: number;
      let point: number;
      let least: number;
      if (lead >= 0xc2 && lead <= 0xdf) {
        more = 1;
        point = lead & 0x1f;
        least = 0x80;
      } else if (lead >= 0xe0 && lead <= 0xef) {
        more = 2;
        point = lead & 0x0f;
        least = 0x800;
      } else if (lead >= 0xf0 && lead <= 0xf4) {
        more = 3;
        point = lead & 0x07;
        least = 0x10000;
      } else return null;
      if (i + more >= length) return null;
      for (let k = 1; k <= more; k++) {
        const next = bytes[i + k]!;
        if ((next & 0xc0) !== 0x80) return null;
        point = (point << 6) | (next & 0x3f);
      }
      if (point < least || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return null;
      if (point >= 0x10000) {
        point -= 0x10000;
        units[u++] = 0xd800 + (point >> 10);
        units[u++] = 0xdc00 + (point & 0x3ff);
      } else units[u++] = point;
      i += more + 1;
    }
    if (u >= UNITS) {
      out += String.fromCharCode.apply(null, units.subarray(0, u) as unknown as number[]);
      u = 0;
    }
  }
  return u === 0 ? out : out + String.fromCharCode.apply(null, units.subarray(0, u) as unknown as number[]);
}

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  let size = 0;
  for (const part of parts) size += part.length;
  const out = new Uint8Array(size);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

/**
 * What a fetch or an unpacking step handed back, as bytes of this realm:
 * a `Uint8Array` as it is, another view or an `ArrayBuffer` wrapped without
 * copying. `null` for anything that is not bytes.
 */
export function asBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return value;
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return null;
}
