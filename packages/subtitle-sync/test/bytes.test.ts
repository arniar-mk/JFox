import { describe, expect, it, vi } from 'vitest';
import { asBytes, concatBytes, platformUtf8Decoder, utf8DecodeFallback } from '../src/bytes';
import { fromBase64, fromHex, toBase64, toHex, utf8Decode, utf8Encode } from '../src/index';
import { createRandom, platform } from './helpers';

const bytes = (...values: number[]) => Uint8Array.from(values);

describe('hex', () => {
  it('writes lowercase and reads it back', () => {
    expect(toHex(bytes(0, 1, 15, 16, 171, 255))).toBe('00010f10abff');
    expect(fromHex('00010f10abff')).toEqual(bytes(0, 1, 15, 16, 171, 255));
    expect(toHex(bytes())).toBe('');
    expect(fromHex('')).toEqual(bytes());
  });

  it('reads the canonical spelling only', () => {
    expect(fromHex('AB')).toBeNull();
    expect(fromHex('abc')).toBeNull();
    expect(fromHex('zz')).toBeNull();
    expect(fromHex('0x')).toBeNull();
    expect(fromHex(' 00')).toBeNull();
    expect(fromHex('０0')).toBeNull();
  });

  it('round-trips random bytes', () => {
    const random = createRandom(11);
    for (let round = 0; round < 200; round++) {
      const value = random.bytes(random.int(70));
      expect(fromHex(toHex(value))).toEqual(value);
    }
  });
});

describe('base64', () => {
  it('matches the vectors of RFC 4648', () => {
    const vectors: [string, string][] = [
      ['', ''],
      ['f', 'Zg=='],
      ['fo', 'Zm8='],
      ['foo', 'Zm9v'],
      ['foob', 'Zm9vYg=='],
      ['fooba', 'Zm9vYmE='],
      ['foobar', 'Zm9vYmFy'],
    ];
    for (const [text, encoded] of vectors) {
      expect(toBase64(utf8Encode(text))).toBe(encoded);
      expect(fromBase64(encoded)).toEqual(utf8Encode(text));
    }
    expect(toBase64(bytes(0xfb, 0xff, 0xfe))).toBe('+//+');
    expect(fromBase64('+//+')).toEqual(bytes(0xfb, 0xff, 0xfe));
  });

  it('refuses every spelling but the canonical one', () => {
    expect(fromBase64('Zg')).toBeNull(); // padding left out
    expect(fromBase64('Zg=')).toBeNull();
    expect(fromBase64('Zg===')).toBeNull();
    expect(fromBase64('Zm9v\n')).toBeNull();
    expect(fromBase64(' Zm9v')).toBeNull();
    expect(fromBase64('-__-')).toBeNull(); // the URL alphabet
    expect(fromBase64('Zh==')).toBeNull(); // bits set that no byte uses
    expect(fromBase64('Zm9=')).toBeNull();
    expect(fromBase64('Zg==Zg==')).toBeNull(); // padding in the middle
    expect(fromBase64('=Zm9')).toBeNull();
    expect(fromBase64('====')).toBeNull();
    expect(fromBase64('Zm9é')).toBeNull();
    expect(fromBase64('Ｚm9v')).toBeNull();
  });

  it('round-trips random bytes', () => {
    const random = createRandom(12);
    for (let round = 0; round < 300; round++) {
      const value = random.bytes(random.int(100));
      expect(fromBase64(toBase64(value))).toEqual(value);
    }
  });

  it('gives every byte string exactly one spelling', () => {
    const random = createRandom(13);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    let accepted = 0;
    for (let round = 0; round < 4000; round++) {
      const length = 4 * (1 + random.int(3));
      let text = '';
      for (let i = 0; i < length; i++) {
        // Padding is drawn mostly at the end, or hardly any sample would be valid.
        text += i >= length - 2 && random.chance(0.4) ? '=' : alphabet[random.int(alphabet.length)]!;
      }
      const decoded = fromBase64(text);
      if (decoded === null) continue;
      accepted++;
      expect(toBase64(decoded)).toBe(text);
    }
    expect(accepted).toBeGreaterThan(200);
  });
});

const encoder = new platform.TextEncoder();
const fatal = new platform.TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
/** The platform's strict decoder, as the reference for what is well-formed. */
const reference = (value: Uint8Array): string | null => {
  try {
    return fatal.decode(value);
  } catch {
    return null;
  }
};

