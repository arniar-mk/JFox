import { describe, expect, it } from 'vitest';
import { extractCode, extractCodes, parseCode, variantKey } from '../src/index';

const keys = (
  text: string,
  ...rest: Parameters<typeof extractCodes> extends [string, ...infer R] ? R : never
): string[] => extractCodes(text, ...rest).map((found) => found.key);

describe('extractCode', () => {
  it('finds the first plausible code in running text', () => {
    const text = '本周新到的 JFX-204 已有中文字幕，另见 KTR-101。';
    const found = extractCode(text)!;
    expect(found.key).toBe('JFX-204');
    expect(found.span).toEqual({ start: 6, end: 13 });
    expect(text.slice(found.span.start, found.span.end)).toBe('JFX-204');
  });

  it('answers null when the text holds none', () => {
    for (const text of ['', '   ', '今天没有新片。', 'no codes here, only words and 12 numbers', '2026-12-13 10:30']) {
      expect(extractCode(text), text).toBeNull();
    }
    expect(extractCode(undefined as unknown as string)).toBeNull();
  });

  it('skips what is only weakly code-like and takes the first that is not', () => {
    expect(extractCode('room 204 is free, see jfx204')?.key).toBe('JFX-204');
    expect(extractCode('Error 404 on page 12; then JFX-204')?.key).toBe('JFX-204');
    expect(extractCode('IMG_1234.jpg and DSC_0042.JPG were renamed to JFX_204.jpg')?.key).toBe('JFX-204');
  });

  it('takes the first, not the likeliest', () => {
    expect(extractCode('first jfx204 then KTR-101')?.key).toBe('JFX-204');
    expect(parseCode('first jfx204 then KTR-101')?.key).toBe('KTR-101');
  });

  it('reads a text that is nothing but a weakly written code', () => {
    expect(extractCode('jfx 204')?.key).toBe('JFX-204');
    expect(extractCode('see jfx 204')).toBeNull();
    expect(extractCode('see jfx 204', { minConfidence: 0.3 })?.key).toBe('JFX-204');
    expect(extractCode('see jfx 204', { labels: ['JFX'] })?.key).toBe('JFX-204');
  });
});

