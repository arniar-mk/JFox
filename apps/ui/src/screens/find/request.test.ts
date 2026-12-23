import { dialogueShare } from '@jfox/subtitle-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MockApi } from '../../data/mockApi';
import { nameOf, setNames } from '../../data/names';
import type { FilterToken } from '../../data/types';
import { setLocale, t, tKind } from '../../i18n';
import { followLabel } from '../../i18n/content';
import { describeToken } from '../../i18n/format';
import { parseHash } from '../../lib/routes';
import {
  clipLabel,
  defaultSort,
  exampleSources,
  exampleText,
  filterChips,
  foundText,
  isNameToken,
  keywordsOf,
  kindInEffect,
  mentionsSubtitles,
  mentionsSubtitleConditions,
  namesIn,
  offeredTokens,
  phraseFor,
  phraseOf,
  readRequest,
  requestHref,
  resultFact,
  scopeOf,
  setDurationRange,
  setYearRange,
  sortInEffect,
  sortsFor,
  soughtName,
  sourceBeside,
  suggestDrop,
  textAfterEdit,
  toggleTokenNegated,
  toggleValueToken,
  tokenKey,
  withOnlySubtitled,
  withoutToken,
} from './request';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

const released: FilterToken = { type: 'releasedFrom', year: 2024 };
const genre: FilterToken = { type: 'genre', value: '剧情' };
const chinese: FilterToken = { type: 'subtitleLanguage', value: 'zh' };
const person: FilterToken = { type: 'person', value: '演员甲' };
const word: FilterToken = { type: 'keyword', value: '好久不见' };

/** What the screen reads back after going to an address. */
const roundTrip = (address: string) => readRequest(parseHash(address).query);

describe('the request in the address', () => {
  it('reads a sentence without tokens as not interpreted yet', () => {
    expect(readRequest({ q: ' 2024 年以后、剧情向 ' })).toEqual({
      text: '2024 年以后、剧情向',
      tokens: null,
      tab: null,
      sort: null,
    });
  });

  it('reads nothing at all as an empty request, not as one to interpret', () => {
    expect(readRequest({})).toEqual({ text: '', tokens: [], tab: null, sort: null });
    expect(readRequest({ q: '   ' }).tokens).toEqual([]);
  });

  it('reads tokens without a sentence: a follow opened from the sidebar', () => {
    expect(readRequest({ f: 'person:演员甲' })).toMatchObject({ text: '', tokens: [person] });
  });

  it('ignores a tab or an order it does not know', () => {
    expect(readRequest({ tab: 'people', sort: 'oldest' })).toMatchObject({ tab: null, sort: null });
    expect(readRequest({ tab: 'lines', sort: 'dialogue' })).toMatchObject({ tab: 'lines', sort: 'dialogue' });
  });

  it('survives the trip through the address', () => {
    const request = {
      text: '2024 年以后、剧情向、有中文字幕',
      tokens: [released, genre, chinese],
      tab: 'lines',
      sort: 'newest',
    } as const;
    expect(roundTrip(requestHref(request))).toEqual(request);
  });

  it('keeps an unread sentence unread', () => {
    const address = requestHref({ text: '演员甲', tokens: null, tab: 'lines' });
    expect(roundTrip(address)).toEqual({ text: '演员甲', tokens: null, tab: 'lines', sort: null });
  });

  it('drops the sentence with its last token, so that it is not read again', () => {
    const address = requestHref({ text: '演员甲', tokens: withoutToken([person], 0), sort: 'newest' });
    expect(roundTrip(address)).toEqual({ text: '', tokens: [], tab: null, sort: 'newest' });
  });

  it('keeps the sentence as typed while some of its tokens remain', () => {
    const address = requestHref({ text: '2024 年以后、剧情向', tokens: withoutToken([released, genre], 0) });
    expect(roundTrip(address)).toMatchObject({ text: '2024 年以后、剧情向', tokens: [genre] });
  });
});