/** A string of code units of every length class, with lone surrogates now and then. */
const randomText = (random: ReturnType<typeof createRandom>, length: number): string => {
  let text = '';
  for (let i = 0; i < length; i++) {
    const roll = random.next();
    if (roll < 0.4) text += String.fromCharCode(random.int(0x80));
    else if (roll < 0.55) text += String.fromCharCode(0x80 + random.int(0x780));
    else if (roll < 0.85) text += String.fromCharCode(0x4e00 + random.int(0x5000));
    else if (roll < 0.95) text += String.fromCodePoint(0x10000 + random.int(0x100000));
    else text += String.fromCharCode(0xd800 + random.int(0x800));
  }
  return text;
};

describe('utf8Encode', () => {
  it('encodes one, two, three and four byte characters', () => {
    expect(utf8Encode('A')).toEqual(bytes(0x41));
    expect(utf8Encode('é')).toEqual(bytes(0xc3, 0xa9));
    expect(utf8Encode('雨')).toEqual(bytes(0xe9, 0x9b, 0xa8));
    expect(utf8Encode('𠮷')).toEqual(bytes(0xf0, 0xa0, 0xae, 0xb7));
    expect(utf8Encode('')).toEqual(bytes());
  });

  it('encodes as the platform does, lone surrogates included', () => {
    const random = createRandom(21);
    for (let round = 0; round < 300; round++) {
      const text = randomText(random, random.int(40));
      expect(utf8Encode(text)).toEqual(encoder.encode(text));
    }
    expect(utf8Encode('\ud800')).toEqual(bytes(0xef, 0xbf, 0xbd));
    expect(utf8Encode('a\udc00b')).toEqual(bytes(0x61, 0xef, 0xbf, 0xbd, 0x62));
  });
});

// The same cases for the decoder in use and for the library's own, which is used where the platform has none.
const decoders: readonly (readonly [name: string, decode: (value: Uint8Array) => string | null])[] = [
  ['utf8Decode', utf8Decode],
  ['the library’s own decoder', utf8DecodeFallback],
];

for (const [name, decode] of decoders) {
  describe(name, () => {
    it('decodes what it encodes', () => {
      const text = '好久不见。お久しぶりです。 JFX-204 𠮷 é';
      expect(decode(utf8Encode(text))).toBe(text);
      expect(decode(bytes())).toBe('');
    });

    it('refuses malformed input', () => {
      const malformed: number[][] = [
        [0x80], // a continuation byte alone
        [0xc3], // cut off
        [0xe9, 0x9b],
        [0xf0, 0xa0, 0xae],
        [0xc0, 0x80], // overlong
        [0xc1, 0xbf],
        [0xe0, 0x80, 0x80],
        [0xe0, 0x9f, 0xbf],
        [0xf0, 0x80, 0x80, 0x80],
        [0xf0, 0x8f, 0xbf, 0xbf],
        [0xed, 0xa0, 0x80], // a surrogate
        [0xed, 0xbf, 0xbf],
        [0xf4, 0x90, 0x80, 0x80], // past U+10FFFF
        [0xf5, 0x80, 0x80, 0x80],
        [0xff],
        [0xfe],
        [0xc3, 0x28], // a lead byte followed by ASCII
        [0x41, 0xe9, 0x9b, 0x41],
      ];
      for (const sample of malformed) {
        expect(decode(Uint8Array.from(sample)), sample.map((b) => b.toString(16)).join(' ')).toBeNull();
      }
    });

    it('accepts the edges of every range', () => {
      const edges = [0x7f, 0x80, 0x7ff, 0x800, 0xd7ff, 0xe000, 0xfffd, 0xffff, 0x10000, 0x10ffff];
      for (const point of edges) {
        const text = String.fromCodePoint(point);
        expect(decode(encoder.encode(text))).toBe(text);
      }
    });

    it('keeps a byte order mark as a character', () => {
      expect(decode(bytes(0xef, 0xbb, 0xbf, 0x41))).toBe('﻿A');
    });

    it('accepts exactly what a fatal platform decoder accepts', () => {
      const random = createRandom(22);
      let valid = 0;
      for (let round = 0; round < 1500; round++) {
        // Valid text with a few bytes changed, dropped or inserted: close to the line on both sides.
        const sample = Array.from(
          encoder.encode(randomText(random, 1 + random.int(12)).replace(/[\ud800-\udfff]/g, '')),
        );
        const edits = random.int(3);
        for (let edit = 0; edit < edits && sample.length > 0; edit++) {
          const at = random.int(sample.length);
          const roll = random.next();
          if (roll < 0.4) sample[at] = random.int(256);
          else if (roll < 0.7) sample.splice(at, 1);
          else sample.splice(at, 0, random.int(256));
        }
        const value = Uint8Array.from(sample);
        const expected = reference(value);
        if (expected !== null) valid++;
        expect(decode(value), toHex(value)).toBe(expected);
      }
      expect(valid).toBeGreaterThan(300);
      expect(valid).toBeLessThan(1200);
    });

    it('decodes long text, with a character of two code units across every chunk edge', () => {
      for (const lead of [0, 1, 2, 3]) {
        const text = 'a'.repeat(lead) + '𠮷字'.repeat(6000);
        expect(decode(encoder.encode(text))).toBe(text);
      }
      const ascii = 'JFX-204 '.repeat(5000);
      expect(decode(encoder.encode(ascii))).toBe(ascii);
    });

    it('decodes the bytes of a view, not the buffer under it', () => {
      const whole = encoder.encode('[好久不见。]');
      expect(decode(whole.subarray(1, whole.length - 1))).toBe('好久不见。');
      expect(decode(whole.subarray(1, 2))).toBeNull();
    });
  });
}

