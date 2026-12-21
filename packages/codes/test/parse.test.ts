import { describe, expect, it } from 'vitest';
import {
  CONTENT_ID_KEY_PREFIX,
  contentIdKey,
  formatCode,
  normalizeCode,
  parseCode,
  PLAIN_VARIANT,
  type ParsedCode,
} from '../src/index';

const parsed = (
  input: string,
  ...rest: Parameters<typeof parseCode> extends [string, ...infer R] ? R : never
): ParsedCode => {
  const result = parseCode(input, ...rest);
  if (!result) throw new Error(`nothing read from "${input}"`);
  return result;
};
const keyOf = (input: string): string | null => parseCode(input)?.key ?? null;

describe('parseCode: the canonical key', () => {
  it('reads a code written the canonical way', () => {
    const result = parsed('JFX-204');
    expect(result.key).toBe('JFX-204');
    expect(result.code).toEqual({ key: 'JFX-204', label: 'JFX', number: 204, written: 'JFX-204' });
    expect(result.contentId).toBeNull();
    expect(result.guesses).toEqual([]);
    expect(result.variant).toEqual(PLAIN_VARIANT);
    expect(result.evidence).toEqual([]);
    expect(result.ignored).toEqual([]);
    expect(result.notes).toEqual([]);
    expect(result.span).toEqual({ start: 0, end: 7 });
    expect(result.confidence).toBe(0.99);
  });

  it('is indifferent to case', () => {
    for (const input of ['jfx-204', 'Jfx-204', 'jFX-204', 'JFX-204']) expect(keyOf(input)).toBe('JFX-204');
  });

  it('puts in the hyphen that was left out or written as something else', () => {
    for (const input of [
      'JFX204',
      'jfx204',
      'JFX_204',
      'jfx_204',
      'JFX 204',
      'jfx 204',
      'JFX.204',
      'JFX - 204',
      'JFX -204',
    ]) {
      expect(keyOf(input), input).toBe('JFX-204');
    }
  });

  it('takes every kind of dash for the hyphen', () => {
    for (const dash of ['‐', '‑', '‒', '–', '—', '―', '−', '－', '﹣']) {
      expect(keyOf(`JFX${dash}204`), `U+${dash.charCodeAt(0).toString(16)}`).toBe('JFX-204');
    }
  });

  it('drops zeros in front of the number down to three digits', () => {
    expect(keyOf('JFX-00204')).toBe('JFX-204');
    expect(keyOf('JFX-0204')).toBe('JFX-204');
    expect(keyOf('jfx00204')).toBe('JFX-204');
    expect(keyOf('JFX-00012')).toBe('JFX-012');
    expect(keyOf('JFX-012')).toBe('JFX-012');
    expect(keyOf('JFX-000')).toBe('JFX-000');
    expect(parsed('JFX-00204').notes).toContain('padded');
    expect(parsed('JFX-012').notes).not.toContain('padded');
  });

  it('pads a two-digit number to three and says so', () => {
    const result = parsed('JFX-83');
    expect(result.key).toBe('JFX-083');
    expect(result.code?.number).toBe(83);
    expect(result.notes).toContain('short-number');
  });

  it('keeps numbers of four and five digits as they are', () => {
    expect(keyOf('KTR-1024')).toBe('KTR-1024');
    expect(keyOf('KTR-10240')).toBe('KTR-10240');
    expect(keyOf('ktr1024')).toBe('KTR-1024');
  });

  it('takes a six-digit number only when a hyphen sets it off', () => {
    expect(keyOf('ABC-070807')).toBe('ABC-70807');
    expect(keyOf('ABC-123456')).toBe('ABC-123456');
    expect(keyOf('abc123456')).toBeNull();
    expect(keyOf('ABC 123456')).toBeNull();
    expect(keyOf('ABC-12345678')).toBeNull();
  });

  it('accepts labels of two to eight letters', () => {
    expect(keyOf('KT-101')).toBe('KT-101');
    expect(keyOf('ABCDEFGH-101')).toBe('ABCDEFGH-101');
    expect(keyOf('ABCDEFGHI-101')).toBeNull();
    expect(keyOf('A-101')).toBeNull();
  });

  it('accepts a digit inside a label only with a real separator', () => {
    expect(keyOf('J2X-012')).toBe('J2X-012');
    expect(keyOf('j2x_012')).toBe('J2X-012');
    expect(keyOf('j2x012')).toBeNull();
    expect(keyOf('J2X 012')).toBeNull();
  });

  it('remembers how the code was written', () => {
    expect(parsed('ｊｆｘ００２０４').code?.written).toBe('jfx00204');
    expect(parsed('jfx - 204').code?.written).toBe('jfx - 204');
  });

  it('returns null when there is no code', () => {
    for (const input of ['', '   ', 'JFX', '204', 'JFX-', '-204', 'J-204', 'JFX-2', '雨夜的车站']) {
      expect(parseCode(input), JSON.stringify(input)).toBeNull();
    }
  });

  it('does not take numbers that run on for a code', () => {
    expect(parseCode('JFX-12345678')).toBeNull();
    expect(parseCode('jfx2026121300')).toBeNull();
  });

  it('answers null for anything that is not a string', () => {
    for (const value of [null, undefined, 204, {}, ['JFX-204']]) {
      expect(parseCode(value as unknown as string)).toBeNull();
      expect(normalizeCode(value as unknown as string)).toBeNull();
    }
  });
});