describe('editing tokens', () => {
  it('removes one token by position', () => {
    expect(withoutToken([released, genre, chinese], 1)).toEqual([released, chinese]);
  });

  it('adds "only with subtitles" as a token at the end', () => {
    const on = withOnlySubtitled([person]);
    expect(on).toEqual([person, { type: 'hasSubtitles' }]);
    expect(mentionsSubtitles([person])).toBe(false);
    expect(mentionsSubtitles(on)).toBe(true);
    expect(withOnlySubtitled(on)).toEqual(on);
  });

  /* The review's case: 字幕：中文 and a lit 只看有字幕 were the same filter twice. */
  it('leaves a request that says anything about subtitles as it is', () => {
    const none: FilterToken = { type: 'hasSubtitles', negated: true };
    const noEnglish: FilterToken = { type: 'subtitleLanguage', value: 'en', negated: true };
    for (const said of [chinese, none, noEnglish]) {
      expect(mentionsSubtitles([person, said])).toBe(true);
      expect(withOnlySubtitled([said, person])).toEqual([said, person]);
    }
  });

  it('separates the words to look for from the rest', () => {
    expect(keywordsOf([person, word])).toEqual(['好久不见']);
    expect(scopeOf([person, word])).toEqual([person]);
  });

  it('words tokens for a kind the request names', () => {
    expect(kindInEffect([person], 'live-action')).toBe('live-action');
    expect(kindInEffect([{ type: 'kind', value: 'animation' }, person], 'live-action')).toBe('animation');
  });
});

describe('the text of an edited request', () => {
  it('says each token in words the interpreter reads back', () => {
    expect(phraseOf(released)).toBe('2024 年以后');
    expect(phraseOf(chinese)).toBe('有中文字幕');
    expect(phraseOf({ type: 'similarTo', value: '夜话系列' })).toBe('和夜话系列类似');
    expect(phraseOf({ type: 'kind', value: 'animation' })).toBe('动漫');
    expect(phraseFor([released, genre, chinese])).toBe('2024 年以后、剧情、有中文字幕');
  });

  it('writes a year asked for on its own as one', () => {
    expect(phraseFor([{ type: 'releasedFrom', year: 2025 }, { type: 'releasedUntil', year: 2025 }, person])).toBe(
      '2025 年、演员甲',
    );
    expect(phraseFor([{ type: 'releasedUntil', year: 2025 }])).toBe('2025 年以前');
  });

  it('stays empty for a request that came without words', () => {
    expect(textAfterEdit('', [person])).toBe('');
    expect(textAfterEdit('2024 年以后、剧情向、有中文字幕', [genre, chinese])).toBe('剧情、有中文字幕');
  });

  /*
   * The review's case: remove 发行：2024 年以后 from "2024 年以后、剧情向、有中文字幕",
   * add "、演员甲" to the field and send it. The year must not come back.
   */
  describe('read back by the interpreter', () => {
    const api = new MockApi({ kinds: ['live-action', 'animation'] });
    const read = async (text: string) => (await api.interpretRequest(text)).tokens;
    const requests = [
      '2024 年以后、剧情向、有中文字幕',
      '对白多一点、两小时以内',
      '和夜话系列类似、有日文字幕',
      '2025 年、演员甲、有英文字幕',
      'jfx204 好久不见',
      '演员乙、90 分钟以上、对白少',
      '动漫、2025 年以前、日常',
      '片商一、有字幕',
      '剧情、不要演员甲、没有英文字幕',
      'JFX-204-C、不要对白多',
      '最早的剧情片、演员乙',
    ];

    it('gives the same tokens for every request with any one token removed', async () => {
      for (const text of requests) {
        const tokens = await read(text);
        expect(tokens.length, text).toBeGreaterThan(1);
        expect(await read(phraseFor(tokens)), text).toEqual(tokens);
        for (let index = 0; index < tokens.length; index++) {
          const left = withoutToken(tokens, index);
          expect(await read(phraseFor(left)), `${text} without ${index}`).toEqual(left);
        }
      }
    });

    it('does not bring a removed token back when more is typed after it', async () => {
      const tokens = await read('2024 年以后、剧情向、有中文字幕');
      const edited = textAfterEdit('2024 年以后、剧情向、有中文字幕', withoutToken(tokens, 0));
      expect(await read(`${edited}、演员甲`)).toEqual([genre, chinese, person]);
    });

    it('knows every language of subtitles by the word the request has for it', async () => {
      try {
        for (const locale of ['zh-CN', 'en', 'es'] as const) {
          setLocale(locale);
          for (const value of ['zh', 'ja', 'en', 'es', 'ko']) {
            const tokens: FilterToken[] = [
              { type: 'subtitleLanguage', value },
              { type: 'subtitleLanguage', value, negated: true },
            ];
            for (const token of tokens) {
              expect(await read(phraseOf(token)), `${locale}: ${phraseOf(token)}`).toEqual([token]);
            }
          }
        }
      } finally {
        setLocale('zh-CN');
      }
    });

    it('round-trips phraseFor cleanly in en and es', async () => {
      const sample: FilterToken[] = [
        { type: 'releasedFrom', year: 2024 },
        { type: 'maxRuntime', minutes: 120 },
        { type: 'subtitleLanguage', value: 'zh' },
        { type: 'dialogue', level: 'high' },
        { type: 'similarTo', value: '夜话系列' },
      ];
      try {
        for (const locale of ['en', 'es'] as const) {
          setLocale(locale);
          const phrased = phraseFor(sample);
          expect(await read(phrased), `${locale}: ${phrased}`).toEqual(sample);
        }
      } finally {
        setLocale('zh-CN');
      }
    });
  });
});

