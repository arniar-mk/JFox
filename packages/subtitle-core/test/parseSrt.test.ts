import { describe, expect, it } from 'vitest';
import { detectFormat, parseSrt, parseSubtitles, stripInlineTags, toCues } from '../src/index';

const codes = (result: { diagnostics: { code: string }[] }) => result.diagnostics.map((d) => d.code);

describe('parseSrt', () => {
  it('parses a well-formed file', () => {
    const result = parseSrt(
      [
        '1',
        '00:00:01,000 --> 00:00:03,500',
        '请进，外面雨很大。',
        '',
        '2',
        '00:00:04,000 --> 00:00:06,000',
        '好久不见。',
        '',
      ].join('\n'),
    );
    expect(result.format).toBe('srt');
    expect(result.diagnostics).toEqual([]);
    expect(result.cues).toEqual([
      { start: 1000, end: 3500, text: '请进，外面雨很大。', id: '1' },
      { start: 4000, end: 6000, text: '好久不见。', id: '2' },
    ]);
  });

  it('accepts a BOM, CRLF line ends and trailing white space', () => {
    const result = parseSrt(
      '﻿1\r\n00:00:01,000 --> 00:00:02,000  \r\nHello\r\nthere \r\n\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nBye\r\n',
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.cues.map((c) => c.text)).toEqual(['Hello\nthere', 'Bye']);
  });

  it('accepts bare CR line ends', () => {
    const result = parseSrt('1\r00:00:01,000 --> 00:00:02,000\rHello\r\r2\r00:00:03,000 --> 00:00:04,000\rBye');
    expect(result.cues).toHaveLength(2);
  });

  it('does not need counters', () => {
    const result = parseSrt('00:00:01,000 --> 00:00:02,000\nA\n\n00:00:03,000 --> 00:00:04,000\nB\n');
    expect(result.diagnostics).toEqual([]);
    expect(result.cues).toEqual([
      { start: 1000, end: 2000, text: 'A' },
      { start: 3000, end: 4000, text: 'B' },
    ]);
  });

  it('accepts dot milliseconds, short fractions, missing hours and a tight arrow', () => {
    const result = parseSrt('1\n00:00:01.000 --> 00:00:02.5\nA\n\n2\n01:03,250-->01:04,000\nB\n');
    expect(result.diagnostics).toEqual([]);
    expect(result.cues.map((c) => [c.start, c.end])).toEqual([
      [1000, 2500],
      [63_250, 64_000],
    ]);
  });

  it('keeps coordinates after the timing as settings', () => {
    const result = parseSrt('1\n00:00:01,000 --> 00:00:02,000 X1:100 X2:200 Y1:50 Y2:80\nA\n');
    expect(result.cues[0]).toEqual({
      start: 1000,
      end: 2000,
      text: 'A',
      id: '1',
      settings: 'X1:100 X2:200 Y1:50 Y2:80',
    });
  });

  it('strips inline tags and override blocks', () => {
    const result = parseSrt(
      '1\n00:00:01,000 --> 00:00:02,000\n{\\an8}<i>Hello</i> <font color="#fff">there</font>\n<b></b>\n',
    );
    expect(result.cues[0]!.text).toBe('Hello there');
  });

  it('repairs a missing blank line between cues', () => {
    const result = parseSrt(
      '1\n00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\nB\n00:00:05,000 --> 00:00:06,000\nC\n',
    );
    expect(result.cues).toEqual([
      { start: 1000, end: 2000, text: 'A', id: '1' },
      { start: 3000, end: 4000, text: 'B', id: '2' },
      { start: 5000, end: 6000, text: 'C' },
    ]);
    expect(codes(result)).toEqual(['missing-separator', 'missing-separator']);
    expect(result.diagnostics.every((d) => d.severity === 'warning')).toBe(true);
  });

  it('joins text after a stray blank line to the previous cue', () => {
    const result = parseSrt(
      '1\n00:00:01,000 --> 00:00:02,000\nfirst line\n\nsecond line\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n',
    );
    expect(result.cues.map((c) => c.text)).toEqual(['first line\nsecond line', 'B']);
    expect(result.diagnostics).toEqual([
      { severity: 'warning', code: 'orphan-text', line: 5, message: expect.any(String) },
    ]);
  });

  it('reports a bad timecode and carries on', () => {
    const result = parseSrt('1\n00:00:0x,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n');
    expect(result.cues.map((c) => c.text)).toEqual(['B']);
    expect(result.diagnostics).toEqual([
      { severity: 'error', code: 'bad-timecode', line: 2, message: expect.any(String) },
    ]);
  });

  it('reports cues that end before they start, have no duration or no text', () => {
    const result = parseSrt(
      [
        '1',
        '00:00:05,000 --> 00:00:04,000',
        'backwards',
        '',
        '2',
        '00:00:06,000 --> 00:00:06,000',
        'instant',
        '',
        '3',
        '00:00:07,000 --> 00:00:08,000',
        '<i> </i>',
        '',
        '4',
        '00:00:09,000 --> 00:00:10,000',
        'kept',
      ].join('\n'),
    );
    expect(result.cues.map((c) => c.text)).toEqual(['kept']);
    expect(result.diagnostics.map((d) => [d.code, d.severity, d.line])).toEqual([
      ['negative-duration', 'error', 2],
      ['zero-duration', 'warning', 6],
      ['empty-cue', 'warning', 10],
    ]);
  });

  it('sorts cues that are out of order and says so', () => {
    const result = parseSrt('1\n00:00:05,000 --> 00:00:06,000\nlater\n\n2\n00:00:01,000 --> 00:00:02,000\nearlier\n');
    expect(result.cues.map((c) => c.text)).toEqual(['earlier', 'later']);
    expect(codes(result)).toEqual(['out-of-order']);
  });

  it('reports leading text that has no timing', () => {
    const result = parseSrt('Downloaded from nowhere\nsecond line\n\n1\n00:00:01,000 --> 00:00:02,000\nA\n');
    expect(result.cues).toHaveLength(1);
    expect(result.diagnostics).toEqual([
      { severity: 'error', code: 'missing-timing', line: 1, message: expect.any(String) },
    ]);
  });

  it('returns no cues and no diagnostics for an empty file', () => {
    expect(parseSrt('')).toEqual({ format: 'srt', cues: [], diagnostics: [] });
    expect(parseSrt('\n\n \n')).toEqual({ format: 'srt', cues: [], diagnostics: [] });
  });

  it('never throws on arbitrary input', () => {
    const noise = [
      '-->',
      '--> -->',
      '1\n-->\n',
      '\u0000\u0000',
      '00:00:01,000 --> ',
      '<<<>>>',
      '1\n2\n3\n4',
      'a --> b\n00:00:01,000 --> 00:00:02,000\nok',
    ];
    for (const input of noise) expect(() => parseSrt(input)).not.toThrow();
    expect(parseSrt(noise[7]!).cues.map((c) => c.text)).toEqual(['ok']);
  });
});