describe('parseCode: full-width and other forms of the same characters', () => {
  it('reads full-width letters, digits and hyphen', () => {
    const result = parsed('ＪＦＸ－２０４');
    expect(result.key).toBe('JFX-204');
    expect(result.span).toEqual({ start: 0, end: 7 });
    expect(result.confidence).toBe(0.99);
  });

  it('reads the long-vowel mark a Japanese keyboard types for a hyphen', () => {
    expect(keyOf('ＪＦＸー２０４')).toBe('JFX-204');
    expect(keyOf('JFXｰ204')).toBe('JFX-204');
  });

  it('reads full-width spaces, underscores and brackets', () => {
    expect(keyOf('ＪＦＸ　２０４')).toBe('JFX-204');
    expect(keyOf('ＪＦＸ＿２０４')).toBe('JFX-204');
    expect(keyOf('［ＪＦＸ－２０４］')).toBe('JFX-204');
    expect(keyOf('【ＪＦＸ－２０４】')).toBe('JFX-204');
  });

  it('ignores characters that cannot be seen', () => {
    expect(keyOf('JFX​-​204')).toBe('JFX-204');
    expect(keyOf('﻿JFX-204')).toBe('JFX-204');
    expect(keyOf('JF­X-204')).toBe('JFX-204');
  });

  it('reports the span in the offsets of the text as given', () => {
    const input = '《雨夜》​ＪＦＸ－２０４Ｃ';
    const result = parsed(input);
    expect(input.slice(result.span.start, result.span.end)).toBe('ＪＦＸ－２０４');
    expect(result.variant.subtitled).toBe(true);
    const [evidence] = result.evidence;
    expect(input.slice(evidence!.start, evidence!.end)).toBe('Ｃ');
    expect(evidence!.text).toBe('C');
  });

  it('keeps offsets right behind characters outside the basic plane', () => {
    const input = `${String.fromCodePoint(0x20bb7)}野家 JFX-204`;
    const result = parsed(input);
    expect(input.slice(result.span.start, result.span.end)).toBe('JFX-204');
    expect(result.ignored).toEqual([
      { text: `${String.fromCodePoint(0x20bb7)}野家`, reason: 'text', start: 0, end: 4 },
    ]);
  });
});