describe('the decoder in use', () => {
  type Decoder = { decode(input: Uint8Array): string };
  const prototypeOf = (constructor: unknown) => (constructor as { prototype: Decoder }).prototype;

  it('is the platform’s TextDecoder when there is one', () => {
    // The first call chooses the decoder (and probes it); count only what comes after.
    utf8Decode(bytes());
    const spy = vi.spyOn(prototypeOf(platform.TextDecoder), 'decode');
    try {
      expect(utf8Decode(utf8Encode('外面雨很大。'))).toBe('外面雨很大。');
      expect(utf8Decode(bytes(0xc0, 0x80))).toBeNull();
      expect(spy).toHaveBeenCalledTimes(2);
    } finally {
      spy.mockRestore();
    }
  });

  it('is asked for UTF-8, fatal, with the byte order mark kept', () => {
    const asked: unknown[] = [];
    class Recording {
      private readonly inner: Decoder;
      constructor(label: string, options: { fatal: boolean; ignoreBOM: boolean }) {
        asked.push([label, options]);
        this.inner = new platform.TextDecoder(label, options);
      }
      decode(input: Uint8Array): string {
        return this.inner.decode(input);
      }
    }
    const decode = platformUtf8Decoder(Recording)!;
    expect(decode).not.toBeNull();
    expect(asked[0]).toEqual(['utf-8', { fatal: true, ignoreBOM: true }]);
    expect(decode(utf8Encode('谢谢。'))).toBe('谢谢。');
  });

  it('is the library’s own when the platform has none, or one that reads differently', () => {
    const variant = (options: { fatal: boolean; ignoreBOM: boolean }) =>
      class {
        private readonly inner = new platform.TextDecoder('utf-8', options);
        decode(input: Uint8Array): string {
          return this.inner.decode(input);
        }
      };
    const refusing = class {
      constructor() {
        throw new RangeError('The "utf-8" encoding is not supported');
      }
    };
    const lenient = variant({ fatal: false, ignoreBOM: true }); // U+FFFD for what it cannot read
    const stripping = variant({ fatal: true, ignoreBOM: false }); // drops a byte order mark
    for (const candidate of [undefined, null, 'TextDecoder', {}, refusing, lenient, stripping]) {
      expect(platformUtf8Decoder(candidate), String(candidate)).toBeNull();
    }
    expect(platformUtf8Decoder(variant({ fatal: true, ignoreBOM: true }))).not.toBeNull();
  });

  it('asks the library’s own decoder when the platform’s throws for a reason of its own', () => {
    // Reads the short probes, then fails on anything longer (as one might on shared memory).
    const limited = class {
      decode(input: Uint8Array): string {
        if (input.length > 8) throw new TypeError('not this buffer');
        return fatal.decode(input);
      }
    };
    const decode = platformUtf8Decoder(limited)!;
    expect(decode).not.toBeNull();
    const text = '还有二十分钟。';
    expect(decode(utf8Encode(text))).toBe(text);
    expect(decode(Uint8Array.from([...utf8Encode(text), 0xff]))).toBeNull();
  });
});

describe('asBytes', () => {
  it('passes a Uint8Array through and wraps other views and buffers without copying', () => {
    const value = bytes(1, 2, 3, 4);
    expect(asBytes(value)).toBe(value);
    const view = new DataView(value.buffer, 1, 2);
    expect(asBytes(view)).toEqual(bytes(2, 3));
    expect(asBytes(view)!.buffer).toBe(value.buffer);
    expect(asBytes(value.buffer)).toEqual(value);
  });

  it('is null for anything that is not bytes', () => {
    expect(asBytes('text')).toBeNull();
    expect(asBytes([1, 2, 3])).toBeNull();
    expect(asBytes(null)).toBeNull();
    expect(asBytes(undefined)).toBeNull();
    expect(asBytes({ length: 3 })).toBeNull();
  });
});

describe('concatBytes', () => {
  it('joins in order', () => {
    expect(concatBytes(bytes(1), bytes(), bytes(2, 3))).toEqual(bytes(1, 2, 3));
    expect(concatBytes()).toEqual(bytes());
  });
});