describe('stripInlineTags', () => {
  it('removes markup but keeps comparison signs', () => {
    expect(stripInlineTags('a < b and c > d')).toBe('a < b and c > d');
    expect(stripInlineTags('<v Roger>Hi</v> <c.loud>there</c> <00:00:01.000>now')).toBe('Hi there now');
    expect(stripInlineTags('<ruby>漢字<rt>かんじ</rt></ruby>')).toBe('漢字');
  });

  it('decodes entities', () => {
    expect(stripInlineTags('Tom &amp; Jerry &lt;3 &#65;&#x42;&nbsp;!')).toBe('Tom & Jerry <3 AB !');
    expect(stripInlineTags('&unknown; &#xZZ;')).toBe('&unknown; &#xZZ;');
  });
});

describe('detectFormat and parseSubtitles', () => {
  it('detects by content, then by file name', () => {
    expect(detectFormat('﻿WEBVTT\n\n')).toBe('vtt');
    expect(detectFormat('1\n00:00:01,000 --> 00:00:02,000\nA')).toBe('srt');
    expect(detectFormat('', 'film.VTT')).toBe('vtt');
    expect(detectFormat('', 'film.srt')).toBe('srt');
    expect(detectFormat('just some notes', 'notes.txt')).toBeNull();
    expect(detectFormat('WEBVTTX\n00:01.000 --> 00:02.000\nA')).toBe('srt');
  });

  it('parses either format and returns null for neither', () => {
    expect(parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000\nA')?.format).toBe('vtt');
    expect(parseSubtitles('00:00:01,000 --> 00:00:02,000\nA')?.format).toBe('srt');
    expect(parseSubtitles('hello')).toBeNull();
  });
});

describe('toCues', () => {
  it('wraps parsed text under a language', () => {
    expect(toCues([{ start: 0, end: 10, text: 'A', id: '1' }], 'zh')).toEqual([
      { start: 0, end: 10, text: { zh: 'A' } },
    ]);
  });
});

describe('review regressions: SubRip', () => {
  it('does not glue a counter that is followed by a blank line into the previous cue', () => {
    const result = parseSrt('1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n\n00:00:03,000 --> 00:00:04,000\nWorld');
    expect(result.cues.map((cue) => cue.text)).toEqual(['Hello', 'World']);
    expect(codes(result)).toEqual([]);
  });

  it('still joins real text after a blank line to the previous cue, with a warning', () => {
    const result = parseSrt(
      '1\n00:00:01,000 --> 00:00:02,000\nHello\n\nthere\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld',
    );
    expect(result.cues.map((cue) => cue.text)).toEqual(['Hello\nthere', 'World']);
    expect(codes(result)).toEqual(['orphan-text']);
  });

  it('keeps a line of digits that is part of the text', () => {
    const result = parseSrt('1\n00:00:01,000 --> 00:00:02,000\n1984\n\n2\n00:00:03,000 --> 00:00:04,000\nWorld');
    expect(result.cues.map((cue) => cue.text)).toEqual(['1984', 'World']);
  });
});

describe('review regressions: inline tags', () => {
  it('drops ruby readings even when they carry their own markup', () => {
    expect(stripInlineTags('<ruby>猫<rt><i>ねこ</i></rt></ruby>')).toBe('猫');
    expect(stripInlineTags('<ruby>東<rp>(</rp><rt>ひがし</rt><rp>)</rp>京<rt>きょう</rt></ruby>へ')).toBe('東京へ');
  });

  it('keeps running text that only looks like a tag', () => {
    expect(stripInlineTags('x <3 and y> z')).toBe('x <3 and y> z');
    expect(stripInlineTags('if a<b then c>d')).toBe('if a<b then c>d');
    expect(stripInlineTags('<unknown>kept</unknown>')).toBe('<unknown>kept</unknown>');
  });

  it('still strips every tag the formats define', () => {
    expect(stripInlineTags('<i>a</i><b>b</b><u>c</u><s>d</s>')).toBe('abcd');
    expect(stripInlineTags('<font color="#fff" size=3>e</font><span class="x">f</span>')).toBe('ef');
    expect(stripInlineTags('<c.yellow.bg_blue>g</c><v.loud Speaker A>h</v><lang ja>i</lang>')).toBe('ghi');
    expect(stripInlineTags('<I>upper</I> {\\an8}top <00:01.000>t <01:02:03.456>u')).toBe('upper top t u');
  });
});