describe('parseCode: content IDs', () => {
  it('records a numeric-prefixed content ID as it is and does not convert it', () => {
    const result = parsed('118jfx00204');
    expect(result.code).toBeNull();
    expect(result.contentId).toEqual({ value: '118jfx00204', prefix: '118', label: 'JFX', number: 204 });
    expect(result.key).toBe('cid:118jfx00204');
    expect(result.key).toBe(contentIdKey('118jfx00204'));
    expect(result.key.startsWith(CONTENT_ID_KEY_PREFIX)).toBe(true);
    expect(result.notes).toEqual(['content-id-only']);
    expect(result.confidence).toBeGreaterThanOrEqual(0.9);
  });

  it('offers what to look up, never as the identity', () => {
    expect(parsed('118jfx00204').guesses).toEqual(['JFX-204', '118JFX-204']);
    expect(parsed('1jfx00204').guesses).toEqual(['JFX-204', '1JFX-204']);
  });

  it('reads the form with a letter and an underscore in front', () => {
    const result = parsed('h_1234jfx00204');
    expect(result.contentId).toEqual({ value: 'h_1234jfx00204', prefix: 'h_1234', label: 'JFX', number: 204 });
    expect(result.guesses).toEqual(['JFX-204', '1234JFX-204']);
    expect(result.span).toEqual({ start: 0, end: 14 });
  });

  it('lower-cases the value', () => {
    expect(parsed('118JFX00204').contentId?.value).toBe('118jfx00204');
    expect(parsed('１１８ｊｆｘ００２０４').contentId?.value).toBe('118jfx00204');
  });

  it('is less sure of one that is not zero-padded or not lower case', () => {
    const padded = parsed('see 118jfx00204 here').confidence;
    expect(parsed('see 118jfx204 here').confidence).toBeLessThan(padded);
    expect(parsed('see 118JFX00204 here').confidence).toBeLessThan(padded);
  });

  it('keeps a content ID beside the code it is written with', () => {
    const result = parsed('JFX-204 (118jfx00204).mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.code?.key).toBe('JFX-204');
    expect(result.contentId?.value).toBe('118jfx00204');
    expect(result.notes).not.toContain('content-id-only');
    expect(result.ignored.map((part) => part.reason)).toEqual(['extension']);
  });

  it('finds the two together in either order', () => {
    const result = parsed('118jfx00204 jfx-204');
    expect(result.key).toBe('JFX-204');
    expect(result.contentId?.value).toBe('118jfx00204');
  });

  it('does not attach a content ID that is about something else', () => {
    const result = parsed('JFX-204 300ktr00101.mp4');
    expect(result.key).toBe('JFX-204');
    expect(result.contentId).toBeNull();
    expect(result.ignored).toContainEqual({ text: '300ktr00101', reason: 'other-code', start: 8, end: 19 });
    expect(result.notes).toContain('competing-code');
  });

  it('reads the suffix of a content ID like that of a code', () => {
    const result = parsed('118jfx00204c.mp4');
    expect(result.contentId?.value).toBe('118jfx00204');
    expect(result.variant.subtitled).toBe(true);
  });

  it('takes a padded number without digits in front for a code', () => {
    const result = parsed('jfx00204');
    expect(result.key).toBe('JFX-204');
    expect(result.contentId).toBeNull();
    expect(result.notes).toEqual(expect.arrayContaining(['compact', 'padded']));
  });

  it('reads digits in front of a hyphenated code as part of the label', () => {
    const result = parsed('300JFX-204');
    expect(result.key).toBe('300JFX-204');
    expect(result.code).toMatchObject({ label: '300JFX', number: 204 });
    expect(result.contentId).toBeNull();
    expect(result.guesses).toEqual(['JFX-204']);
    expect(result.notes).toContain('digit-led-label');
  });

  it('never gives two different works one key by rule', () => {
    const keys = ['JFX-204', '300JFX-204', '118jfx00204', 'h_1234jfx00204', '3JFX-204'].map(keyOf);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe('parseCode: confidence', () => {
  const confidence = (input: string): number => parsed(input, { minConfidence: 0 }).confidence;

  it('stays within 0.01 and 0.99 with two decimals', () => {
    for (const input of ['JFX-204', 'jfx 204 x', 'ab12', 'JFX-204xyz', '118jfx204', 'Jfx.20']) {
      const value = confidence(input);
      expect(value).toBeGreaterThanOrEqual(0.01);
      expect(value).toBeLessThanOrEqual(0.99);
      expect(Math.round(value * 100)).toBeCloseTo(value * 100, 9);
    }
  });

  it('ranks the ways of writing a code inside other text', () => {
    const inText = (code: string): number => confidence(`雨夜 ${code} 车站`);
    expect(inText('JFX-204')).toBeGreaterThan(inText('jfx-204'));
    expect(inText('jfx-204')).toBeGreaterThan(inText('JFX204'));
    expect(inText('JFX204')).toBeGreaterThan(inText('JFX_204'));
    expect(inText('JFX_204')).toBeGreaterThan(inText('jfx204'));
    expect(inText('jfx204')).toBeGreaterThan(inText('JFX 204'));
    expect(inText('JFX 204')).toBeGreaterThan(inText('jfx 204'));
    expect(inText('JFX-204')).toBeGreaterThan(inText('JFX-2040'));
    expect(inText('JFX-204')).toBeGreaterThan(inText('JF-204'));
    expect(inText('JFX-204')).toBeGreaterThan(inText('JFX-20'));
  });

  it('reads a word and a number as a code only when that is all there is', () => {
    expect(parseCode('jfx 204')?.confidence).toBe(0.58);
    expect(parseCode('JFX 204.mp4')?.confidence).toBe(0.65);
    expect(parseCode('JFX.204.1080p.mkv')?.key).toBe('JFX-204');
    expect(parseCode('holiday 2026.mp4')).toBeNull();
    expect(parseCode('trip 1999')).toBeNull();
    expect(parseCode('Error 404 occurred')).toBeNull();
    expect(parseCode('jfx-2026')?.key).toBe('JFX-2026');
  });

  it('is surer when the text is nothing but the code', () => {
    expect(confidence('jfx 204')).toBeGreaterThan(confidence('jfx 204 车站'));
    expect(confidence('jfx204')).toBeGreaterThan(confidence('雨夜 jfx204'));
    expect(confidence('JFX-204 [1080p].mp4')).toBe(confidence('JFX-204'));
  });

  it('can be acted on for the usual forms and asks for the weak ones', () => {
    for (const input of ['JFX-204', 'jfx-204', 'jfx204', 'JFX204', 'jfx_204', 'JFX-00204', 'JFX-204-C.mp4']) {
      expect(confidence(input), input).toBeGreaterThanOrEqual(0.8);
    }
    for (const input of ['雨夜 jfx 204 车站', '雨夜 Jfx204 车站', 'ab12', '雨夜 JFX-20 车站']) {
      expect(confidence(input), input).toBeLessThan(0.6);
    }
  });

  it('drops when letters after the number mean nothing known', () => {
    expect(confidence('JFX-204R')).toBeLessThan(confidence('JFX-204'));
    expect(confidence('JFX-204xyz')).toBeLessThan(confidence('JFX-204R'));
    expect(parsed('JFX-204x9').ignored).toEqual([{ text: 'x9', reason: 'suffix', start: 7, end: 9 }]);
    expect(parsed('JFX-204x9').notes).toEqual(['unknown-suffix']);
  });

  it('is never sure of a number that runs long, looks like a year, or a label that runs long', () => {
    const cases: Array<[input: string, note: string]> = [
      ['KTR-123456', 'long-number'],
      ['KTR-1234567', 'long-number'],
      ['ktr-1234567', 'long-number'],
      ['XYZ-1950', 'year-like-number'],
      ['XYZ-2024', 'year-like-number'],
      ['XYZ-2099', 'year-like-number'],
      ['JFX-2026', 'year-like-number'],
      ['Summer-2024.mp4', 'year-like-number'],
      ['ABCDEFG-001', 'long-label'],
      ['ABCDEFGH-101', 'long-label'],
      ['abcdefg001', 'long-label'],
    ];
    for (const [input, note] of cases) {
      const result = parsed(input);
      expect(result.confidence, input).toBe(0.7);
      expect(result.notes, input).toContain(note);
    }
    expect(parsed('雨夜 XYZ-2024 车站').confidence).toBe(0.7);
    expect(parsed('ABCDEFGH-12345').notes).toEqual(['long-label']);
    // What was below the cap stays where it was.
    expect(confidence('雨夜 jfx_2024 车站')).toBe(0.62);
    expect(confidence('JFX 2024')).toBe(0.61);
  });

  it('leaves the cap off the neighbours of those shapes', () => {
    for (const input of ['KTR-12345', 'XYZ-1949', 'XYZ-2100', 'XYZ-02024', 'ABCDEF-001', 'XYZ-204']) {
      const result = parsed(input);
      expect(result.confidence, input).toBe(0.99);
      for (const note of ['long-number', 'year-like-number', 'long-label'])
        expect(result.notes, input).not.toContain(note);
    }
  });

  it('trusts those shapes when the label is known', () => {
    for (const [input, label] of [
      ['XYZ-2024', 'XYZ'],
      ['KTR-1234567', 'KTR'],
      ['ABCDEFG-001', 'ABCDEFG'],
    ]) {
      const result = parsed(input!, { labels: [label!] });
      expect(result.confidence, input).toBe(0.99);
      expect(result.notes, input).toEqual(['known-label']);
    }
  });

  it('prefers a plain code to one of those shapes beside it', () => {
    expect(parsed('jfx-204 XYZ-2024').key).toBe('JFX-204');
    expect(parsed('XYZ-2024 jfx-204').key).toBe('JFX-204');
    expect(parsed('jfx-204 ABCDEFG-001').key).toBe('JFX-204');
    // A year-like code is still read when it is all there is.
    expect(normalizeCode('xyz2024')).toBe('XYZ-2024');
  });

  it('holds back readings below the threshold', () => {
    expect(parseCode('雨夜 jfx 204 车站')).toBeNull();
    expect(parseCode('雨夜 jfx 204 车站', { minConfidence: 0.3 })?.key).toBe('JFX-204');
    expect(parseCode('雨夜 jfx 204 车站', { minConfidence: 0.3 })?.confidence).toBeLessThan(0.5);
    expect(parseCode('JFX-204', { minConfidence: 0.99 })?.key).toBe('JFX-204');
    expect(parseCode('JFX-204', { minConfidence: 1 })).toBeNull();
    expect(parseCode('雨夜 Jfx.20 车站', { minConfidence: 0.3 })).toBeNull();
    expect(parseCode('雨夜 Jfx.20 车站', { minConfidence: 0 })?.key).toBe('JFX-020');
    expect(parseCode('JFX-204', { minConfidence: Number.NaN })?.key).toBe('JFX-204');
  });
});

describe('parseCode: words that are not labels', () => {
  it('does not read units, formats, counters and camera prefixes as labels', () => {
    const inputs = [
      'IMG_1234.jpg',
      'DSC_0042.JPG',
      'VID_2026.mp4',
      'MOV_0012.mov',
      'PXL_2026.jpg',
      'Top 100',
      'TOP-100',
      'Vol.12',
      'Part 2',
      'Episode 12',
      'EP01',
      'Chapter 012',
      'page_204',
      'COVID-19',
      'UTF-16',
      'ISO-9001',
      'SHA-256',
      'MPEG-4',
      'H.264',
      'x265',
      'MP4',
      'HD-1080',
      'file_001.txt',
      'sample-123',
      'video_001.mp4',
      'backup_2026.zip',
      'CD1',
      'cd-12',
      'S01E02.mkv',
    ];
    for (const input of inputs) expect(parseCode(input), input).toBeNull();
  });

  it('does not read dates, sizes and resolutions as codes', () => {
    for (const input of ['2026-12-13', '1920x1080', '1080p', '60fps', '1.5GB', '700 MB', '720p x264 AAC']) {
      expect(parseCode(input), input).toBeNull();
    }
  });

  it('believes the caller who says such a word is a label', () => {
    expect(parseCode('TOP-100')).toBeNull();
    expect(parseCode('TOP-100', { labels: ['top'] })?.key).toBe('TOP-100');
    expect(parseCode('sub-012.mp4', { labels: ['SUB'] })?.key).toBe('SUB-012');
    expect(parseCode('SUB-012 sub', { labels: ['SUB'] })?.variant.subtitled).toBe(true);
  });
});

describe('parseCode: known labels', () => {
  const labels = ['JFX', 'KTR', 'T28', 'Q', '300JFX', 'ABCDEFGHIJ'];
  const options = { labels };

  it('notes a known label and is surer of it', () => {
    const known = parsed('雨夜 jfx 204 车站', options);
    expect(known.notes).toContain('known-label');
    expect(parseCode('雨夜 jfx 204 车站')).toBeNull();
    expect(known.confidence).toBeGreaterThan(parsed('雨夜 jfx 204 车站', { minConfidence: 0 }).confidence + 0.2);
  });

  it('reads known labels the general rule cannot: ending in digits, one letter, very long', () => {
    expect(parseCode('T28-123')).toBeNull();
    expect(parseCode('T28-123', options)?.key).toBe('T28-123');
    expect(parseCode('t28123', options)?.code).toMatchObject({ label: 'T28', number: 123 });
    expect(parseCode('Q-204', options)?.key).toBe('Q-204');
    expect(parseCode('abcdefghij-007', options)?.key).toBe('ABCDEFGHIJ-007');
  });

  it('reads a known digit-led label as a code, glued or not', () => {
    const result = parsed('300jfx204', options);
    expect(result.key).toBe('300JFX-204');
    expect(result.contentId).toBeNull();
    expect(result.guesses).toEqual([]);
    expect(result.notes).not.toContain('digit-led-label');
    expect(parseCode('300jfx204')?.key).toBe('cid:300jfx204');
  });

  it('accepts nothing else when told so', () => {
    const strict = { labels, onlyKnownLabels: true };
    expect(parseCode('JFX-204', strict)?.key).toBe('JFX-204');
    expect(parseCode('ABC-123', strict)).toBeNull();
    expect(parseCode('118abc00123', strict)).toBeNull();
    expect(parseCode('118jfx00204', strict)?.key).toBe('cid:118jfx00204');
    expect(parseCode('[ABC-123] ktr101', strict)?.key).toBe('KTR-101');
    expect(parseCode('JFX-204', { onlyKnownLabels: true })).toBeNull();
  });

  it('folds the labels it is given and skips what cannot be one', () => {
    const odd = { labels: ['ｊｆｘ', ' k-tr ', '', '123', '(x)+', '__proto__', 'A'.repeat(40)] };
    expect(parseCode('JFX-204', odd)?.notes).toContain('known-label');
    expect(parseCode('KTR-101', odd)?.notes).toContain('known-label');
    expect(parseCode('ABC-123', odd)?.notes).not.toContain('known-label');
    expect(parseCode('x-204', odd)?.key).toBe('X-204');
  });

  it('takes known labels of up to sixteen characters', () => {
    const sixteen = 'ABCDEFGHIJKLMNOP';
    expect(parseCode(`${sixteen}-123`, { labels: [sixteen] })?.key).toBe(`${sixteen}-123`);
    expect(parseCode(`${sixteen}Q-123`, { labels: [`${sixteen}Q`], minConfidence: 0 })).toBeNull();
  });

  it('takes any iterable of labels and gives the same answer each time', () => {
    const set = new Set(['T28']);
    expect(parseCode('T28-123', { labels: set })?.key).toBe('T28-123');
    expect(parseCode('T28-123', { labels: set })?.key).toBe('T28-123');
    expect(parseCode('ABC-123', { labels: set, onlyKnownLabels: true })).toBeNull();
    expect(parseCode('ABC-123', { labels: set })?.key).toBe('ABC-123');
    function* generate(): Generator<string> {
      yield 'T28';
    }
    const once = generate();
    expect(parseCode('T28-123', { labels: once })?.key).toBe('T28-123');
    expect(parseCode('T28-123', { labels: once, onlyKnownLabels: true })?.key).toBe('T28-123');
    expect(parseCode('T28-123', { labels: once })?.key).toBe('T28-123');
  });

  it('takes a lone string for one label and anything else for none', () => {
    const loose = (labels: unknown): ReturnType<typeof parseCode> =>
      parseCode('T28-123', { labels: labels as string[] });
    expect(loose('t28')?.key).toBe('T28-123');
    expect(parseCode('T-123', { labels: 'T28' as unknown as string[] })).toBeNull();
    for (const labels of [null, 28, true, {}]) expect(loose(labels)).toBeNull();
    expect(parseCode('JFX-204', { labels: 7 as unknown as string[] })?.key).toBe('JFX-204');
    expect(parseCode('JFX-204', { labels: 7 as unknown as string[], onlyKnownLabels: true })).toBeNull();
  });
});

describe('formatCode and normalizeCode', () => {
  it('writes a code the canonical way', () => {
    expect(formatCode({ label: 'JFX', number: 204 })).toBe('JFX-204');
    expect(formatCode({ label: 'jfx', number: 4 })).toBe('JFX-004');
    expect(formatCode({ label: 'KTR', number: 10240 })).toBe('KTR-10240');
  });

  it('pads wider for display without touching the key', () => {
    const code = parsed('JFXVR-0012').code!;
    expect(code.key).toBe('JFXVR-012');
    expect(formatCode(code, { digits: 4 })).toBe('JFXVR-0012');
    expect(formatCode(code, { digits: 1 })).toBe('JFXVR-12');
    expect(formatCode(code, { digits: 0 })).toBe('JFXVR-12');
  });

  it('pads to three digits when the width it is given is not a number', () => {
    const code = { label: 'JFX', number: 4 };
    expect(formatCode(code, { digits: Number.NaN })).toBe('JFX-004');
    expect(formatCode(code, { digits: 'wide' as unknown as number })).toBe('JFX-004');
    expect(formatCode(code, { digits: Number.POSITIVE_INFINITY })).toBe('JFX-000000000004');
  });

  it('round-trips through parseCode', () => {
    for (const key of ['JFX-204', 'KT-007', 'ABCDEFGH-10240', '300JFX-204', 'J2X-012']) {
      const code = parsed(key).code!;
      expect(code.key).toBe(key);
      expect(formatCode(code)).toBe(key);
    }
  });

  it('normalises what a person typed', () => {
    expect(normalizeCode('jfx204')).toBe('JFX-204');
    expect(normalizeCode(' JFX 204 ')).toBe('JFX-204');
    expect(normalizeCode('ｊｆｘ－２０４')).toBe('JFX-204');
    expect(normalizeCode('JFX-204-C')).toBe('JFX-204');
    expect(normalizeCode('jfx00204')).toBe('JFX-204');
  });

  it('answers null for what is not plainly one code', () => {
    expect(normalizeCode('')).toBeNull();
    expect(normalizeCode('雨夜的车站')).toBeNull();
    expect(normalizeCode('118jfx00204')).toBeNull();
    expect(normalizeCode('JFX-204 KTR-101')).toBeNull();
    expect(normalizeCode('雨夜 jfx 204 车站')).toBeNull();
    expect(normalizeCode('top 100')).toBeNull();
  });
});
