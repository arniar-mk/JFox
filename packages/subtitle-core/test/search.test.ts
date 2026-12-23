import { describe, expect, it } from 'vitest';
import { findRanges, foldText, searchCues, shareHits, splitByRanges, type Cue } from '../src/index';

const cues: Cue[] = [
  {
    start: 0,
    end: 1000,
    text: { zh: '请进，外面雨很大。', ja: 'どうぞ、外はひどい雨ですね。', en: 'Come in, it is pouring out there.' },
  },
  {
    start: 2000,
    end: 3000,
    text: { zh: '雨好像小了。', ja: '雨、少し弱くなりましたね。', en: 'The rain seems to be easing.' },
  },
  { start: 4000, end: 5000, text: { zh: '好久不见。', en: 'It has been a long time.' } },
  { start: 6000, end: 7000, text: { zh: '（听不清）', ja: '（聞き取れません）', en: '(unclear)' }, flags: ['unclear'] },
];

describe('foldText', () => {
  it('lower-cases and applies NFKC', () => {
    expect(foldText('ＡＢＣ Rain')).toBe('abc rain');
    expect(foldText('ｶﾞｲﾄﾞ')).toBe('がいど');
    expect(foldText('ΟΔΟΣ')).toBe(foldText('οδοσ'));
  });
});

describe('findRanges', () => {
  it('finds every non-overlapping occurrence', () => {
    expect(findRanges('aaaa', 'aa')).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(findRanges('雨、雨、雨', '雨')).toEqual([
      [0, 1],
      [2, 3],
      [4, 5],
    ]);
  });

  it('is case-insensitive and reports ranges in the original text', () => {
    const text = 'The Rain seems to be easing.';
    const [range] = findRanges(text, foldText('RAIN'));
    expect(text.slice(range![0], range![1])).toBe('Rain');
  });

  it('matches full-width text with a half-width query', () => {
    const text = '第ＪＦＸ－２０４号';
    const ranges = findRanges(text, foldText('jfx'));
    expect(ranges).toEqual([[1, 4]]);
    expect(text.slice(1, 4)).toBe('ＪＦＸ');
  });

  it('maps a composed match back onto decomposed characters', () => {
    const text = 'ｶﾞｲﾄﾞです'; // half-width kana with separate voicing marks
    const ranges = findRanges(text, foldText('ガイド'));
    expect(ranges).toEqual([[0, 5]]);
    const accent = 'café au lait';
    expect(findRanges(accent, foldText('café'))).toEqual([[0, 5]]);
  });

  it('selects the whole ligature when a hit falls inside it', () => {
    const text = 'a ﬁne day';
    expect(findRanges(text, 'f')).toEqual([[2, 3]]);
    expect(findRanges(text, 'ine')).toEqual([[2, 5]]);
  });

  it('keeps surrogate pairs whole', () => {
    const text = '𠮷野家で𝐀';
    expect(findRanges(text, foldText('野家'))).toEqual([[2, 4]]);
    expect(findRanges(text, 'a')).toEqual([[5, 7]]);
  });

  it('returns nothing for an empty query or text', () => {
    expect(findRanges('abc', '')).toEqual([]);
    expect(findRanges('', 'a')).toEqual([]);
    expect(findRanges('abc', 'x')).toEqual([]);
  });
});