describe('content kinds that are not on offer', () => {
  const animation: FilterToken = { type: 'kind', value: 'animation' };
  const name = (kind: string) => (kind === 'animation' ? '动漫' : '真人');

  it('keeps a kind token when the kind is offered', () => {
    expect(offeredTokens([animation, person], ['live-action', 'animation'], name, true)).toEqual([animation, person]);
  });

  it('reads the kind as the word that was typed when it is not', () => {
    expect(offeredTokens([animation, person], ['live-action'], name, true)).toEqual([
      { type: 'keyword', value: '动漫' },
      person,
    ]);
  });

  it('does not repeat a token that this produces twice', () => {
    expect(offeredTokens([animation, { type: 'keyword', value: '动漫' }], ['live-action'], name, true)).toEqual([
      { type: 'keyword', value: '动漫' },
    ]);
  });
});

describe('conditions on subtitles without the subtitle library', () => {
  const high: FilterToken = { type: 'dialogue', level: 'high' };
  const any: FilterToken = { type: 'hasSubtitles' };

  it('are no conditions at all: nothing could meet them', () => {
    expect(offeredTokens([released, chinese, high, person, any], ['live-action'], () => '', false)).toEqual([
      released,
      person,
    ]);
    expect(offeredTokens([{ ...chinese, negated: true }, released], ['live-action'], () => '', false)).toEqual([
      released,
    ]);
    expect(offeredTokens([released, chinese, high], ['live-action'], () => '', true)).toEqual([
      released,
      chinese,
      high,
    ]);
  });

  it('are said in a request only when the library is there', () => {
    expect(mentionsSubtitleConditions([released, person])).toBe(false);
    expect(mentionsSubtitleConditions([released, { ...high, negated: true }])).toBe(true);
    expect(mentionsSubtitleConditions([any])).toBe(true);
  });

  it('leave "most dialogue" out of the orders, and an order chosen in the address with it', () => {
    expect(sortsFor([word], false)).toEqual(['relevance', 'popular', 'newest', 'longest', 'shortest']);
    expect(sortsFor([], false)).toEqual(['popular', 'newest', 'longest', 'shortest']);
    expect(sortInEffect('dialogue', [word], false)).toBe('relevance');
    expect(sortInEffect('dialogue', [released], false)).toBe('popular');
  });
});

