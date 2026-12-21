import { describe, expect, it } from 'vitest';
import { parseVtt, serializeVtt } from '../src/index';

describe('parseVtt', () => {
  it('parses a well-formed file with identifiers and settings', () => {
    const result = parseVtt(
      [
        'WEBVTT',
        '',
        'intro',
        '00:00:01.000 --> 00:00:03.500 line:0 position:20% align:start',
        'どうぞ、外はひどい雨ですね。',
        '',
        '00:04.000 --> 00:06.000',
        'お久しぶりです。',
        '',
      ].join('\n'),
    );
    expect(result.format).toBe('vtt');
    expect(result.diagnostics).toEqual([]);
    expect(result.cues).toEqual([
      {
        start: 1000,
        end: 3500,
        text: 'どうぞ、外はひどい雨ですね。',
        id: 'intro',
        settings: 'line:0 position:20% align:start',
      },
      { start: 4000, end: 6000, text: 'お久しぶりです。' },
    ]);
  });

  it('accepts a BOM, CRLF and a header with text and extra header lines', () => {
    const result = parseVtt(
      '﻿WEBVTT - JFX-204 zh\r\nKind: captions\r\nLanguage: zh\r\n\r\n00:01.000 --> 00:02.000\r\nA\r\n',
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.cues).toEqual([{ start: 1000, end: 2000, text: 'A' }]);
  });

  it('skips NOTE, STYLE and REGION blocks', () => {
    const result = parseVtt(
      [
        'WEBVTT',
        '',
        'NOTE this file was produced for a test',
        'and the note spans two lines',
        '',
        'STYLE',
        '::cue { color: white }',
        '::cue(b) { color: yellow }',
        '',
        'REGION',
        'id:fred width:40%',
        '',
        'NOTE',
        'another note',
        '',
        '1',
        '00:01.000 --> 00:02.000',
        'A',
        '',
        'NOTE trailing',
      ].join('\n'),
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.cues).toEqual([{ start: 1000, end: 2000, text: 'A', id: '1' }]);
  });

  it('does not mistake cue text starting with NOTE for a comment', () => {
    const result = parseVtt('WEBVTT\n\nNOTEBOOK\n00:01.000 --> 00:02.000\nNOTE: read me\n');
    expect(result.cues).toEqual([{ start: 1000, end: 2000, text: 'NOTE: read me', id: 'NOTEBOOK' }]);
  });

  it('strips voice, class, language and timestamp tags and decodes entities', () => {
    const result = parseVtt(
      'WEBVTT\n\n00:01.000 --> 00:02.000\n<v.loud Roger Bingham>Tom &amp; <c.em>Jerry</c></v> <00:01.500><lang en>now</lang>\n<i>1 &lt; 2</i>\n',
    );
    expect(result.cues[0]!.text).toBe('Tom & Jerry now\n1 < 2');
  });

  it('accepts comma milliseconds and hours past 99', () => {
    const result = parseVtt('WEBVTT\n\n100:00:01,000 --> 100:00:02,250\nA\n');
    expect(result.cues[0]).toEqual({ start: 360_001_000, end: 360_002_250, text: 'A' });
  });

  it('warns when the signature is missing but still parses', () => {
    const result = parseVtt('00:01.000 --> 00:02.000\nA\n');
    expect(result.cues).toHaveLength(1);
    expect(result.diagnostics).toEqual([
      { severity: 'warning', code: 'missing-header', line: 1, message: expect.any(String) },
    ]);
  });

  it('reports a block without timing as an error and skips it', () => {
    const result = parseVtt('WEBVTT\n\nthis is not a cue\nat all\n\n00:01.000 --> 00:02.000\nA\n');
    expect(result.cues.map((c) => c.text)).toEqual(['A']);
    expect(result.diagnostics).toEqual([
      { severity: 'error', code: 'missing-timing', line: 3, message: expect.any(String) },
    ]);
  });

  it('reports bad timecodes, inverted and empty cues with their lines', () => {
    const result = parseVtt(
      [
        'WEBVTT',
        '',
        '00:01.000 --> 00:0z.000',
        'broken',
        '',
        '00:09.000 --> 00:08.000',
        'backwards',
        '',
        '00:10.000 --> 00:11.000',
        '',
        '00:12.000 --> 00:13.000',
        'kept',
      ].join('\n'),
    );
    expect(result.cues.map((c) => c.text)).toEqual(['kept']);
    expect(result.diagnostics.map((d) => [d.code, d.line])).toEqual([
      ['bad-timecode', 3],
      ['negative-duration', 6],
      ['empty-cue', 9],
    ]);
  });

  it('repairs cues that are not separated by a blank line', () => {
    const result = parseVtt('WEBVTT\n\n00:01.000 --> 00:02.000\nA\n00:03.000 --> 00:04.000\nB\n');
    expect(result.cues.map((c) => c.text)).toEqual(['A', 'B']);
    expect(result.diagnostics.map((d) => d.code)).toEqual(['missing-separator']);
  });

  it('keeps multi-line text and drops blank-only lines', () => {
    const result = parseVtt('WEBVTT\n\n00:01.000 --> 00:02.000\n- 好久不见。\n   \n- お久しぶりです。\n');
    expect(result.cues[0]!.text).toBe('- 好久不见。');
    const joined = parseVtt('WEBVTT\n\n00:01.000 --> 00:02.000\n- 好久不见。\n- お久しぶりです。\n');
    expect(joined.cues[0]!.text).toBe('- 好久不见。\n- お久しぶりです。');
  });

  it('handles an empty or header-only file', () => {
    expect(parseVtt('WEBVTT').cues).toEqual([]);
    expect(parseVtt('WEBVTT\n').diagnostics).toEqual([]);
    expect(parseVtt('').diagnostics.map((d) => d.code)).toEqual(['missing-header']);
  });

  it('never throws on arbitrary input', () => {
    for (const input of [
      'WEBVTT\n-->',
      'WEBVTT\n\nNOTE',
      'WEBVTT\n\nSTYLE\n',
      'WEBVTT\n\n-->\n-->\n-->',
      '﻿',
      'WEBVTT\n\n00:01.000 -->',
    ]) {
      expect(() => parseVtt(input)).not.toThrow();
      expect(parseVtt(input).cues).toEqual([]);
    }
  });
});

