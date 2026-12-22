import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setLocale } from '../i18n';
import { createRequestReader, type Vocabulary } from './interpret';
import { setNames } from './names';
import type { Interpretation } from './types';

const vocabulary: Vocabulary = {
  people: ['演员甲', '演员乙', '演员丁', '演员戊'],
  series: ['夜话系列', '职场系列'],
  directors: ['导演乙'],
  studios: ['片商一'],
  genres: ['剧情', '夜晚', '职场', '日常'],
  codeLabels: ['JFX'],
  kinds: ['live-action'],
};
const reader = createRequestReader(vocabulary);
const reading = (text: string, kinds = vocabulary.kinds) =>
  (kinds === vocabulary.kinds ? reader : createRequestReader({ ...vocabulary, kinds })).read(text, 2026);
const read = (text: string) => reading(text).tokens;
/** Each token with the words it was read from. */
const sources = (result: Interpretation) => result.spans.map((span) => result.text.slice(...span));

describe('the interpreter (@jfox/query)', () => {
  it('reads the example requests', () => {
    expect(read('2024 年以后、剧情向、有中文字幕')).toEqual([
      { type: 'releasedFrom', year: 2024 },
      { type: 'genre', value: '剧情' },
      { type: 'subtitleLanguage', value: 'zh' },
    ]);
    expect(read('对白多一点、两小时以内')).toEqual([
      { type: 'dialogue', level: 'high' },
      { type: 'maxRuntime', minutes: 120 },
    ]);
    expect(read('和夜话系列类似、演员甲')).toEqual([
      { type: 'similarTo', value: '夜话系列' },
      { type: 'person', value: '演员甲' },
    ]);
  });

  it('drops nothing: the review’s four requests', () => {
    // 剧情 used to vanish after a year in the same phrase.
    expect(read('2024 年以后的剧情片，有中文字幕')).toEqual([
      { type: 'releasedFrom', year: 2024 },
      { type: 'genre', value: '剧情' },
      { type: 'subtitleLanguage', value: 'zh' },
    ]);
    expect(read('演员甲 2023 年以前 剧情')).toEqual([
      { type: 'person', value: '演员甲' },
      { type: 'releasedUntil', year: 2023 },
      { type: 'genre', value: '剧情' },
    ]);
    expect(read('演员甲 2025 年')).toEqual([
      { type: 'person', value: '演员甲' },
      { type: 'releasedFrom', year: 2025 },
      { type: 'releasedUntil', year: 2025 },
    ]);
    expect(read('类型 剧情')).toEqual([{ type: 'genre', value: '剧情' }]);
  });

  it('says where every token came from, and what it ignored', () => {
    const result = reading('我想看 2024 年以后的剧情片，有中文字幕，不要演员甲');
    expect(sources(result)).toEqual(['2024 年以后', '剧情片', '有中文字幕', '不要演员甲']);
    expect(result.ignored.map((span) => result.text.slice(...span))).toEqual(['我想看', '的']);
    expect(result.remainder).toEqual([]);
    // Both ends of a range come from one phrase.
    const range = reading('2020 到 2023 年');
    expect(range.tokens).toEqual([
      { type: 'releasedFrom', year: 2020 },
      { type: 'releasedUntil', year: 2023 },
    ]);
    expect(range.spans[0]).toEqual(range.spans[1]);
  });

  it('keeps what nobody understood as a keyword, and says so', () => {
    const result = reading('演员甲 雨夜');
    expect(result.tokens).toEqual([
      { type: 'person', value: '演员甲' },
      { type: 'keyword', value: '雨夜' },
    ]);
    expect(result.remainder.map((span) => result.text.slice(...span))).toEqual(['雨夜']);
    // 或 between two names is not an "and": it stays, so the screen shows it was not used.
    expect(read('演员甲或演员乙')).toEqual([
      { type: 'person', value: '演员甲' },
      { type: 'keyword', value: '或' },
      { type: 'person', value: '演员乙' },
    ]);
  });

  it('keeps a negation', () => {
    expect(read('不要演员甲')).toEqual([{ type: 'person', value: '演员甲', negated: true }]);
    expect(read('剧情片不要')).toEqual([{ type: 'genre', value: '剧情', negated: true }]);
    expect(read('没有字幕')).toEqual([{ type: 'hasSubtitles', negated: true }]);
    expect(read('没有英文字幕')).toEqual([{ type: 'subtitleLanguage', value: 'en', negated: true }]);
  });

  it('turns an excluded open range into the range that is left', () => {
    expect(read('不要 2020 年以后')).toEqual([{ type: 'releasedUntil', year: 2019 }]);
    expect(read('不要两小时以内')).toEqual([{ type: 'minRuntime', minutes: 121 }]);
  });

  it('reads an order the search has, and keeps one it has not as words', () => {
    const newest = reading('最新的剧情片');
    expect(newest.sort).toBe('newest');
    expect(newest.tokens).toEqual([{ type: 'genre', value: '剧情' }]);
    expect(reading('对白最多').sort).toBe('dialogue');
    expect(reading('最长').sort).toBe('longest');
    expect(reading('最短').sort).toBe('shortest');
    const oldest = reading('最早');
    expect(oldest.sort).toBeNull();
    expect(oldest.tokens).toEqual([{ type: 'keyword', value: '最早' }]);
  });

  it('reads two years joined by 或 as one range', () => {
    expect(read('去年或今年')).toEqual([
      { type: 'releasedFrom', year: 2025 },
      { type: 'releasedUntil', year: 2026 },
    ]);
  });

  it('reads a content kind only when there are two on offer', () => {
    expect(read('动漫')).toEqual([{ type: 'keyword', value: '动漫' }]);
    expect(reading('动漫、2025 年以前', ['live-action', 'animation']).tokens).toEqual([
      { type: 'kind', value: 'animation' },
      { type: 'releasedUntil', year: 2025 },
    ]);
  });

  it('never throws, and an empty request is empty', () => {
    for (const text of ['', '   ', '，，、', '\u0000', 'a'.repeat(2000)]) expect(() => reading(text)).not.toThrow();
    expect(read('')).toEqual([]);
    expect(read('   ')).toEqual([]);
  });

  it('promotes CJK variant entity names to canonical vocabulary tokens', () => {
    const custom = createRequestReader({ ...vocabulary, people: [...vocabulary.people, '濑户花子'] });
    expect(custom.read('瀬戸花子', 2026).tokens).toEqual([{ type: 'person', value: '濑户花子' }]);
    expect(custom.read('瀨戶花子', 2026).tokens).toEqual([{ type: 'person', value: '濑户花子' }]);
  });
});