describe('the order of results', () => {
  it('defaults to popular and hides dialogue without subtitle conditions', () => {
    expect(defaultSort([])).toBe('popular');
    expect(sortsFor([], true)).toEqual(['popular', 'newest', 'longest', 'shortest']);
    expect(sortInEffect('relevance', [], true)).toBe('popular');
    expect(sortInEffect('dialogue', [], true)).toBe('popular');
  });

  it('is by relevance for words to look for, unless the user chose', () => {
    expect(defaultSort([person, word])).toBe('relevance');
    expect(sortsFor([word], true)).toEqual(['relevance', 'popular', 'newest', 'longest', 'shortest']);
    expect(sortsFor([word, chinese], true)).toEqual(['relevance', 'popular', 'newest', 'longest', 'shortest', 'dialogue']);
    expect(sortInEffect(null, [word], true)).toBe('relevance');
    expect(sortInEffect('dialogue', [word, chinese], true)).toBe('dialogue');
    expect(sortInEffect('longest', [word], true)).toBe('longest');
  });

  it('offers relevance only with words: names and filters leave nothing to rank by', () => {
    expect(defaultSort([person, chinese])).toBe('popular');
    expect(sortsFor([person, released], true)).toEqual(['popular', 'newest', 'longest', 'shortest']);
    expect(sortInEffect('relevance', [person], true)).toBe('popular');
    // A word excluded is nothing to look for.
    expect(defaultSort([{ ...word, negated: true }])).toBe('popular');
  });

  /* The review's case: 对白多一点、两小时以内 listed the least talkative first. */
  it('puts the most dialogue first for a request that asks for more of it', () => {
    const high: FilterToken = { type: 'dialogue', level: 'high' };
    const low: FilterToken = { type: 'dialogue', level: 'low' };
    expect(defaultSort([high, { type: 'maxRuntime', minutes: 120 }])).toBe('dialogue');
    expect(defaultSort([high, word])).toBe('dialogue');
    expect(defaultSort([{ ...low, negated: true }])).toBe('dialogue');
    expect(defaultSort([low])).toBe('popular');
    expect(defaultSort([{ ...high, negated: true }])).toBe('popular');
    expect(sortInEffect(null, [high], true)).toBe('dialogue');
    expect(sortInEffect('newest', [high], true)).toBe('newest');
  });

  it('lists the most talkative first for the example request', async () => {
    const api = new MockApi();
    const reading = await api.interpretRequest(exampleText({ kind: 'dialogue' }, 'live-action', nameOf));
    const sort = sortInEffect(reading.sort ?? null, reading.tokens, true);
    expect(sort).toBe('dialogue');
    const { titles } = await api.searchTitles({ tokens: reading.tokens, kind: 'live-action', sort });
    expect(titles.length).toBeGreaterThan(1);
    const shares = titles.map((title) =>
      title.subtitles ? dialogueShare(title.subtitles.band, title.subtitles.durationMs) : 0,
    );
    expect(shares).toEqual([...shares].sort((a, b) => b - a));
  });

  it('puts on a card the fact the order or the request is about', () => {
    expect(resultFact('newest', [])).toBe('released');
    expect(resultFact('longest', [])).toBe('runtime');
    expect(resultFact('shortest', [])).toBe('runtime');
    expect(resultFact('dialogue', [released])).toBe('dialogue');
    expect(resultFact('relevance', [{ type: 'dialogue', level: 'high' }, released])).toBe('dialogue');
    expect(resultFact('relevance', [released, genre])).toBe('released');
    expect(resultFact('popular', [{ type: 'maxRuntime', minutes: 90 }])).toBe('runtime');
    expect(resultFact('relevance', [person])).toBeNull();
  });
});

describe('which token to give up', () => {
  const found = (...totals: number[]) => totals.map((total) => ({ total }));

  it('suggests nothing for a single token', () => {
    expect(suggestDrop([person], found(10))).toBeNull();
  });

  it('suggests nothing when no single removal brings results back', () => {
    expect(suggestDrop([person, chinese], found(0, 0))).toBeNull();
  });

  it('gives up what narrows before what the user is sure of', () => {
    // Without the person there are more titles, but the person is the point of the request.
    expect(suggestDrop([person, chinese], found(8, 2))).toEqual({ index: 1, found: { total: 2 } });
    expect(suggestDrop([{ type: 'maxRuntime', minutes: 90 }, released, person], found(3, 5, 9))).toEqual({
      index: 0,
      found: { total: 3 },
    });
  });

  it('skips a token whose removal does not help', () => {
    expect(suggestDrop([{ type: 'dialogue', level: 'high' }, person], found(0, 4))).toEqual({
      index: 1,
      found: { total: 4 },
    });
  });

  it('prefers the removal with more results among tokens of one type', () => {
    const tokens: FilterToken[] = [
      { type: 'genre', value: '剧情' },
      { type: 'genre', value: '旅行' },
    ];
    expect(suggestDrop(tokens, found(2, 5))).toEqual({ index: 1, found: { total: 5 } });
  });

  it('knows when the sources have more without it', () => {
    const without = [{ total: 0 }, { total: 66, hasMore: true }];
    expect(foundText(suggestDrop([person, chinese], without)!.found)).toBe('66+');
  });
});

