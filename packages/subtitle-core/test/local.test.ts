import { describe, expect, it } from 'vitest';
import {
  checkPackage,
  createImportedPackage,
  createLocalPackage,
  guessLanguage,
  pairCues,
  parseSrt,
  parseVtt,
  type SubtitleTrack,
} from '../src/index';

const zh: SubtitleTrack = {
  language: 'zh',
  cues: [
    { start: 1000, end: 3000, text: '好久不见。' },
    { start: 3400, end: 5000, text: '外面雨很大。' },
    { start: 9000, end: 12_000, text: '先进来吧，我去泡茶。' },
    { start: 20_000, end: 22_000, text: '谢谢。' },
  ],
};
const ja: SubtitleTrack = {
  language: 'ja',
  cues: [
    // A little late, as a second file usually is.
    { start: 1200, end: 3100, text: 'お久しぶりです。' },
    { start: 3500, end: 5200, text: '外はすごい雨ですね。' },
    // One line in Chinese, two in Japanese.
    { start: 9000, end: 10_400, text: 'どうぞ、入ってください。' },
    { start: 10_500, end: 12_000, text: 'お茶を入れますね。' },
    // Nothing in Chinese here.
    { start: 15_000, end: 16_000, text: 'あの…' },
    // Barely touches the last Chinese line: not the same line.
    { start: 21_800, end: 24_000, text: 'それじゃ、また。' },
  ],
};

describe('pairCues', () => {
  it('gives each cue of the first track the text spoken at the same time', () => {
    const { cues, paired, primaryOnly, secondaryOnly } = pairCues(zh, ja);
    expect(cues).toEqual([
      { start: 1000, end: 3000, text: { zh: '好久不见。', ja: 'お久しぶりです。' } },
      { start: 3400, end: 5000, text: { zh: '外面雨很大。', ja: '外はすごい雨ですね。' } },
      {
        start: 9000,
        end: 12_000,
        text: { zh: '先进来吧，我去泡茶。', ja: 'どうぞ、入ってください。\nお茶を入れますね。' },
      },
      { start: 15_000, end: 16_000, text: { ja: 'あの…' } },
      { start: 20_000, end: 22_000, text: { zh: '谢谢。' } },
      { start: 21_800, end: 24_000, text: { ja: 'それじゃ、また。' } },
    ]);
    expect({ paired, primaryOnly, secondaryOnly }).toEqual({ paired: 3, primaryOnly: 1, secondaryOnly: 2 });
  });

  it('shows one long line of the second track with every short line it covers', () => {
    const { cues, secondaryOnly } = pairCues(
      {
        language: 'zh',
        cues: [
          { start: 0, end: 2000, text: '一' },
          { start: 2100, end: 4000, text: '二' },
        ],
      },
      { language: 'ja', cues: [{ start: 0, end: 4000, text: '長い一行' }] },
    );
    expect(cues.map((cue) => cue.text)).toEqual([
      { zh: '一', ja: '長い一行' },
      { zh: '二', ja: '長い一行' },
    ]);
    expect(secondaryOnly).toBe(0);
  });

  it('follows minOverlap', () => {
    const first: SubtitleTrack = { language: 'zh', cues: [{ start: 0, end: 2000, text: '一' }] };
    const second: SubtitleTrack = { language: 'ja', cues: [{ start: 1500, end: 3500, text: 'いち' }] };
    // They share a quarter of their length.
    expect(pairCues(first, second).paired).toBe(0);
    expect(pairCues(first, second, { minOverlap: 0.25 }).paired).toBe(1);
    expect(pairCues(first, second, { minOverlap: 0 }).paired).toBe(1);
    // Touching is not overlapping, whatever the threshold.
    const touching: SubtitleTrack = { language: 'ja', cues: [{ start: 2000, end: 3000, text: 'に' }] };
    expect(pairCues(first, touching, { minOverlap: 0 }).paired).toBe(0);
  });

  it('takes unsorted input, fractions of a millisecond and overlapping cues', () => {
    const { cues } = pairCues(
      {
        language: 'zh',
        cues: [
          { start: 5000.4, end: 6000.6, text: '后' },
          { start: 0, end: 10_000, text: '歌' },
          { start: 1000, end: 1000, text: '没有长度' },
        ],
      },
      {
        language: 'ja',
        cues: [
          { start: 5000, end: 6000, text: 'あと' },
          { start: 100, end: 900, text: '' },
        ],
      },
    );
    expect(cues).toEqual([
      { start: 0, end: 10_000, text: { zh: '歌', ja: 'あと' } },
      { start: 5000, end: 6001, text: { zh: '后', ja: 'あと' } },
    ]);
  });

  it('copes with empty tracks', () => {
    expect(pairCues({ language: 'zh', cues: [] }, ja)).toMatchObject({ paired: 0, primaryOnly: 0, secondaryOnly: 6 });
    expect(pairCues(zh, { language: 'ja', cues: [] })).toMatchObject({ paired: 0, primaryOnly: 4, secondaryOnly: 0 });
  });
});