describe('searchCues', () => {
  it('searches every language by default', () => {
    const hits = searchCues(cues, '雨');
    expect(hits.map((h) => h.index)).toEqual([0, 1]);
    expect(hits[0]!.ranges).toEqual({ zh: [[5, 6]], ja: [[9, 10]] });
    expect(hits[1]!.ranges.zh).toEqual([[0, 1]]);
    expect(hits[1]!.cue).toBe(cues[1]);
  });

  it('limits the search to chosen languages', () => {
    expect(searchCues(cues, '雨', { languages: ['en'] })).toEqual([]);
    const hits = searchCues(cues, 'RAIN', { languages: ['en', 'zh'] });
    expect(hits).toHaveLength(1);
    expect(Object.keys(hits[0]!.ranges)).toEqual(['en']);
  });

  it('skips languages a cue does not have', () => {
    expect(searchCues(cues, 'long time', { languages: ['ja', 'en'] }).map((h) => h.index)).toEqual([2]);
  });

  it('trims the query and ignores an empty one', () => {
    expect(searchCues(cues, '  pouring ').map((h) => h.index)).toEqual([0]);
    expect(searchCues(cues, '   ')).toEqual([]);
  });

  it('matches punctuation variants through normalisation', () => {
    expect(searchCues(cues, '(听不清)').map((h) => h.index)).toEqual([3]);
  });

  it('stops at the limit', () => {
    expect(searchCues(cues, 'i', { languages: ['en'], limit: 2 })).toHaveLength(2);
  });
});

describe('shareHits', () => {
  const films = [['a1', 'a2', 'a3', 'a4', 'a5', 'a6'], [], ['b1', 'b2'], ['c1', 'c2', 'c3', 'c4']];

  it('keeps everything that fits, film by film', () => {
    expect(shareHits(films, 12)).toEqual(films.flat());
    expect(shareHits([], 12)).toEqual([]);
  });

  it('gives the first hits of every film where they do not all fit', () => {
    expect(shareHits(films, 9)).toEqual(['a1', 'a2', 'a3', 'a4', 'b1', 'b2', 'c1', 'c2', 'c3']);
    expect(shareHits(films, 2)).toEqual(['a1', 'b1']);
  });
});

describe('splitByRanges', () => {
  it('splits text into plain and hit pieces', () => {
    expect(splitByRanges('外面雨很大', [[2, 3]])).toEqual([
      { text: '外面', hit: false },
      { text: '雨', hit: true },
      { text: '很大', hit: false },
    ]);
  });

  it('handles hits at both ends and no hits at all', () => {
    expect(
      splitByRanges('abc', [
        [0, 1],
        [2, 3],
      ]),
    ).toEqual([
      { text: 'a', hit: true },
      { text: 'b', hit: false },
      { text: 'c', hit: true },
    ]);
    expect(splitByRanges('abc', undefined)).toEqual([{ text: 'abc', hit: false }]);
    expect(splitByRanges('', [])).toEqual([]);
  });
});

describe('folding beyond case', () => {
  it('matches katakana and hiragana either way', () => {
    expect(foldText('アリガトウ')).toBe(foldText('ありがとう'));
    expect(foldText('ヴァイオリン ヽヾ')).toBe('ゔぁいおりん ゝゞ');
    const text = '覚えていてくれて、ありがとう。';
    expect(findRanges(text, foldText('アリガトウ'))).toEqual([[9, 14]]);
    expect(findRanges('アリガトウ', foldText('ありがとう'))).toEqual([[0, 5]]);
    // The long-vowel mark and the middle dot are not letters and stay as they are.
    expect(foldText('コーヒー・ミルク')).toBe('こーひー・みるく');
  });

  it('matches sharp s as ss and maps the hit back to the original text', () => {
    expect(foldText('Straße')).toBe('strasse');
    const text = 'Die Straße ist nass.';
    const [range] = findRanges(text, foldText('strasse'));
    expect(text.slice(range![0], range![1])).toBe('Straße');
    const [tail] = findRanges(text, foldText('nass'));
    expect(text.slice(tail![0], tail![1])).toBe('nass');
  });

  it('matches a dotted capital I with a plain i', () => {
    expect(foldText('İstanbul')).toBe('istanbul');
    const text = 'İstanbul, İzmir';
    expect(findRanges(text, foldText('istanbul'))).toEqual([[0, 8]]);
    expect(findRanges(text, foldText('izmir'))).toEqual([[10, 15]]);
  });

  it('finds kana lines whichever script the query is typed in', () => {
    const hits = searchCues(cues, 'ドウゾ', { languages: ['ja'] });
    expect(hits.map((hit) => hit.index)).toEqual([0]);
    expect(hits[0]!.ranges.ja).toEqual([[0, 3]]);
  });
});