describe('review regressions: WebVTT', () => {
  const codes = (result: { diagnostics: { code: string }[] }) => result.diagnostics.map((d) => d.code);

  it('does not swallow a first cue that follows the signature without a blank line', () => {
    const result = parseVtt(
      'WEBVTT\n00:00:01.000 --> 00:00:02.000\nSwallowed?\n\n00:00:03.000 --> 00:00:04.000\nSecond',
    );
    expect(result.cues.map((cue) => cue.text)).toEqual(['Swallowed?', 'Second']);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ severity: 'warning', code: 'missing-separator', line: 2 }),
    ]);
  });

  it('keeps the identifier of a first cue that follows header lines directly', () => {
    const result = parseVtt('WEBVTT\nKind: captions\nintro\n00:00:01.000 --> 00:00:02.000\nFirst');
    expect(result.cues).toEqual([{ start: 1000, end: 2000, text: 'First', id: 'intro' }]);
    expect(codes(result)).toEqual(['missing-separator']);
  });

  it('reads a cue whose identifier starts with NOTE, STYLE or REGION', () => {
    const result = parseVtt(
      [
        'WEBVTT',
        '',
        'NOTE',
        '00:00:01.000 --> 00:00:02.000',
        'One',
        '',
        'STYLE',
        '00:00:03.000 --> 00:00:04.000',
        'Two',
        '',
        'NOTE this one is a comment',
        'over two lines',
        '',
        'REGION',
        'id:fred',
        '',
      ].join('\n'),
    );
    expect(result.cues).toEqual([
      { start: 1000, end: 2000, text: 'One', id: 'NOTE' },
      { start: 3000, end: 4000, text: 'Two', id: 'STYLE' },
    ]);
    expect(result.diagnostics).toEqual([]);
  });

  it('round-trips cues whose identifiers would read as block keywords', () => {
    const input = [
      { start: 1000, end: 2000, text: 'One', id: 'NOTE' },
      { start: 3000, end: 4000, text: 'Two', id: 'STYLE' },
      { start: 5000, end: 6000, text: 'Three', id: 'REGION 2' },
      { start: 7000, end: 8000, text: 'Four', id: 'notes' },
    ];
    const written = serializeVtt(input);
    expect(written).not.toMatch(/^(NOTE|STYLE|REGION)/m);
    const read = parseVtt(written);
    expect(read.diagnostics).toEqual([]);
    expect(read.cues.map((cue) => cue.text)).toEqual(['One', 'Two', 'Three', 'Four']);
    expect(read.cues.map((cue) => cue.id)).toEqual([undefined, undefined, undefined, 'notes']);
  });
});
