import { describe, expect, it } from 'vitest';
import {
  ACTIVITY_FORMAT_VERSION,
  ACTIVITY_HOP_MS,
  MAX_ACTIVITY_FRAMES,
  activityDensity,
  activityDurationMs,
  activityFromIntervals,
  activityToIntervals,
  decodeActivity,
  encodeActivity,
  packActivity,
  unpackActivity,
  type ActivityMap,
  type Interval,
} from '../src/index';
import { fromBase64, toActivityMap, toBase64 } from '../src/activity';
import { sameNumbers } from './support/env';
import { createRandom, minutes, randomDialogue } from './support/synth';

const map = (frames: ArrayLike<number>): ActivityMap => ({ hopMs: ACTIVITY_HOP_MS, frames: Uint8Array.from(frames) });

describe('intervals and maps', () => {
  it('rasterises intervals on the 10 ms grid and reads them back', () => {
    const intervals: Interval[] = [
      [0, 30],
      [50, 60],
      [100, 200],
    ];
    const made = activityFromIntervals(intervals, 250);
    expect(made.hopMs).toBe(10);
    expect(Array.from(made.frames)).toEqual([
      1, 1, 1, 0, 0, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0,
    ]);
    expect(activityToIntervals(made)).toEqual(intervals);
    expect(activityDurationMs(made)).toBe(250);
  });

  it('ends with the last interval when no duration is given', () => {
    expect(activityFromIntervals([[20, 50]]).frames.length).toBe(5);
    expect(activityFromIntervals([]).frames.length).toBe(0);
  });

  it('rounds edges to the nearest frame', () => {
    expect(activityToIntervals(activityFromIntervals([[14, 26]], 100))).toEqual([[10, 30]]);
    expect(activityToIntervals(activityFromIntervals([[15, 24]], 100))).toEqual([]);
  });

  it('tolerates unsorted, overlapping, empty, inverted and non-finite intervals', () => {
    const made = activityFromIntervals(
      [
        [300, 400],
        [0, 100],
        [50, 150],
        [200, 200],
        [500, 450],
        [Number.NaN, 20],
        [-50, 20],
        [700, Infinity],
      ],
      600,
    );
    expect(activityToIntervals(made)).toEqual([
      [0, 150],
      [300, 400],
    ]);
  });

  it('clips to the duration and ignores a nonsensical one', () => {
    expect(activityToIntervals(activityFromIntervals([[0, 500]], 200))).toEqual([[0, 200]]);
    expect(activityFromIntervals([[0, 500]], Number.NaN).frames.length).toBe(50);
    expect(activityFromIntervals([[0, 500]], -3).frames.length).toBe(50);
    expect(activityFromIntervals([[0, 500]], null).frames.length).toBe(50);
  });

  it('never builds a map beyond the limit', () => {
    expect(activityFromIntervals([[0, 1e12]]).frames.length).toBe(MAX_ACTIVITY_FRAMES);
  });

  it('survives a round trip for any map (property)', () => {
    const random = createRandom('round-trip');
    for (let trial = 0; trial < 200; trial++) {
      const frames = new Uint8Array(random.int(0, 400));
      const p = random.next();
      for (let i = 0; i < frames.length; i++) frames[i] = random.chance(p) ? 1 : 0;
      const back = activityFromIntervals(activityToIntervals(map(frames)), frames.length * 10);
      expect(sameNumbers(back.frames, frames)).toBe(true);
    }
  });

  it('gives sorted intervals that do not touch', () => {
    const random = createRandom('sorted');
    const intervals = activityToIntervals(map(randomDialogue(random, { frames: minutes(30), density: 0.2 })));
    expect(intervals.length).toBeGreaterThan(50);
    for (let i = 0; i < intervals.length; i++) {
      expect(intervals[i]![1]).toBeGreaterThan(intervals[i]![0]);
      if (i > 0) expect(intervals[i]![0]).toBeGreaterThan(intervals[i - 1]![1]);
    }
  });

  it('measures density', () => {
    expect(activityDensity(map([]))).toBe(0);
    expect(activityDensity(map([1, 0, 0, 1]))).toBe(0.5);
    expect(activityDensity(map([0, 7, 0, 0]))).toBe(0.25);
  });

  it('takes either form as input and pads or trims to a duration', () => {
    const given = map([0, 1, 1, 0]);
    expect(toActivityMap(given).frames).toBe(given.frames);
    expect(Array.from(toActivityMap(given, 60).frames)).toEqual([0, 1, 1, 0, 0, 0]);
    expect(Array.from(toActivityMap(given, 20).frames)).toEqual([0, 1]);
    expect(Array.from(toActivityMap([[10, 30]], 40).frames)).toEqual([0, 1, 1, 0]);
  });

  it('resamples a map that was made on another hop', () => {
    const coarse: ActivityMap = { hopMs: 40, frames: Uint8Array.from([0, 1, 0]) };
    const fine = toActivityMap(coarse);
    expect(fine.hopMs).toBe(10);
    expect(Array.from(fine.frames)).toEqual([0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0]);
    expect(toActivityMap({ hopMs: Number.NaN, frames: Uint8Array.from([1]) }).hopMs).toBe(10);
  });
});

