import { describe, expect, it } from 'vitest';
import { decodeText, readTextFile } from './textFile';

const zh = '1\n00:00:01,000 --> 00:00:03,000\n好久不见。外面雨很大，先进来吧。\n';
const ja = '1\n00:00:01,000 --> 00:00:03,000\nお久しぶりです。外はすごい雨ですね。\n';

const bytes = (...values: number[]) => new Uint8Array(values);
const utf8 = (text: string) => new TextEncoder().encode(text);
function utf16(text: string, littleEndian: boolean): Uint8Array {
  const out = new Uint8Array(2 + text.length * 2);
  const view = new DataView(out.buffer);
  view.setUint16(0, 0xfeff, littleEndian);
  for (let i = 0; i < text.length; i++) view.setUint16(2 + i * 2, text.charCodeAt(i), littleEndian);
  return out;
}

// "好久不见。" in GBK and "お久しぶりです。" in Shift_JIS, as those encodings write them.
const GBK = bytes(0xba, 0xc3, 0xbe, 0xc3, 0xb2, 0xbb, 0xbc, 0xfb, 0xa1, 0xa3);
const SJIS = bytes(0x82, 0xa8, 0x8b, 0x76, 0x82, 0xb5, 0x82, 0xd4, 0x82, 0xe8, 0x82, 0xc5, 0x82, 0xb7, 0x81, 0x42);
// "好久不見" in Big5.
const BIG5 = bytes(0xa6, 0x6e, 0xa4, 0x5b, 0xa4, 0xa3, 0xa8, 0xa3);

/** Short files as their encodings write them (base64), and their lines. */
const FILES: ReadonlyArray<readonly [name: string, encoding: string, base64: string, lines: string]> = [
  [
    'traditional Chinese in Big5',
    'big5',
    'pm6kW6SjqKOhQwqlfq2xq0Kr3KRqoUGl/bZpqNOnYaFDCqdBpEDCSbOjqFPF3KFD',
    '好久不見。\n外面雨很大，先進來吧。\n你一點都沒變。',
  ],
  [
    'simplified Chinese in GBK',
    'gb18030',
    'usO+w7K7vPuhowrN4sPm0+q63LTzo6zPyL34wLSwyaGjCsTj0ru147a8w7ux5KGj',
    '好久不见。\n外面雨很大，先进来吧。\n你一点都没变。',
  ],
  [
    'traditional Chinese in GBK',
    'gb18030',
    'usO+w7K70oqhowrN4sPm0+q63LTzo6zPyN9Nge2wyaGjCsTj0rv8Y7a8m13Xg6Gj',
    '好久不見。\n外面雨很大，先進來吧。\n你一點都沒變。',
  ],
  [
    'Chinese and Japanese in GB18030',
    'gb18030',
    'usO+w7K7vPuhowqkqr7DpLek1qTqpMekuaGjCsTj0ru147a8w7ux5KGjCsiryLuJ5KTvpMOkxqTKpKSkzaGj',
    '好久不见。\nお久しぶりです。\n你一点都没变。\n全然変わってないね。',
  ],
  [
    'Japanese without kana in Shift_JIS',
    'shift_jis',
    'i9mLfY6WkdSQ6Yy+CpOMi56Tc5PgkVOI5pLik2QKlnuT+olji8aSho5+',
    '緊急事態宣言\n東京都内全域停電\n本日営業中止',
  ],
  [
    'Spanish in Windows-1252',
    'windows-1252',
    'v1F16SBwYXPzIGFub2NoZT8KTWHxYW5hIHZvbHZlcukuCkVzdOEgbGxvdmllbmRvLg==',
    '¿Qué pasó anoche?\nMañana volveré.\nEstá lloviendo.',
  ],
];
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));

describe('decodeText', () => {
  it('reads UTF-8, with or without a byte-order mark', () => {
    expect(decodeText(utf8(zh))).toEqual({ text: zh, encoding: 'utf-8' });
    expect(decodeText(utf8(ja))).toEqual({ text: ja, encoding: 'utf-8' });
    expect(decodeText(bytes(0xef, 0xbb, 0xbf, ...utf8(zh)))).toEqual({ text: zh, encoding: 'utf-8' });
    expect(decodeText(utf8('plain ASCII'))).toEqual({ text: 'plain ASCII', encoding: 'utf-8' });
    expect(decodeText(bytes())).toEqual({ text: '', encoding: 'utf-8' });
  });

  it('reads UTF-16 by its byte-order mark', () => {
    expect(decodeText(utf16(zh, true))).toEqual({ text: zh, encoding: 'utf-16le' });
    expect(decodeText(utf16(ja, false))).toEqual({ text: ja, encoding: 'utf-16be' });
  });

  it('reads UTF-16 without a byte-order mark by its zero bytes', () => {
    expect(decodeText(utf16(zh, true).slice(2))).toEqual({ text: zh, encoding: 'utf-16le' });
    expect(decodeText(utf16(ja, false).slice(2))).toEqual({ text: ja, encoding: 'utf-16be' });
  });

  it('reads a Chinese file in GBK and a Japanese file in Shift_JIS', () => {
    expect(decodeText(GBK)).toEqual({ text: '好久不见。', encoding: 'gb18030' });
    expect(decodeText(SJIS)).toEqual({ text: 'お久しぶりです。', encoding: 'shift_jis' });
  });

  it.each(FILES)('reads a few lines of %s', (_, encoding, base64, text) => {
    expect(decodeText(fromBase64(base64))).toEqual({ text, encoding });
  });

  it('reads four characters of Big5', () => {
    expect(decodeText(BIG5)).toEqual({ text: '好久不見', encoding: 'big5' });
  });

  it.each(FILES)('still reads %s when a byte of it is lost', (_, encoding, base64, text) => {
    const whole = fromBase64(base64);
    const decoded = decodeText(whole.filter((_, i) => i !== 2));
    expect(decoded.encoding).toBe(encoding);
    // Only the line it was in is hurt.
    expect(decoded.text.split('\n').slice(1)).toEqual(text.split('\n').slice(1));
  });

  it('never throws on bytes that fit nothing', () => {
    const decoded = decodeText(bytes(0x41, 0xff, 0xff, 0xff, 0x42));
    expect(decoded.text.startsWith('A')).toBe(true);
    expect(decoded.text.endsWith('B')).toBe(true);
  });
});

describe('readTextFile', () => {
  it('reads a picked file whatever its encoding', async () => {
    expect(await readTextFile(new Blob([GBK]))).toBe('好久不见。');
    expect(await readTextFile(new Blob([utf8(ja)]))).toBe(ja);
  });
});
