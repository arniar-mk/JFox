/*
 * A small QR code encoder: byte mode, error correction level M, versions 1
 * to 10 (up to 213 bytes), which is plenty for a pairing address. No
 * dependencies; the result is a square matrix of dark and light modules.
 *
 * It follows ISO/IEC 18004: data codewords, Reed-Solomon blocks, function
 * patterns, the eight masks and their penalty scores, format and version
 * information.
 */

export interface QrMatrix {
  readonly version: number;
  /** Modules per side: 17 + 4 * version. */
  readonly size: number;
  /** `modules[y][x]`: true is dark. */
  readonly modules: ReadonlyArray<readonly boolean[]>;
  /** Mask pattern chosen (0..7). */
  readonly mask: number;
}

const MAX_VERSION = 10;
/** Per version, level M: [total codewords, error correction codewords per block, number of blocks]. Index 0 is unused. */
const VERSIONS: ReadonlyArray<readonly [number, number, number]> = [
  [0, 0, 0],
  [26, 10, 1],
  [44, 16, 1],
  [70, 26, 1],
  [100, 18, 2],
  [134, 24, 2],
  [172, 16, 4],
  [196, 18, 4],
  [242, 22, 4],
  [292, 22, 5],
  [346, 26, 5],
];
const ALIGNMENT: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];
/** Format-information bits for level M. */
const LEVEL_M = 0;

/* --------------------------------------------------------- Reed-Solomon */

/** Product of two elements of GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
export function gfMultiply(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree: number): number[] {
  const result = new Array<number>(degree).fill(0);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = gfMultiply(result[j]!, root);
      if (j + 1 < degree) result[j]! ^= result[j + 1]!;
    }
    root = gfMultiply(root, 0x02);
  }
  return result;
}

/** The `count` error correction codewords for a block of data codewords. */
export function reedSolomon(data: readonly number[], count: number): number[] {
  const divisor = rsDivisor(count);
  const result = new Array<number>(count).fill(0);
  for (const byte of data) {
    const factor = byte ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < count; i++) result[i]! ^= gfMultiply(divisor[i]!, factor);
  }
  return result;
}

/* --------------------------------------------------------------- codewords */

const dataCapacity = (version: number): number => {
  const [total, ec, blocks] = VERSIONS[version]!;
  return total - ec * blocks;
};
const countBits = (version: number): number => (version < 10 ? 8 : 16);

/** How many bytes fit in a version at level M. */
export function qrCapacity(version: number): number {
  if (version < 1 || version > MAX_VERSION) return 0;
  return Math.floor((dataCapacity(version) * 8 - 4 - countBits(version)) / 8);
}

/** Data codewords for the bytes: mode, length, data, terminator and padding. */
export function dataCodewords(bytes: Uint8Array, version: number): number[] {
  const capacity = dataCapacity(version);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, countBits(version));
  for (const byte of bytes) push(byte, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const out: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j]!;
    out.push(byte);
  }
  for (let pad = 0xec; out.length < capacity; pad ^= 0xec ^ 0x11) out.push(pad);
  return out;
}

/** Splits data into blocks, adds error correction to each and interleaves them. */
function interleave(data: readonly number[], version: number): number[] {
  const [total, ecLength, blockCount] = VERSIONS[version]!;
  const shortLength = Math.floor(data.length / blockCount);
  const longBlocks = data.length % blockCount;
  const blocks: number[][] = [];
  const ecs: number[][] = [];
  for (let i = 0, at = 0; i < blockCount; i++) {
    const length = shortLength + (i >= blockCount - longBlocks ? 1 : 0);
    const block = data.slice(at, at + length);
    at += length;
    blocks.push(block);
    ecs.push(reedSolomon(block, ecLength));
  }
  const out: number[] = [];
  for (let i = 0; i <= shortLength; i++) {
    for (const block of blocks) if (i < block.length) out.push(block[i]!);
  }
  for (let i = 0; i < ecLength; i++) {
    for (const ec of ecs) out.push(ec[i]!);
  }
  if (out.length !== total) throw new Error('QR: codeword count does not match the version.');
  return out;
}