describe('names in a request', () => {
  const names: Vocabulary = {
    ...vocabulary,
    people: ['Hanako Yamada', '山田はな', '山田花子', '濑户花子', '佐藤葵', '葵'],
    series: ['Night Talk', '夜话系列'],
    studios: ['Studio One', '片商一'],
    genres: ['Train', '剧情', '合集', '录像', '电车'],
  };
  const ask = (text: string, known = names) => createRequestReader(known).read(text, 2026);
  const person = (value: string) => ({ type: 'person', value });

  beforeEach(() => {
    setLocale('zh-CN');
    setNames([
      { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
      { kind: 'series', names: ['夜话系列', 'Night Talk'] },
      { kind: 'studio', names: ['片商一', 'Studio One'] },
      { kind: 'genre', names: ['电车', 'Train'] },
    ]);
  });
  afterEach(() => setNames([]));

  it('finds somebody by any name and spelling, and keeps what was typed', () => {
    for (const text of [
      '山田花子',
      'Hanako Yamada',
      'hanakoyamada',
      '山田はな',
      '山田ハナ',
      '山田 花子',
      '山田・花子',
    ]) {
      const result = ask(text);
      expect(result.tokens, text).toEqual([person('山田花子')]);
      expect(sources(result)).toEqual([text]);
    }
    const result = ask('不要瀬戸 花子，剧情');
    expect(result.tokens).toEqual([
      { ...person('濑户花子'), negated: true },
      { type: 'genre', value: '剧情' },
    ]);
    expect(sources(result)).toEqual(['不要瀬戸 花子', '剧情']);
  });

  it('finds a series, a studio and a genre by another name too', () => {
    expect(ask('night talk').tokens).toEqual([{ type: 'series', value: '夜话系列' }]);
    expect(ask('和 Night Talk 类似').tokens).toEqual([{ type: 'similarTo', value: '夜话系列' }]);
    expect(ask('studio one').tokens).toEqual([{ type: 'studio', value: '片商一' }]);
    expect(ask('StudioOne').tokens).toEqual([{ type: 'studio', value: '片商一' }]);
    expect(ask('not drama').tokens).toEqual([{ type: 'genre', value: '剧情', negated: true }]);
  });

  it('names them as the interface does, if the catalogue has that name', () => {
    setLocale('en');
    expect(ask('山田花子').tokens).toEqual([person('Hanako Yamada')]);
    expect(ask('电车').tokens).toEqual([{ type: 'genre', value: 'Train' }]);
    expect(ask('山田はな', { ...names, people: ['山田花子'] }).tokens).toEqual([person('山田花子')]);
  });

  it('asks once for somebody named twice', () => {
    const result = ask('Hanako Yamada、山田花子');
    expect(result.tokens).toEqual([person('山田花子')]);
    expect(result.ignored.map((span) => result.text.slice(...span))).toEqual(['山田花子']);
    // Read in two ways: by a name, and by a word that needed the clause to itself.
    expect(ask('剧情 雨夜，drama').tokens).toEqual([
      { type: 'genre', value: '剧情' },
      { type: 'keyword', value: '雨夜' },
    ]);
    expect(ask('山田花子，不要 Hanako Yamada').tokens).toEqual([
      person('山田花子'),
      { ...person('山田花子'), negated: true },
    ]);
  });

  it('prefers a whole name to somebody who is called half of it', () => {
    expect(ask('佐藤 葵').tokens).toEqual([person('佐藤葵')]);
    expect(ask('雨夜 葵').tokens).toEqual([{ type: 'keyword', value: '雨夜' }, person('葵')]);
  });

  it('takes an ordinary word for a genre only where that leaves nothing unread', () => {
    expect(ask('train').tokens).toEqual([{ type: 'genre', value: '电车' }]);
    expect(ask('drama with Hanako Yamada').tokens).toEqual([{ type: 'genre', value: '剧情' }, person('山田花子')]);
    expect(ask('night train, drama').tokens).toEqual([
      { type: 'keyword', value: 'night' },
      { type: 'keyword', value: 'train' },
      { type: 'genre', value: '剧情' },
    ]);
    expect(ask('like night train').tokens).toEqual([{ type: 'similarTo', value: 'night train' }]);
    // The table has it for 录像.
    expect(ask('a video with drama').tokens).toEqual([{ type: 'genre', value: '剧情' }]);
    // On the screen the genre has this name, so nobody means another thing by it.
    setLocale('en');
    expect(ask('train tonight').tokens).toEqual([
      { type: 'genre', value: 'Train' },
      { type: 'keyword', value: 'tonight' },
    ]);
  });

  it('reads a word two genres share in a language as the one it stands for', () => {
    setLocale('es');
    const read = (text: string, genres: string[]) => ask(text, { ...names, genres }).tokens;
    const genre = (value: string) => [{ type: 'genre', value }];
    const both = ['特别篇', '企划', 'Especial'];
    expect(read('特别篇', both)).toEqual(genre('特别篇'));
    expect(read('企划', both)).toEqual(genre('Especial'));
    expect(read('especial', both)).toEqual(genre('Especial'));
    // This one is called so on the screen, and there is no other.
    expect(read('especial', ['特别篇'])).toEqual(genre('特别篇'));
  });

  it('leaves what it does not know as it was typed', () => {
    expect(ask('大概兩小時的劇情片、好久不見 瀨戶、“山田 花子”').tokens).toEqual([
      { type: 'minRuntime', minutes: 105 },
      { type: 'maxRuntime', minutes: 135 },
      { type: 'genre', value: '剧情' },
      { type: 'keyword', value: '好久不見' },
      { type: 'keyword', value: '瀨戶' },
      { type: 'keyword', value: '山田 花子' },
    ]);
    expect(ask('和好久不見类似').tokens).toEqual([{ type: 'similarTo', value: '好久不見' }]);
  });

  it('finds names beside a code', () => {
    const result = ask('jfx204瀨戶花子 drama');
    expect(result.tokens).toEqual([
      { type: 'code', value: 'JFX-204' },
      person('濑户花子'),
      { type: 'genre', value: '剧情' },
    ]);
    expect(sources(result)).toEqual(['jfx204', '瀨戶花子', 'drama']);
  });
});

describe('catalogue codes in a request (@jfox/codes)', () => {
  it('reads every spelling as the canonical code', () => {
    for (const text of ['jfx204', 'JFX-204', 'JFX-00204', 'jfx 204', 'ＪＦＸ－２０４', '番号 JFX-204']) {
      expect(read(text), text).toEqual([{ type: 'code', value: 'JFX-204' }]);
    }
  });

  it('keeps what is glued to a code as its variant, and sets a tag in front aside', () => {
    const result = reading('[xxx]JFX-204-C');
    expect(result.tokens).toEqual([{ type: 'code', value: 'JFX-204', variant: 'sub' }]);
    expect(sources(result)).toEqual(['JFX-204-C']);
    expect(result.ignored.map((span) => result.text.slice(...span))).toEqual(['xxx']);
    expect(read('jfx-204-uc')).toEqual([{ type: 'code', value: 'JFX-204', variant: 'uncut+sub' }]);
    expect(read('JFX-204C 好久不见')).toEqual([
      { type: 'code', value: 'JFX-204', variant: 'sub' },
      { type: 'keyword', value: '好久不见' },
    ]);
  });

  it('keeps the words the rules read together with a code', () => {
    const result = reading('jfx204好久不见');
    expect(result.tokens).toContainEqual({ type: 'code', value: 'JFX-204' });
    expect(result.tokens.filter((token) => token.type === 'keyword').map((token) => token.value)).toEqual(['好久不见']);
  });

  it('reads words after a space as the request, not as a variant', () => {
    expect(read('JFX-204 中文字幕')).toEqual([
      { type: 'code', value: 'JFX-204' },
      { type: 'subtitleLanguage', value: 'zh' },
    ]);
    expect(read('jfx204 的字幕')).toEqual([{ type: 'code', value: 'JFX-204' }, { type: 'hasSubtitles' }]);
  });

  it('leaves a code inside a phrase to the phrase', () => {
    expect(read('和jfx00204类似')).toEqual([{ type: 'similarTo', value: 'JFX-204' }]);
    expect(read('不要JFX-204')).toEqual([{ type: 'code', value: 'JFX-204', negated: true }]);
  });

  it('writes a code of another label canonically too', () => {
    expect(read('abc-00123')).toEqual([{ type: 'code', value: 'ABC-123' }]);
  });
});