describe('how many titles there are', () => {
  it('is a number once all of them have been read, and at least that many before', () => {
    expect(foundText({ total: 258 })).toBe('258');
    expect(foundText({ total: 66, hasMore: true })).toBe('66+');
    expect(foundText({ total: 1258, hasMore: true })).toBe('1,258+');
    expect(foundText({ total: 0, hasMore: true })).toBe('0');
  });
});

describe('what a request of one token looked for', () => {
  it('is its word, its code or its name', () => {
    expect(soughtName(word)).toBe('好久不见');
    expect(soughtName({ type: 'code', value: 'JFX-204' })).toBe('JFX-204');
    expect(soughtName(person)).toBe('演员甲');
  });

  it('is nothing to name for a condition, or for what is excluded', () => {
    expect(soughtName(released)).toBeNull();
    expect(soughtName(chinese)).toBeNull();
    expect(soughtName({ ...word, negated: true })).toBeNull();
  });
});

describe('the name of a field', () => {
  afterEach(() => setLocale('zh-CN'));

  it.each(['zh-CN', 'en', 'es'] as const)('is the same on a chip as on the title page (%s)', (locale) => {
    setLocale(locale);
    const until: FilterToken = { type: 'releasedUntil', year: 2025 };
    const lengths: FilterToken[] = [
      { type: 'minRuntime', minutes: 60 },
      { type: 'maxRuntime', minutes: 90 },
    ];
    const fields: Array<[name: string, tokens: FilterToken[]]> = [
      [t('meta.genre'), [genre]],
      [t('meta.series'), [{ type: 'series', value: '夜话系列' }]],
      [t('meta.runtime'), lengths],
      [tKind('meta.released', 'live-action'), [released, until]],
      [tKind('meta.studio', 'live-action'), [{ type: 'studio', value: '片商一' }]],
      [tKind('meta.cast', 'live-action'), [person]],
      [tKind('meta.director', 'live-action'), [{ type: 'director', value: '导演乙' }]],
    ];
    for (const [name, tokens] of fields) {
      const { range } = filterChips(tokens)[0]!;
      const chips = [...tokens.map((token) => describeToken(token)), ...(range ? [range] : [])];
      for (const chip of chips) expect(chip.split(/[:：]/)[0]).toBe(name);
    }
  });
});

describe('the words a token was read from', () => {
  it('are shown when they say more than the label', () => {
    expect(sourceBeside('剧情片', '题材：剧情')).toBe('剧情片');
    expect(sourceBeside(' 两小时以内', '时长：120 分钟以内')).toBe('两小时以内');
  });

  it('are left out when the label says them already, quotes and order aside', () => {
    expect(sourceBeside('演员甲', '演员：演员甲')).toBeUndefined();
    expect(sourceBeside('有字幕', '字幕：有')).toBeUndefined();
    expect(sourceBeside('“好久不见”', '关键词：好久不见')).toBeUndefined();
    expect(sourceBeside('2025 年', '发行：2025 年以后')).toBeUndefined();
    expect(sourceBeside('  ', '关键词：好久不见')).toBeUndefined();
  });
});

describe('a token named in a sentence', () => {
  it('is cut short when it is long, by characters', () => {
    expect(clipLabel('字幕：中文')).toBe('字幕：中文');
    expect(clipLabel('关键词：一二三四五六', 8)).toBe('关键词：一二三四…');
    expect(clipLabel('𠀀𠀁𠀂𠀃', 2)).toBe('𠀀𠀁…');
  });
});