describe('extractCodes', () => {
  it('returns every code in the order they stand', () => {
    const text = '新到：JFX-204-C、ktr101 和 ABC_123 4K；旧的 jfx-204 仍在。';
    const found = extractCodes(text);
    expect(found.map((f) => f.key)).toEqual(['JFX-204', 'KTR-101', 'ABC-123', 'JFX-204']);
    expect(found.map((f) => text.slice(f.span.start, f.span.end))).toEqual(['JFX-204', 'ktr101', 'ABC_123', 'jfx-204']);
    const starts = found.map((f) => f.span.start);
    expect([...starts].sort((a, b) => a - b)).toEqual(starts);
  });

  it('gives each code only the variant written directly after it', () => {
    const found = extractCodes('中文字幕合集：JFX-204-C、KTR-101 4K leak、ABC-123，以及 VR 专区的 JFX-205');
    expect(found.map((f) => `${f.key}:${variantKey(f.variant)}`)).toEqual([
      'JFX-204:sub',
      'KTR-101:leaked+uhd',
      'ABC-123:',
      'JFX-205:',
    ]);
  });

  it('reports spans and evidence in the offsets of the text as given', () => {
    const text = '《雨夜》ＪＦＸ－２０４Ｃ　与　ｋｔｒ１０１（ＣＤ２）';
    const [first, second] = extractCodes(text);
    expect(text.slice(first!.span.start, first!.span.end)).toBe('ＪＦＸ－２０４');
    expect(first!.evidence.map((e) => text.slice(e.start, e.end))).toEqual(['Ｃ']);
    expect(second!.key).toBe('KTR-101');
    expect(second!.variant.part).toBe(2);
    expect(second!.evidence.map((e) => text.slice(e.start, e.end))).toEqual(['ＣＤ２']);
  });

  it('finds content IDs too, as what they are', () => {
    const found = extractCodes('目录号 118jfx00204 对应 JFX-204。');
    expect(found.map((f) => f.key)).toEqual(['cid:118jfx00204', 'JFX-204']);
    expect(found[0]!.code).toBeNull();
    expect(found[0]!.contentId?.value).toBe('118jfx00204');
    expect(found[1]!.contentId).toBeNull();
  });

  it('prefers the likelier of two readings that overlap', () => {
    expect(keys('see 118jfx00204 now')).toEqual(['cid:118jfx00204']);
    expect(keys('code jfx-204 here')).toEqual(['JFX-204']);
    expect(keys('abc 123 JFX-204')).toEqual(['JFX-204']);
  });

  it('never returns two findings that overlap', () => {
    const text = 'abc 123jfx00204 KTR-101-2 ktr 101 abc123 123 abc-123-456 JFX-204A1 h_1234jfx00204 300JFX-204';
    const found = extractCodes(text, { minConfidence: 0 });
    for (let i = 1; i < found.length; i++) {
      expect(found[i]!.span.start).toBeGreaterThanOrEqual(found[i - 1]!.span.end);
    }
    expect(found.length).toBeGreaterThan(5);
  });

  it('leaves alone the things prose is full of', () => {
    const prose = [
      'Windows 10 and iPhone 15 were released; COVID-19 came later.',
      'Top 100 films of 2026, part 2 of 3, chapter 12, page 204.',
      'Encoded as H.264 at 1080p 60fps, AAC 2.0, 1.5GB, UTF-8 subtitles.',
      'Call 555 0100 or write to someone@films.test before 2026-12-13.',
      'Version 2.10.3 fixes issue #1234 in build 20261213.',
      'The room is 12 m2; the flat is on floor 3, door 12B.',
      'ISO 9001, RFC 2616, SHA-256 and MD5 are not films.',
      'IMG_1234.JPG, DSC_0042.JPG, VID_20261213_101500.mp4, Screenshot 2026-12-13 at 10.30.45.png',
      '192.168.1.204:8080 and 10.0.0.12 are addresses; 0x1F3A is a number.',
      '第12集、第204页、2026年12月13日、上午10点30分。',
    ];
    for (const text of prose) expect(keys(text), text).toEqual([]);
  });

  it('does not find a code inside a longer word or number', () => {
    for (const text of ['JFX-2045678901', 'ABCDEFGHIJ-204', 'a1b2c3d4e5', '3fa85f64-5717-4562-b3fc-2c963f66afa6']) {
      expect(keys(text), text).toEqual([]);
    }
    expect(keys('标题JFX-204标题')).toEqual(['JFX-204']);
    expect(keys('JFX-204と書く')).toEqual(['JFX-204']);
  });

  it('holds back what is below the threshold and returns it when asked', () => {
    const text = 'jfx 204, Jfx204 and ab12';
    expect(keys(text)).toEqual([]);
    expect(keys(text, { minConfidence: 0 })).toEqual(['JFX-204', 'JFX-204', 'AB-012']);
    expect(keys('JFX-204', { minConfidence: 1 })).toEqual([]);
  });

  it('uses known labels', () => {
    const options = { labels: ['JFX', 'T28', 'TOP'], onlyKnownLabels: true };
    expect(keys('ABC-123, JFX 204, T28-123, t28123, TOP-100 and KTR-101', options)).toEqual([
      'JFX-204',
      'T28-123',
      'T28-123',
      'TOP-100',
    ]);
  });

  it('does not strip an extension or a folder: the text is not a file name', () => {
    const found = extractCodes('/films/ABC-123/JFX-204.mp4 and KTR-101.srt');
    expect(found.map((f) => f.key)).toEqual(['ABC-123', 'JFX-204', 'KTR-101']);
    expect(found.every((f) => f.ignored.length === 0)).toBe(true);
  });

  it('reports letters it could not read after a code', () => {
    const [found] = extractCodes('JFX-204R is listed');
    expect(found!.key).toBe('JFX-204');
    expect(found!.ignored).toEqual([{ text: 'R', reason: 'suffix', start: 7, end: 8 }]);
    expect(found!.notes).toEqual(['unknown-suffix']);
  });

  it('handles a long text with many codes', () => {
    const text = Array.from({ length: 5000 }, (_, i) => `第${i}条 JFX-${String(100 + (i % 900))} 说明文字`).join('\n');
    const found = extractCodes(text);
    expect(found.length).toBe(5000);
    expect(found[4999]!.key).toBe(`JFX-${100 + (4999 % 900)}`);
    expect(text.slice(found[4999]!.span.start, found[4999]!.span.end)).toBe(found[4999]!.key);
  });
});
