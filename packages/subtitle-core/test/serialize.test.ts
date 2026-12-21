import { describe, expect, it } from 'vitest';
import { cuesToVttInput, parseVtt, serializePackageVtt, serializeVtt, type Cue } from '../src/index';

const cues: Cue[] = [
  { start: 1000, end: 3500, text: { zh: '请进，外面雨很大。', ja: 'どうぞ、外はひどい雨ですね。' } },
  { start: 4000, end: 6000, text: { zh: '好久不见。' } },
  { start: 7000, end: 8000, text: { ja: 'もう過ぎたことです。' } },
];

describe('serializeVtt', () => {
  it('writes a header, timings and text', () => {
    expect(
      serializeVtt([
        { start: 1000, end: 3500, text: 'A\nB' },
        { start: 3_723_004, end: 3_724_000, text: 'C' },
      ]),
    ).toBe('WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nA\nB\n\n01:02:03.004 --> 01:02:04.000\nC\n');
  });

  it('writes identifiers, settings and header text', () => {
    const out = serializeVtt([{ start: 0, end: 1000, text: 'A', id: 'intro', settings: 'line:0' }], {
      header: 'JFX-204\nzh',
    });
    expect(out).toBe('WEBVTT JFX-204 zh\n\nintro\n00:00:00.000 --> 00:00:01.000 line:0\nA\n');
    expect(serializeVtt([{ start: 0, end: 1000, text: 'A', id: 'intro' }], { ids: false })).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA\n',
    );
  });

  it('escapes markup characters so text survives a round trip', () => {
    const text = '1 < 2 && 3 > 2 --> <i>not a tag</i>';
    const out = serializeVtt([{ start: 0, end: 1000, text }]);
    expect(out).toContain('1 &lt; 2 &amp;&amp; 3 &gt; 2 --&gt; &lt;i&gt;not a tag&lt;/i&gt;');
    expect(parseVtt(out).cues[0]!.text).toBe(text);
  });

  it('removes blank lines inside a cue and drops cues without text or duration', () => {
    const out = serializeVtt([
      { start: 0, end: 1000, text: 'A\n\n \r\nB' },
      { start: 2000, end: 3000, text: '   ' },
      { start: 5000, end: 5000, text: 'instant' },
      { start: 7000, end: 6000, text: 'backwards' },
    ]);
    expect(out).toBe('WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA\nB\n');
  });

  it('does not write an identifier that would read as a timing line', () => {
    expect(serializeVtt([{ start: 0, end: 1000, text: 'A', id: 'a --> b' }])).toBe(
      'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nA\n',
    );
  });

  it('writes just the header for no cues', () => {
    expect(serializeVtt([])).toBe('WEBVTT\n');
  });

  it('round-trips through the parser', () => {
    const input = [
      { start: 1000, end: 3500, text: '请进，外面雨很大。\nどうぞ、外はひどい雨ですね。', id: '1' },
      { start: 4000, end: 6000, text: 'Tom & Jerry', settings: 'align:start' },
    ];
    const parsed = parseVtt(serializeVtt(input));
    expect(parsed.diagnostics).toEqual([]);
    expect(parsed.cues).toEqual(input);
  });
});

describe('package cues', () => {
  it('flattens one language and drops cues that lack it', () => {
    expect(cuesToVttInput(cues, 'zh')).toEqual([
      { start: 1000, end: 3500, text: '请进，外面雨很大。' },
      { start: 4000, end: 6000, text: '好久不见。' },
    ]);
  });

  it('stacks several languages in the order given', () => {
    expect(cuesToVttInput(cues, ['ja', 'zh'])).toEqual([
      { start: 1000, end: 3500, text: 'どうぞ、外はひどい雨ですね。\n请进，外面雨很大。' },
      { start: 4000, end: 6000, text: '好久不见。' },
      { start: 7000, end: 8000, text: 'もう過ぎたことです。' },
    ]);
  });

  it('serialises straight from a package', () => {
    const out = serializePackageVtt(cues, 'ja', { header: 'ja' });
    expect(parseVtt(out).cues.map((c) => c.text)).toEqual(['どうぞ、外はひどい雨ですね。', 'もう過ぎたことです。']);
  });
});