describe('the requests offered while nothing is typed', () => {
  it('builds the third on a followed series, then on a followed person', () => {
    expect(
      exampleSources(
        [
          { kind: 'person', name: '演员甲' },
          { kind: 'series', name: '夜话系列' },
        ],
        true,
      ),
    ).toEqual([{ kind: 'recent' }, { kind: 'dialogue' }, { kind: 'series', name: '夜话系列' }]);
    expect(exampleSources([{ kind: 'person', name: '演员甲' }], true)[2]).toEqual({
      kind: 'person',
      name: '演员甲',
    });
  });

  it('still offers three when nobody is followed', () => {
    expect(exampleSources([{ kind: 'studio', name: '片商一' }], true)).toEqual([
      { kind: 'recent' },
      { kind: 'dialogue' },
      { kind: 'longest' },
    ]);
  });

  it('ask for an order instead of dialogue while no title has subtitles', () => {
    expect(exampleSources([{ kind: 'series', name: '夜话系列' }], false)).toEqual([
      { kind: 'recent' },
      { kind: 'newest' },
      { kind: 'series', name: '夜话系列' },
    ]);
    expect(exampleSources([], false)).toEqual([{ kind: 'recent' }, { kind: 'newest' }, { kind: 'longest' }]);
  });
});

describe('visual filter bar helpers', () => {
  it('groups a single year and duration into two removable chips with their original offsets', () => {
    const tokens = setDurationRange(setYearRange([person], 2025, 2025), 60, 150);
    expect(filterChips(tokens).map(({ index, range }) => [index, range])).toEqual([
      [0, undefined],
      [1, '发行：2025 年'],
      [3, '时长：60–150 分钟'],
    ]);
    expect(filterChips(setYearRange([], 2020, 2023))[0]?.range).toBe('发行：2020–2023 年');
    expect(filterChips(toggleTokenNegated(tokens, 2))).toHaveLength(4);
    expect(filterChips(setYearRange([], 2025, 2023))).toHaveLength(2);
  });

  it('toggles genre, studio and person tokens cleanly', () => {
    let tokens: FilterToken[] = toggleValueToken([], 'genre', '剧情');
    expect(tokens).toEqual([{ type: 'genre', value: '剧情' }]);
    expect(toggleValueToken(toggleTokenNegated(tokens, 0), 'genre', '剧情')).toEqual(tokens);
    tokens = toggleValueToken(tokens, 'studio', '片商一');
    expect(tokens).toEqual([
      { type: 'genre', value: '剧情' },
      { type: 'studio', value: '片商一' },
    ]);
    tokens = toggleValueToken(tokens, 'genre', '剧情');
    expect(tokens).toEqual([{ type: 'studio', value: '片商一' }]);
  });

  it('replaces non-negated year and duration bounds while keeping negated filters', () => {
    const start: FilterToken[] = [
      { type: 'releasedFrom', year: 2020 },
      { type: 'releasedUntil', year: 2020, negated: true },
      person,
    ];
    expect(setYearRange(start, 2024, 2025)).toEqual([
      { type: 'releasedUntil', year: 2020, negated: true },
      person,
      { type: 'releasedFrom', year: 2024 },
      { type: 'releasedUntil', year: 2025 },
    ]);
    expect(setDurationRange([person, { type: 'minRuntime', minutes: 60 }], 150, null)).toEqual([
      person,
      { type: 'minRuntime', minutes: 150 },
    ]);
  });

  it('toggles negated without ever leaving negated: false', () => {
    const once = toggleTokenNegated([person], 0);
    expect(once).toEqual([{ ...person, negated: true }]);
    const twice = toggleTokenNegated(once, 0);
    expect(twice).toEqual([person]);
    expect('negated' in twice[0]!).toBe(false);
  });
});