describe('packed form', () => {
  it('writes the version, the hop, the length and alternating runs', () => {
    expect(Array.from(packActivity(map([0, 0, 1, 1, 1, 0])))).toEqual([ACTIVITY_FORMAT_VERSION, 10, 6, 2, 3, 1]);
    // A map that begins with activity has an empty first run.
    expect(Array.from(packActivity(map([1, 1, 0])))).toEqual([1, 10, 3, 0, 2, 1]);
    expect(Array.from(packActivity(map([])))).toEqual([1, 10, 0]);
    expect(Array.from(packActivity(map([0, 0, 0])))).toEqual([1, 10, 3, 3]);
  });

  it('uses more bytes only for long runs', () => {
    const frames = new Uint8Array(300);
    frames.fill(1, 200);
    expect(Array.from(packActivity(map(frames)))).toEqual([1, 10, 0xac, 0x02, 0xc8, 0x01, 100]);
  });

  it('survives a round trip for any map (property)', () => {
    const random = createRandom('pack');
    for (let trial = 0; trial < 300; trial++) {
      const frames = new Uint8Array(random.int(0, 3000));
      const p = random.next() ** 2;
      let state = random.chance(0.5);
      for (let i = 0; i < frames.length; i++) {
        if (random.chance(p)) state = !state;
        frames[i] = state ? 1 : 0;
      }
      const given = map(frames);
      const unpacked = unpackActivity(packActivity(given));
      const decoded = decodeActivity(encodeActivity(given));
      expect(unpacked?.hopMs).toBe(10);
      expect(decoded?.hopMs).toBe(10);
      expect(sameNumbers(unpacked!.frames, frames)).toBe(true);
      expect(sameNumbers(decoded!.frames, frames)).toBe(true);
    }
  });

  it('normalises any non-zero byte to 1', () => {
    expect(unpackActivity(packActivity(map([0, 9, 255, 0])))?.frames).toEqual(Uint8Array.from([0, 1, 1, 0]));
  });

  it('keeps a two-hour film small', () => {
    const random = createRandom('size');
    const film = map(randomDialogue(random, { frames: minutes(120), density: 0.15 }));
    const text = encodeActivity(film);
    // 720 000 frames, 90 KB as a bit map: a few kilobytes as runs.
    expect(text.length).toBeLessThan(12_000);
    expect(sameNumbers(decodeActivity(text)!.frames, film.frames)).toBe(true);
    expect(text).toMatch(/^[A-Za-z0-9+/]+=*$/);
  });

  it('returns null for anything that is not a packed map', () => {
    const good = packActivity(map([0, 0, 1, 1, 1, 0]));
    expect(unpackActivity(good)).not.toBeNull();
    // Another version.
    expect(unpackActivity(Uint8Array.from([2, 10, 6, 2, 3, 1]))).toBeNull();
    // Cut short, and with something left over.
    expect(unpackActivity(good.subarray(0, good.length - 1))).toBeNull();
    expect(unpackActivity(Uint8Array.from([...good, 0]))).toBeNull();
    // Runs beyond the declared length.
    expect(unpackActivity(Uint8Array.from([1, 10, 6, 2, 5]))).toBeNull();
    // An empty run in the middle.
    expect(unpackActivity(Uint8Array.from([1, 10, 6, 2, 0, 4]))).toBeNull();
    // A hop of zero, a varint that never ends, nothing at all.
    expect(unpackActivity(Uint8Array.from([1, 0, 1, 1]))).toBeNull();
    expect(unpackActivity(Uint8Array.from([1, 10, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80]))).toBeNull();
    expect(unpackActivity(new Uint8Array(0))).toBeNull();
    expect(unpackActivity(Uint8Array.from([1, 10]))).toBeNull();
    // A number spelled the long way: every map has exactly one packed form.
    expect(unpackActivity(Uint8Array.from([1, 10, 6, 0x82, 0x00, 3, 1]))).toBeNull();
  });

  it('refuses a length that would blow up memory', () => {
    // Declares 2^34 frames in a handful of bytes.
    expect(unpackActivity(Uint8Array.from([1, 10, 0x80, 0x80, 0x80, 0x80, 0x40, 1]))).toBeNull();
  });

  it('never throws on arbitrary bytes or text (fuzz)', () => {
    const random = createRandom('fuzz');
    for (let trial = 0; trial < 3000; trial++) {
      const bytes = new Uint8Array(random.int(0, 40));
      for (let i = 0; i < bytes.length; i++) bytes[i] = random.chance(0.3) ? random.int(0, 12) : random.int(0, 255);
      if (bytes.length > 0 && random.chance(0.7)) bytes[0] = 1;
      const result = unpackActivity(bytes);
      if (result) expect(packActivity(result)).toEqual(bytes);
      let text = '';
      for (let i = 0; i < random.int(0, 24); i++) text += String.fromCharCode(random.int(32, 300));
      expect(() => decodeActivity(text)).not.toThrow();
    }
    expect(decodeActivity('')).toBeNull();
    expect(decodeActivity('not base64 !!')).toBeNull();
    expect(decodeActivity(undefined as unknown as string)).toBeNull();
  });
});