describe('createLocalPackage', () => {
  it('builds a valid v1 package from one file, with the band derived from its cues', () => {
    const { pack, pairing } = createLocalPackage({ id: 'local:abc', durationMs: 60_000, primary: zh });
    expect(checkPackage(pack)).toEqual([]);
    expect(pairing).toBeNull();
    expect(pack).toMatchObject({
      schema: 1,
      id: 'local:abc',
      unit: { titleId: 'local:abc', episodeId: null },
      revision: 0,
      kind: 'live-action',
      durationMs: 60_000,
      languages: ['zh'],
    });
    expect(pack.cues).toHaveLength(4);
    // Lines less than a second apart are one stretch of conversation.
    expect(pack.band).toEqual([
      [1000, 5000],
      [9000, 12_000],
      [20_000, 22_000],
    ]);
  });

  it('builds a bilingual package from two files', () => {
    const { pack, pairing } = createLocalPackage({
      id: 'local:abc',
      unit: { titleId: 'JFX-204', episodeId: null },
      durationMs: 7_080_000.4,
      primary: zh,
      secondary: ja,
    });
    expect(checkPackage(pack)).toEqual([]);
    expect(pack.languages).toEqual(['zh', 'ja']);
    expect(pack.unit.titleId).toBe('JFX-204');
    expect(pack.durationMs).toBe(7_080_000);
    expect(pack.cues[0]!.text).toEqual({ zh: '好久不见。', ja: 'お久しぶりです。' });
    expect(pairing).toEqual({ paired: 3, primaryOnly: 1, secondaryOnly: 2 });
    // The band covers what is spoken in either language.
    expect(pack.band).toEqual([
      [1000, 5000],
      [9000, 12_000],
      [15_000, 16_000],
      [20_000, 24_000],
    ]);
  });

  it('is as long as its last cue when the video is shorter or its length unknown', () => {
    expect(createLocalPackage({ id: 'a', primary: zh }).pack.durationMs).toBe(22_000);
    const short = createLocalPackage({ id: 'a', durationMs: 10_000, primary: zh, secondary: ja }).pack;
    expect(short.durationMs).toBe(24_000);
    expect(checkPackage(short)).toEqual([]);
    expect(createLocalPackage({ id: 'a', durationMs: Number.NaN, primary: zh }).pack.durationMs).toBe(22_000);
  });

  it('stays valid with nothing in it', () => {
    const { pack } = createLocalPackage({ id: 'a', primary: { language: 'zh', cues: [] } });
    expect(checkPackage(pack)).toEqual([]);
    expect(pack.cues).toEqual([]);
    expect(pack.band).toEqual([]);
  });

  it('ignores a second track that is empty or in the same language', () => {
    const same = createLocalPackage({ id: 'a', primary: zh, secondary: { ...ja, language: 'zh' } });
    expect(same.pairing).toBeNull();
    expect(same.pack.languages).toEqual(['zh']);
    expect(same.pack.cues).toHaveLength(4);
    const empty = createLocalPackage({ id: 'a', primary: zh, secondary: { language: 'ja', cues: [] } });
    expect(empty.pairing).toBeNull();
    expect(empty.pack.languages).toEqual(['zh']);
  });

  it('takes what the parsers return', () => {
    const srt = parseSrt(
      '1\n00:00:01,000 --> 00:00:03,000\n<i>好久不见。</i>\n\n2\n00:00:03,400 --> 00:00:05,000\n外面雨很大。\n',
    );
    const vtt = parseVtt('WEBVTT\n\n00:01.200 --> 00:03.100\nお久しぶりです。\n');
    const { pack, pairing } = createLocalPackage({
      id: 'local:x',
      primary: { language: 'zh', cues: srt.cues },
      secondary: { language: 'ja', cues: vtt.cues },
      kind: 'animation',
      mergeGapMs: 0,
    });
    expect(checkPackage(pack)).toEqual([]);
    expect(pack.kind).toBe('animation');
    expect(pack.cues).toEqual([
      { start: 1000, end: 3000, text: { zh: '好久不见。', ja: 'お久しぶりです。' } },
      { start: 3400, end: 5000, text: { zh: '外面雨很大。' } },
    ]);
    expect(pack.band).toEqual([
      [1000, 3000],
      [3400, 5000],
    ]);
    expect(pairing).toEqual({ paired: 1, primaryOnly: 1, secondaryOnly: 0 });
  });
});