describe('somebody with several names', () => {
  beforeEach(() =>
    setNames([
      { kind: 'person', names: ['山田華子', 'Hanako Yamada'] },
      { kind: 'studio', names: ['片商一', 'Studio One'] },
    ]),
  );
  afterEach(() => {
    setNames([]);
    setLocale('zh-CN');
  });

  const named = (value: string): FilterToken => ({ type: 'person', value });
  const offered = (tokens: readonly FilterToken[]) => offeredTokens(tokens, ['live-action'], (kind) => kind, true);

  it('is taken away by any of the names, and never added twice', () => {
    expect(toggleValueToken([named('山田華子'), genre], 'person', 'Hanako Yamada')).toEqual([genre]);
    expect(toggleValueToken([{ ...named('山田華子'), negated: true }], 'person', 'Hanako Yamada')).toEqual([
      named('Hanako Yamada'),
    ]);
    // Another kind of thing of that name is something else.
    expect(toggleValueToken([named('Studio One')], 'studio', '片商一')).toEqual([
      named('Studio One'),
      { type: 'studio', value: '片商一' },
    ]);
  });

  it('is one token of a request that has two of the names, under the first', () => {
    expect(offered([named('Hanako Yamada'), genre, named('山田華子')])).toEqual([named('Hanako Yamada'), genre]);
    // Wanted and excluded are two conditions, by whatever name.
    const excluded: FilterToken = { ...named('山田華子'), negated: true };
    expect(offered([named('Hanako Yamada'), excluded])).toEqual([named('Hanako Yamada'), excluded]);
  });

  it('gives a token the same key by either name', () => {
    expect(tokenKey(named('Hanako Yamada'))).toBe(tokenKey(named('山田華子')));
    expect(tokenKey(named('Hanako Yamada'))).not.toBe(tokenKey(named('佐藤')));
    expect(tokenKey({ type: 'keyword', value: 'Hanako Yamada' })).not.toBe(tokenKey(word));
    expect([genre, person, word, released].map(isNameToken)).toEqual([true, true, false, false]);
  });

  it('has every name known for it, and what a title is to be similar to too', () => {
    const similar: FilterToken = { type: 'similarTo', value: '夜话系列' };
    const request = [named('Hanako Yamada'), similar, word, released];
    expect(namesIn(request)).toEqual([expect.arrayContaining(['Hanako Yamada', '山田華子'])]);
    setNames([
      { kind: 'person', names: ['山田華子', 'Hanako Yamada', '山田はな'] },
      { kind: 'series', names: ['夜话系列', 'Night Talk'] },
    ]);
    expect(namesIn(request)).toEqual([
      ['山田華子', 'Hanako Yamada', '山田はな'],
      ['夜话系列', 'Night Talk'],
    ]);
  });

  it('is written in an edited request as the language has them, and read back as the same', async () => {
    setNames([
      { kind: 'person', names: ['演员甲', 'Hanako Yamada'] },
      { kind: 'series', names: ['夜话系列', 'Night Talk'] },
      { kind: 'studio', names: ['片商一', 'Studio One'] },
    ]);
    const api = new MockApi({ kinds: ['live-action'] });
    const tokens: FilterToken[] = [
      person,
      { type: 'studio', value: '片商一', negated: true },
      genre,
      { type: 'similarTo', value: '夜话系列' },
    ];
    for (const [locale, text] of [
      ['zh-CN', '演员甲、不要片商一、剧情、和夜话系列类似'],
      ['en', 'Hanako Yamada, not Studio One, Drama, similar to Night Talk'],
      ['es', 'Hanako Yamada, no Studio One, Drama, similar a Night Talk'],
    ] as const) {
      setLocale(locale);
      expect(phraseFor(tokens)).toBe(text);
      expect((await api.interpretRequest(text)).tokens).toEqual(tokens);
    }
    expect(phraseOf({ type: 'genre', value: '老师' })).toBe('Docente');
    expect(phraseOf({ type: 'genre', value: '女教师' })).toBe('Profesora');
  });

  it('is shown in an example as everywhere, and asked for by a name the sources have', () => {
    const example = exampleSources([{ kind: 'person', name: 'Hanako Yamada' }], false)[2]!;
    expect(exampleText(example, 'live-action', followLabel)).toBe('山田华子、最新的');
    expect(exampleText(example, 'live-action', nameOf)).toBe('山田華子、最新的');
    setLocale('en');
    expect(exampleText(example, 'live-action', followLabel)).toBe('Hanako Yamada, newest');
  });
});