describe('base64', () => {
  const bytes = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

  it('encodes the standard test vectors', () => {
    const vectors: Array<[string, string]> = [
      ['', ''],
      ['f', 'Zg=='],
      ['fo', 'Zm8='],
      ['foo', 'Zm9v'],
      ['foob', 'Zm9vYg=='],
      ['fooba', 'Zm9vYmE='],
      ['foobar', 'Zm9vYmFy'],
    ];
    for (const [plain, encoded] of vectors) {
      expect(toBase64(bytes(plain))).toBe(encoded);
      expect(fromBase64(encoded)).toEqual(bytes(plain));
    }
  });

  it('reads unpadded and URL-safe text, and refuses the rest', () => {
    expect(fromBase64('Zm9vYg')).toEqual(bytes('foob'));
    expect(fromBase64('-_8')).toEqual(Uint8Array.from([0xfb, 0xff]));
    expect(fromBase64('+/8=')).toEqual(Uint8Array.from([0xfb, 0xff]));
    expect(fromBase64('Zm9v\n')).toBeNull();
    expect(fromBase64('Z')).toBeNull();
    expect(fromBase64('Zg===')).toBeNull();
    expect(fromBase64('Zm9v文')).toBeNull();
  });

  it('survives a round trip for any bytes (property)', () => {
    const random = createRandom('base64');
    for (let trial = 0; trial < 200; trial++) {
      const data = new Uint8Array(random.int(0, 200));
      for (let i = 0; i < data.length; i++) data[i] = random.int(0, 255);
      expect(fromBase64(toBase64(data))).toEqual(data);
    }
    const large = new Uint8Array(100_000).map((_, i) => (i * 131) & 255);
    expect(sameNumbers(fromBase64(toBase64(large))!, large)).toBe(true);
  });
});