/* ------------------------------------------------------------------ matrix */

/** The 15 format-information bits for level M and a mask. */
export function formatBits(mask: number): number {
  const data = (LEVEL_M << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

/** The 18 version-information bits (versions 7 and up). */
export function versionBits(version: number): number {
  let rem = version;
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  return (version << 12) | rem;
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function penalty(modules: boolean[][]): number {
  const size = modules.length;
  let score = 0;
  let dark = 0;
  const line = (get: (i: number) => boolean) => {
    let run = 1;
    let bits = get(0) ? 1 : 0;
    for (let i = 1; i < size; i++) {
      if (get(i) === get(i - 1)) {
        run++;
        if (run === 5) score += 3;
        else if (run > 5) score += 1;
      } else run = 1;
      bits = ((bits << 1) & 0x7ff) | (get(i) ? 1 : 0);
      // A finder-like 1:1:3:1:1 with four light modules on one side.
      if (i >= 10 && (bits === 0b10111010000 || bits === 0b00001011101)) score += 40;
    }
  };
  for (let y = 0; y < size; y++) {
    line((x) => modules[y]![x]!);
    for (let x = 0; x < size; x++) if (modules[y]![x]) dark++;
  }
  for (let x = 0; x < size; x++) line((y) => modules[y]![x]!);
  for (let y = 0; y < size - 1; y++) {
    for (let x = 0; x < size - 1; x++) {
      const c = modules[y]![x];
      if (c === modules[y]![x + 1] && c === modules[y + 1]![x] && c === modules[y + 1]![x + 1]) score += 3;
    }
  }
  const total = size * size;
  score += (Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
  return score;
}

function build(codewords: readonly number[], version: number, mask: number): boolean[][] {
  const size = 17 + 4 * version;
  const modules = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => {
    modules[y]![x] = dark;
    reserved[y]![x] = true;
  };

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        if (x < 0 || x >= size || y < 0 || y >= size) continue;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  const centres = ALIGNMENT[version]!;
  centres.forEach((cy, i) => {
    centres.forEach((cx, j) => {
      const last = centres.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    });
  });

  const format = formatBits(mask);
  const bit = (value: number, i: number) => ((value >>> i) & 1) !== 0;
  for (let i = 0; i <= 5; i++) set(8, i, bit(format, i));
  set(8, 7, bit(format, 6));
  set(8, 8, bit(format, 7));
  set(7, 8, bit(format, 8));
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(format, i));
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(format, i));
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(format, i));
  set(8, size - 8, true);

  if (version >= 7) {
    const info = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, bit(info, i));
      set(b, a, bit(info, i));
    }
  }

  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (reserved[y]![x]) continue;
        const dark = i < codewords.length * 8 && bit(codewords[i >>> 3]!, 7 - (i & 7));
        modules[y]![x] = dark !== MASKS[mask]!(x, y);
        i++;
      }
    }
  }
  return modules;
}

/**
 * Encodes text as a QR code (UTF-8, level M). Picks the smallest version that
 * fits and the mask with the lowest penalty. Returns `null` when the text is
 * longer than 213 bytes.
 */
export function encodeQr(text: string): QrMatrix | null {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= MAX_VERSION && qrCapacity(version) < bytes.length) version++;
  if (version > MAX_VERSION) return null;
  const codewords = interleave(dataCodewords(bytes, version), version);
  let best: { modules: boolean[][]; mask: number; score: number } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    const modules = build(codewords, version, mask);
    const score = penalty(modules);
    if (!best || score < best.score) best = { modules, mask, score };
  }
  return { version, size: 17 + 4 * version, modules: best!.modules, mask: best!.mask };
}

/** One SVG path for the dark modules, in module units, for a `viewBox` of `0 0 size size`. */
export function qrPath(matrix: QrMatrix): string {
  let d = '';
  matrix.modules.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let run = 1;
      while (x + run < row.length && row[x + run]) run++;
      d += `M${x} ${y}h${run}v1h-${run}z`;
      x += run - 1;
    }
  });
  return d;
}
