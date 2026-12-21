import { describe, expect, it } from 'vitest';
import { dataCodewords, encodeQr, formatBits, gfMultiply, qrCapacity, qrPath, reedSolomon, versionBits } from './qr';

/** Values of the Reed-Solomon syndromes of a block: all zero when the block is a valid codeword. */
function syndromes(block: readonly number[], count: number): number[] {
  const out: number[] = [];
  let root = 1;
  for (let i = 0; i < count; i++) {
    let value = 0;
    for (const byte of block) value = gfMultiply(value, root) ^ byte;
    out.push(value);
    root = gfMultiply(root, 2);
  }
  return out;
}

describe('the pieces of a QR code', () => {
  it('multiplies in GF(256)', () => {
    expect(gfMultiply(0, 77)).toBe(0);
    expect(gfMultiply(1, 77)).toBe(77);
    expect(gfMultiply(2, 0x80)).toBe(0x1d);
    expect(gfMultiply(0x53, 0xca)).toBe(gfMultiply(0xca, 0x53));
  });

  it('computes the error correction of the standard worked example', () => {
    // "HELLO WORLD" as a version 1, level M symbol (alphanumeric mode): data and its ten correction codewords.
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    expect(reedSolomon(data, 10)).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
    expect(syndromes([...data, ...reedSolomon(data, 10)], 10)).toEqual(new Array(10).fill(0));
  });

  it('writes the format and version information of the standard', () => {
    expect(formatBits(0).toString(2).padStart(15, '0')).toBe('101010000010010');
    expect(formatBits(5).toString(2).padStart(15, '0')).toBe('100000011001110');
    expect(formatBits(7).toString(2).padStart(15, '0')).toBe('100101010100000');
    expect(versionBits(7).toString(2).padStart(18, '0')).toBe('000111110010010100');
    expect(versionBits(8).toString(2).padStart(18, '0')).toBe('001000010110111100');
  });

  it('knows how many bytes each version takes', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(qrCapacity)).toEqual([14, 26, 42, 62, 84, 106, 122, 152, 180, 213]);
    expect(qrCapacity(0)).toBe(0);
    expect(qrCapacity(11)).toBe(0);
  });

  it('frames the data: byte mode, length, terminator and padding', () => {
    const words = dataCodewords(new TextEncoder().encode('JFOX'), 1);
    expect(words).toHaveLength(16);
    // 0100 (byte mode), 00000100 (4 bytes), then J F O X, then padding.
    expect(words.slice(0, 6)).toEqual([0x40, 0x44, 0xa4, 0x64, 0xf5, 0x80]);
    expect(words.slice(6)).toEqual([0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11, 0xec, 0x11]);
    // Exactly full: no room for a terminator, and none is needed.
    expect(dataCodewords(new Uint8Array(14).fill(65), 1)).toHaveLength(16);
  });
});

describe('encodeQr', () => {
  const dark = (qr: NonNullable<ReturnType<typeof encodeQr>>, x: number, y: number) => qr.modules[y]![x]!;

  it('picks the smallest version that fits', () => {
    expect(encodeQr('JFOX')).toMatchObject({ version: 1, size: 21 });
    expect(encodeQr('http://192.168.1.23:8787/#/?pair=demo')).toMatchObject({ version: 3, size: 29 });
    expect(encodeQr('x'.repeat(213))).toMatchObject({ version: 10, size: 57 });
    expect(encodeQr('x'.repeat(214))).toBeNull();
    // Counted in UTF-8 bytes, not characters.
    expect(encodeQr('雨'.repeat(5))!.version).toBe(2);
  });

  it('draws the finder patterns, the timing lines and the dark module', () => {
    const qr = encodeQr('http://192.168.1.23:8787/#/?pair=demo')!;
    const n = qr.size;
    for (const [cx, cy] of [
      [3, 3],
      [n - 4, 3],
      [3, n - 4],
    ] as const) {
      for (let d = -3; d <= 3; d++) {
        expect(dark(qr, cx + d, cy - 3)).toBe(true);
        expect(dark(qr, cx - 3, cy + d)).toBe(true);
        expect(dark(qr, cx + d, cy)).toBe(Math.abs(d) !== 2);
      }
    }
    // Separators are light.
    expect(dark(qr, 7, 0)).toBe(false);
    expect(dark(qr, 0, 7)).toBe(false);
    for (let i = 8; i < n - 8; i++) {
      expect(dark(qr, i, 6)).toBe(i % 2 === 0);
      expect(dark(qr, 6, i)).toBe(i % 2 === 0);
    }
    expect(dark(qr, 8, n - 8)).toBe(true);
    // Version 3 has one alignment pattern, centred on (22, 22).
    expect(dark(qr, 22, 22)).toBe(true);
    expect(dark(qr, 21, 22)).toBe(false);
    expect(dark(qr, 20, 22)).toBe(true);
  });

  it('writes the format bits of the mask it chose, twice', () => {
    for (const text of ['JFOX', 'http://192.168.1.23:8787/#/?pair=demo', 'x'.repeat(150)]) {
      const qr = encodeQr(text)!;
      const n = qr.size;
      const bits = formatBits(qr.mask);
      const bit = (i: number) => ((bits >>> i) & 1) === 1;
      for (let i = 0; i <= 5; i++) expect(dark(qr, 8, i)).toBe(bit(i));
      expect(dark(qr, 8, 7)).toBe(bit(6));
      expect(dark(qr, 8, 8)).toBe(bit(7));
      expect(dark(qr, 7, 8)).toBe(bit(8));
      for (let i = 9; i < 15; i++) expect(dark(qr, 14 - i, 8)).toBe(bit(i));
      for (let i = 0; i < 8; i++) expect(dark(qr, n - 1 - i, 8)).toBe(bit(i));
      for (let i = 8; i < 15; i++) expect(dark(qr, 8, n - 15 + i)).toBe(bit(i));
    }
  });

  it('is deterministic and different for different text', () => {
    const a = encodeQr('http://192.168.1.23:8787/#/?pair=a')!;
    expect(encodeQr('http://192.168.1.23:8787/#/?pair=a')).toEqual(a);
    expect(encodeQr('http://192.168.1.23:8787/#/?pair=b')!.modules).not.toEqual(a.modules);
  });

  it('draws the matrix as one path of horizontal runs', () => {
    const qr = encodeQr('JFOX')!;
    const path = qrPath(qr);
    expect(path.startsWith('M0 0h7v1h-7z')).toBe(true);
    const drawn = [...path.matchAll(/h(\d+)v1/g)].reduce((sum, m) => sum + Number(m[1]), 0);
    expect(drawn).toBe(qr.modules.flat().filter(Boolean).length);
  });
});