describe('createImportedPackage', () => {
  const en: SubtitleTrack = {
    language: 'en',
    cues: [
      { start: 1100, end: 3000, text: 'It has been a while.' },
      { start: 30_000, end: 31_000, text: 'Good night.' },
    ],
  };

  it('puts every language into the cues of the first', () => {
    const pack = createImportedPackage({ id: 'local:three', tracks: [zh, ja, en] });
    expect(checkPackage(pack)).toEqual([]);
    expect(pack.languages).toEqual(['zh', 'ja', 'en']);
    expect(pack.cues[0]!.text).toEqual({ zh: '好久不见。', ja: 'お久しぶりです。', en: 'It has been a while.' });
    expect(pack.cues.at(-1)).toEqual({ start: 30_000, end: 31_000, text: { en: 'Good night.' } });
    expect(pack.durationMs).toBe(31_000);
  });

  it('is the same whatever order the files came in', () => {
    const fr: SubtitleTrack = { ...en, language: 'fr' };
    const de: SubtitleTrack = { ...en, language: 'de' };
    const pack = createImportedPackage({ id: 'local:x', tracks: [zh, ja, en, de, fr] });
    expect(pack.languages).toEqual(['zh', 'ja', 'en', 'de', 'fr']);
    expect(createImportedPackage({ id: 'local:x', tracks: [fr, en, de, ja, zh] })).toEqual(pack);
  });
});

describe('guessLanguage', () => {
  it('tells Chinese, Japanese, English and Korean apart by their script', () => {
    expect(guessLanguage(zh.cues)).toBe('zh');
    expect(guessLanguage(ja.cues)).toBe('ja');
    expect(guessLanguage([{ text: 'Long time no see.' }, { text: "It's raining hard." }])).toBe('en');
    expect(guessLanguage([{ text: '오랜만이에요.' }])).toBe('ko');
  });

  it('is not misled by a few characters of another script', () => {
    // A Japanese line made of Han characters among lines with kana.
    expect(guessLanguage([{ text: '大丈夫' }, { text: 'そうですか。' }, { text: '本当に？' }])).toBe('ja');
    // A name in Latin letters in a Chinese line; a code in a Japanese one.
    expect(guessLanguage([{ text: '这是 JFX 的新作，演员甲主演。' }])).toBe('zh');
    expect(guessLanguage([{ text: 'JFX-204 を見ましたか。' }])).toBe('ja');
    // One sound written in kana does not make a Chinese file Japanese.
    expect(guessLanguage([{ text: '她说了一声“の”，然后就走了，我也不知道那是什么意思，大概是随口说的吧。' }])).toBe(
      'zh',
    );
  });

  it('returns null when there is nothing to go by', () => {
    expect(guessLanguage([])).toBeNull();
    expect(guessLanguage([{ text: '…' }, { text: '♪ 123' }])).toBeNull();
  });
});
