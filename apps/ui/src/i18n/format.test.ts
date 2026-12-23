import { afterEach, describe, expect, it } from 'vitest';
import { setNames } from '../data/names';
import { en } from './en';
import { interpolate, setLocale, t, tKind } from './index';
import { zhCN } from './zh-CN';
import {
  countText,
  describeReason,
  describeToken,
  describeVariant,
  followText,
  formatAgo,
  formatBytes,
  formatClock,
  formatCount,
  formatDate,
  formatEpisode,
  formatList,
  formatMoment,
  formatMonthDay,
  formatNames,
  formatOffset,
  formatRuntime,
  formatTitleCount,
  formatTitleRef,
  languageName,
  localized,
  spaceBefore,
  titleName,
} from './format';

// The wording checked here is the Chinese one.
setLocale('zh-CN');

describe('t', () => {
  it('returns plain strings and fills placeholders', () => {
    expect(t('nav.home')).toBe('首页');
    expect(t('unit.minutes', { n: 118 })).toBe('118 分钟');
    expect(t('date.monthDay', { m: 11, d: 28 })).toBe('11 月 28 日');
  });

  it('leaves unknown placeholders as written', () => {
    expect(interpolate('{a} and {b}', { a: 1 })).toBe('1 and {b}');
    expect(interpolate('no params')).toBe('no params');
  });
});

describe('numbers, dates and times', () => {
  it('formats runtimes, counts and sizes', () => {
    expect(formatRuntime(131)).toBe('131 分钟');
    expect(formatCount(1024)).toBe('1,024');
    expect(formatBytes(46 * 1024 * 1024)).toBe('46 MB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(900)).toBe('900 B');
  });

  it('words one of something as one', () => {
    try {
      const said = () => [0, 1, 1024].map((n) => countText('find.lines.count', n));
      expect(said()).toEqual(['0 句', '1 句', '1,024 句']);
      setLocale('en');
      expect(said()).toEqual(['0 lines', '1 line', '1,024 lines']);
      expect([1, 2].map(formatTitleCount)).toEqual(['1 title', '2 titles']);
      setLocale('es');
      expect(said()).toEqual(['0 líneas', '1 línea', '1,024 líneas']);
    } finally {
      setLocale('zh-CN');
    }
  });

  it('formats clock readings with hours', () => {
    expect(formatClock(2_568_400)).toBe('00:42:48');
    expect(formatClock(7_080_000)).toBe('01:58:00');
  });

  it('formats dates the Chinese way, with spaces around digits', () => {
    expect(formatMonthDay('2025-11-28')).toBe('11 月 28 日');
    expect(formatMonthDay('2025-09-05')).toBe('9 月 5 日');
    expect(formatDate('2025-03-14')).toBe('2025 年 3 月 14 日');
    expect(formatMonthDay('soon')).toBe('soon');
  });

  it('formats moments relative to today', () => {
    const now = new Date(2026, 11, 13, 22, 0).getTime();
    expect(formatMoment(new Date(2026, 11, 13, 21, 40).toISOString(), now)).toBe('今天 21:40');
    expect(formatMoment(new Date(2026, 11, 12, 9, 5).toISOString(), now)).toBe('昨天 09:05');
    expect(formatMoment(new Date(2026, 11, 9, 9, 5).toISOString(), now)).toBe('12 月 9 日');
    expect(formatMoment('nonsense', now)).toBe('nonsense');
  });

  it('formats subtitle offsets with a sign', () => {
    expect(formatOffset(2400)).toBe('+2.4 秒');
    expect(formatOffset(-500)).toBe('−0.5 秒');
    expect(formatOffset(0)).toBe('0 秒');
    expect(formatOffset(20)).toBe('0 秒');
  });
});

describe('names and lists', () => {
  it('joins lists with the enumeration comma', () => {
    expect(formatList(['演员甲', '演员丙'])).toBe('演员甲、演员丙');
    expect(formatList(['演员甲'])).toBe('演员甲');
  });

  it('names languages', () => {
    expect(languageName('zh')).toBe('中文');
    expect(languageName('ja')).toBe('日本語');
    expect(languageName('en')).toBe('English');
    expect(languageName('es')).toBe('Español');
    expect(languageName('ko')).toBe('한국어');
    expect(languageName('fr')).toBe('fr');
  });

  it('picks a title name strictly for the preferred language, falling back to Japanese then code', () => {
    expect(titleName({ name: { zh: '雨夜的访客', ja: '雨の夜の訪問者' }, code: 'JFX-204' })).toBe('雨夜的访客');
    expect(titleName({ name: { 'zh-Hant': '制服誘惑女老師', 'zh-Hans': '制服诱惑女老师' }, code: 'JFX-205' })).toBe(
      '制服诱惑女老师',
    );
    expect(titleName({ name: { 'zh-Hant': '制服誘惑女老師' }, code: 'JFX-206' })).toBe('制服诱惑女老师');
    expect(titleName({ name: { 'zh-Hant': 'MFYD-221 奇蹟的美體人妻・相澤麗羅' }, code: 'MFYD-221' })).toBe(
      'MFYD-221 奇迹的美体人妻・相泽丽罗',
    );
    expect(titleName({ name: { 'zh-Hant': 'ドスケベピアノ講師' }, code: 'MIDA-902' })).toBe('ドスケベピアノ講師');
    expect(titleName({ name: { ja: '星屑の列車' }, code: null })).toBe('星屑の列車');
    expect(titleName({ name: {}, code: 'JFX-204' })).toBe('JFX-204');
    expect(titleName({ name: {}, code: null })).toBe('未命名作品');
    expect(localized(null)).toBeNull();

    setLocale('en');
    try {
      expect(titleName({ name: { zh: '中文', en: 'English Title', ja: '日本語' }, code: 'SNOS-1' })).toBe(
        'English Title',
      );
      expect(titleName({ name: { zh: '中文', ja: '日本語タイトル' }, code: 'SNOS-2' })).toBe('日本語タイトル');
      expect(titleName({ name: { zh: '仅中文' }, code: 'SNOS-3' })).toBe('SNOS-3');
      expect(titleName({ name: { 'zh-Hant': 'MFYD-221 奇蹟的美體人妻・相澤麗羅' }, code: 'MFYD-221' })).toBe(
        'MFYD-221',
      );
      expect(titleName({ name: { ja: 'MIDA-903 丈夫直接出租：身高173cm的巨乳人妻NTR' }, code: 'MIDA-903' })).toBe(
        'MIDA-903',
      );
    } finally {
      setLocale('zh-CN');
    }

    setLocale('es');
    try {
      expect(titleName({ name: { zh: '中文', en: 'English', es: 'Título ES', ja: '日本語' }, code: 'SNOS-4' })).toBe(
        'Título ES',
      );
      expect(titleName({ name: { zh: '中文', en: 'English', ja: '日本語タイトル' }, code: 'SNOS-5' })).toBe(
        '日本語タイトル',
      );
      expect(titleName({ name: { zh: '仅中文' }, code: 'SNOS-6' })).toBe('SNOS-6');
      expect(titleName({ name: { 'zh-Hant': 'MFYD-221 奇蹟的美體人妻・相澤麗羅' }, code: 'MFYD-221' })).toBe(
        'MFYD-221',
      );
    } finally {
      setLocale('zh-CN');
    }
  });
});

describe('describeReason', () => {
  const code = (id: string) => ({ id, code: id, name: { zh: '有番号的作品' } });
  const named = { id: 'ani-yoru-no-eki', code: null, name: { zh: '夜之车站', ja: '夜の駅' } };

  it('phrases every recommendation reason', () => {
    expect(describeReason({ kind: 'sameSeriesAsFavourite', ref: code('JFX-188'), series: '夜话系列' })).toBe(
      '和你收藏的 JFX-188 同属夜话系列',
    );
    expect(describeReason({ kind: 'followedPerson', name: '演员甲' })).toBe('你关注了演员甲');
    expect(describeReason({ kind: 'followedSeries', name: '夜话系列' })).toBe('你关注了夜话系列');
    expect(describeReason({ kind: 'followedGenre', name: '剧情' })).toBe('你关注了剧情');
    expect(describeReason({ kind: 'sameSeriesAndDirectorAsWatched', ref: code('JFX-117') })).toBe(
      '和你看完的 JFX-117 同系列、同导演',
    );
    expect(describeReason({ kind: 'sharedGenres', ref: code('JFX-204'), genres: ['夜晚', '都市'] })).toBe(
      '和 JFX-204 同样是夜晚、都市题材',
    );
    expect(describeReason({ kind: 'sameSeries', series: '夜话系列' })).toBe('同属夜话系列');
    expect(describeReason({ kind: 'sameCast', name: '演员甲' })).toBe('同样有演员甲');
    expect(describeReason({ kind: 'sameDirector', name: '导演乙' })).toBe('同样是导演乙的作品');
    expect(describeReason({ kind: 'sameStudio', name: '制作社一' })).toBe('同样出自制作社一');
    expect(describeReason({ kind: 'sameGenres', genres: ['夜晚', '都市'] })).toBe('同样是夜晚、都市题材');
    expect(describeReason({ kind: 'popular', rank: 2 })).toBe('本周热门第 2 名');
    expect(describeReason({ kind: 'related' })).toBe('相关推荐');
  });

  it('names the viewer’s own title a reason rests on, and how they know it', () => {
    const finished = { ref: code('JFX-117'), signal: 'finished' } as const;
    const saved = { ref: named, signal: 'favourite' } as const;
    expect(describeReason({ kind: 'sameStudio', name: '片商二', source: finished })).toBe(
      '和你看完的 JFX-117 同样出自片商二',
    );
    expect(describeReason({ kind: 'sameCast', name: '声优乙', source: saved })).toBe(
      '和你收藏的《夜之车站》同样有声优乙',
    );
    expect(describeReason({ kind: 'sameDirector', name: '导演丙', source: finished })).toBe(
      '和你看完的 JFX-117 同样是导演丙的作品',
    );
    expect(describeReason({ kind: 'sameSeries', series: '职场系列', source: finished })).toBe(
      '和你看完的 JFX-117 同属职场系列',
    );
    expect(describeReason({ kind: 'sameSeries', series: '四季系列', source: saved })).toBe(
      '和你收藏的《夜之车站》同属四季系列',
    );
  });

  it('names a title without a code by its name, in title marks and without stray spaces', () => {
    expect(formatTitleRef(code('JFX-188'))).toBe(' JFX-188 ');
    expect(formatTitleRef(named)).toBe('《夜之车站》');
    expect(formatTitleRef({ id: 'x', code: null, name: {} })).toBe('《未命名作品》');
    expect(describeReason({ kind: 'sameSeriesAsFavourite', ref: named, series: '四季系列' })).toBe(
      '和你收藏的《夜之车站》同属四季系列',
    );
    expect(describeReason({ kind: 'sharedGenres', ref: named, genres: ['夜晚'] })).toBe('和《夜之车站》同样是夜晚题材');
    expect(describeReason({ kind: 'sameSeriesAndDirectorAsWatched', ref: named })).toBe(
      '和你看完的《夜之车站》同系列、同导演',
    );
  });
});

describe('a name in a sentence', () => {
  afterEach(() => {
    setNames([]);
    setLocale('zh-CN');
  });
  const known = () =>
    setNames([
      { kind: 'person', names: ['山田花子', 'Hanako Yamada', '山田はな'] },
      { kind: 'director', names: ['导演甲', 'Director A'] },
      { kind: 'studio', names: ['片商一', 'Studio One'] },
      { kind: 'series', names: ['系列一', 'Series One'] },
    ]);
  const ref = { id: 'jfx-204', code: 'JFX-204', name: {} };

  it('is the one in the language of the interface, whichever a reason came with', () => {
    known();
    expect(describeReason({ kind: 'followedPerson', name: 'Hanako Yamada' })).toBe('你关注了山田花子');
    expect(describeReason({ kind: 'followedSeries', name: 'Series One' })).toBe('你关注了系列一');
    expect(describeReason({ kind: 'followedStudio', name: 'Studio One' })).toBe('你关注了片商一');
    expect(describeReason({ kind: 'followedDirector', name: 'Director A' })).toBe('你关注了导演甲');
    expect(describeReason({ kind: 'followedGenre', name: 'uniform' })).toBe('你关注了制服诱惑');
    expect(describeReason({ kind: 'sameCast', name: '山田はな' })).toBe('同样有山田花子');
    expect(describeReason({ kind: 'sameDirector', name: 'Director A' })).toBe('同样是导演甲的作品');
    expect(describeReason({ kind: 'sameStudio', name: 'Studio One' })).toBe('同样出自片商一');
    expect(describeReason({ kind: 'sameSeries', series: 'Series One' })).toBe('同属系列一');
    expect(describeReason({ kind: 'sameSeriesAsFavourite', ref, series: 'Series One' })).toBe(
      '和你收藏的 JFX-204 同属系列一',
    );
    setLocale('en');
    expect(describeReason({ kind: 'followedPerson', name: '山田花子' })).toBe('You follow Hanako Yamada');
  });

  it('is there once, whatever the source calls it', () => {
    known();
    expect(formatNames('person', ['山田花子', '佐藤', 'Hanako Yamada'])).toBe('山田花子、佐藤');
    expect(describeReason({ kind: 'sameGenres', genres: ['制服誘惑', 'Uniform', '都市'] })).toBe(
      '同样是制服诱惑、都市题材',
    );
    expect(describeReason({ kind: 'sharedGenres', ref, genres: ['uniform', '制服诱惑'] })).toBe(
      '和 JFX-204 同样是制服诱惑题材',
    );
  });

  it('stands apart from Chinese characters where it has Latin letters or digits', () => {
    expect(describeReason({ kind: 'followedPerson', name: 'Hanako Yamada' })).toBe('你关注了 Hanako Yamada');
    expect(describeReason({ kind: 'sameDirector', name: 'Director A' })).toBe('同样是 Director A 的作品');
    expect(describeReason({ kind: 'sameDirector', name: '导演 A' })).toBe('同样是导演 A 的作品');
    expect(describeReason({ kind: 'sameGenres', genres: ['Test Genre', '都市'] })).toBe('同样是 Test Genre、都市题材');
    expect(describeReason({ kind: 'sameStudio', name: 'Studio One', source: { ref, signal: 'favourite' } })).toBe(
      '和你收藏的 JFX-204 同样出自 Studio One',
    );
    expect(followText('title.followed', { kind: 'person', name: 'Hanako Yamada' })).toBe('已关注 Hanako Yamada');
    expect(followText('title.followed', { kind: 'person', name: '山田花子' })).toBe('已关注山田花子');
    setLocale('en');
    expect(followText('title.followed', { kind: 'person', name: 'Hanako Yamada' })).toBe('Followed Hanako Yamada');
  });

  it('has an “a” before it in Spanish when it is somebody, and none when it is something', () => {
    setLocale('es');
    for (const kind of ['person', 'director'] as const) {
      expect(followText('title.follow', { kind, name: 'Hanako Yamada' })).toBe('Seguir a Hanako Yamada');
      expect(followText('library.unfollow', { kind, name: 'Hanako Yamada' })).toBe('Dejar de seguir a Hanako Yamada');
    }
    for (const kind of ['series', 'studio', 'genre'] as const) {
      expect(followText('title.follow', { kind, name: 'Test One' })).toBe('Seguir Test One');
      expect(followText('library.unfollow', { kind, name: 'Test One' })).toBe('Dejar de seguir Test One');
      expect(followText('find.following', { kind, name: 'Test One' })).toBe('Siguiendo Test One');
    }
    expect(describeReason({ kind: 'followedDirector', name: 'Director A' })).toBe('Sigues a Director A');
    for (const kind of ['followedSeries', 'followedStudio', 'followedGenre'] as const) {
      expect(describeReason({ kind, name: 'Test One' })).toBe('Sigues Test One');
    }
  });

  it('labels a filter the same way', () => {
    known();
    expect(describeToken({ type: 'person', value: 'Hanako Yamada' })).toBe('演员：山田花子');
    expect(describeToken({ type: 'director', value: 'Director A', negated: true })).toBe('导演：不要导演甲');
    expect(describeToken({ type: 'studio', value: 'Studio One' })).toBe('片商：片商一');
    expect(describeToken({ type: 'series', value: 'Series One' })).toBe('系列：系列一');
    expect(describeToken({ type: 'similarTo', value: 'Series One' })).toBe('相似于：系列一');
    expect(describeToken({ type: 'similarTo', value: 'Hanako Yamada' })).toBe('相似于：山田花子');
    // What somebody typed stays as typed.
    expect(describeToken({ type: 'keyword', value: 'Hanako Yamada' })).toBe('关键词：Hanako Yamada');
    setLocale('en');
    expect(describeToken({ type: 'person', value: '山田はな' })).toBe('Cast: Hanako Yamada');
  });
});

describe('episodes', () => {
  it('labels numbered episodes, seasons and specials', () => {
    expect(formatEpisode({ season: null, number: 3, label: null })).toBe('第 3 集');
    expect(formatEpisode({ season: 2, number: 3, label: null })).toBe('第 2 季第 3 集');
    expect(formatEpisode({ season: null, number: null, label: 'OVA 1' })).toBe('OVA 1');
    expect(formatEpisode({ season: 2, number: 12, label: '12.5' })).toBe('12.5');
    expect(formatEpisode({ season: null, number: null, label: null })).toBe('特别篇');
  });
});

describe('wording per content kind', () => {
  it('reads the string for the kind in effect', () => {
    expect(tKind('search.placeholder', 'live-action')).toBe('搜索片名、番号，或直接描述想看的');
    expect(tKind('search.placeholder', 'animation')).toBe('搜索片名，或直接描述想看的');
    expect(tKind('meta.cast', 'live-action')).toBe('演员');
    expect(tKind('meta.cast', 'animation')).toBe('声优');
    expect(tKind('home.fromFollows', 'live-action')).toBe('关注的人有新片');
    expect(tKind('home.fromFollows', 'animation')).toBe('关注的有更新');
    expect(tKind('kind', 'animation')).toBe('动漫');
    expect(tKind('token.person', 'animation', { value: '声优甲' })).toBe('声优：声优甲');
  });
});

describe('a second language', () => {
  it('switches the catalogue and falls back to zh-CN for what is not translated', () => {
    setLocale('en');
    try {
      expect(t('nav.home')).toBe('Home');
      expect(t('unit.minutes', { n: 118 })).toBe('118 min');
      expect(tKind('meta.cast', 'animation')).toBe('Voice cast');
      expect(formatEpisode({ season: 2, number: 3, label: null })).toBe('S2 E3');
      expect(formatMonthDay('2025-11-28')).toBe('Nov 28');
      expect(formatDate('2025-11-28')).toBe('Nov 28, 2025');
      expect(languageName('zh')).toBe('Chinese');
      // Whatever is not translated (yet) falls back to zh-CN instead of showing its key.
      const untranslated = Object.keys(zhCN).find((key) => !(key in en));
      if (untranslated) {
        expect((t as (key: string) => string)(untranslated)).toBe((zhCN as Record<string, string>)[untranslated]);
      }
      expect(
        describeReason({ kind: 'sharedGenres', ref: { id: 'a', code: 'JFX-204', name: {} }, genres: ['夜晚', '都市'] }),
      ).toBe('Like JFX-204: 夜晚, 都市');
      expect(
        describeReason({
          kind: 'sharedGenres',
          ref: { id: 'a', code: 'JFX-204', name: {} },
          genres: ['制服誘惑', '絲襪美腿'],
        }),
      ).toBe('Like JFX-204: Uniform, Stockings & Legs');
      expect(describeToken({ type: 'genre', value: '制服誘惑' })).toBe('Genre: Uniform');
    } finally {
      setLocale('zh-CN');
    }
    setLocale('es');
    try {
      expect(describeToken({ type: 'genre', value: '制服誘惑' })).toBe('Género: Uniforme');
      expect(formatDate('2025-11-28')).toBe('28 nov 2025');
    } finally {
      setLocale('zh-CN');
    }
    expect(describeToken({ type: 'genre', value: '絲襪美腿' })).toBe('题材：丝袜美腿');
    expect(t('nav.home')).toBe('首页');
  });
});

describe('describeToken', () => {
  it('labels every filter token', () => {
    expect(describeToken({ type: 'releasedFrom', year: 2024 })).toBe('发行：2024 年以后');
    expect(describeToken({ type: 'releasedUntil', year: 2023 })).toBe('发行：2023 年以前');
    expect(describeToken({ type: 'genre', value: '剧情' })).toBe('题材：剧情');
    expect(describeToken({ type: 'subtitleLanguage', value: 'zh' })).toBe('字幕：中文');
    expect(describeToken({ type: 'hasSubtitles' })).toBe('字幕：有');
    expect(describeToken({ type: 'dialogue', level: 'high' })).toBe('对白占比：较高');
    expect(describeToken({ type: 'dialogue', level: 'low' })).toBe('对白占比：较低');
    expect(describeToken({ type: 'maxRuntime', minutes: 120 })).toBe('时长：120 分钟以内');
    expect(describeToken({ type: 'minRuntime', minutes: 90 })).toBe('时长：90 分钟以上');
    expect(describeToken({ type: 'similarTo', value: '夜话系列' })).toBe('相似于：夜话系列');
    expect(describeToken({ type: 'person', value: '演员甲' })).toBe('演员：演员甲');
    expect(describeToken({ type: 'series', value: '夜话系列' })).toBe('系列：夜话系列');
    expect(describeToken({ type: 'director', value: '导演乙' })).toBe('导演：导演乙');
    expect(describeToken({ type: 'studio', value: '片商一' })).toBe('片商：片商一');
    expect(describeToken({ type: 'code', value: 'JFX-204' })).toBe('番号：JFX-204');
    expect(describeToken({ type: 'keyword', value: '雨' })).toBe('关键词：雨');
    expect(describeToken({ type: 'kind', value: 'animation' })).toBe('内容：动漫');
  });

  it('says what a token excludes, and a code’s variant beside it', () => {
    expect(describeToken({ type: 'person', value: '演员甲', negated: true })).toBe('演员：不要演员甲');
    expect(describeToken({ type: 'subtitleLanguage', value: 'en', negated: true })).toBe('字幕：不要 English');
    expect(describeToken({ type: 'hasSubtitles', negated: true })).toBe('字幕：无');
    expect(describeToken({ type: 'dialogue', level: 'high', negated: true })).toBe('对白占比：不要较高');
    // An excluded open range is said as the range that is left.
    expect(describeToken({ type: 'releasedFrom', year: 2020, negated: true })).toBe('发行：2019 年以前');
    expect(describeToken({ type: 'maxRuntime', minutes: 120, negated: true })).toBe('时长：121 分钟以上');
    expect(describeToken({ type: 'code', value: 'JFX-204', variant: 'sub' })).toBe('番号：JFX-204（中字版）');
    expect(describeToken({ type: 'code', value: 'JFX-204', variant: 'uncut+sub', negated: true })).toBe(
      '番号：不要 JFX-204（未删减版、中字版）',
    );
  });

  it('words people, directors and studios for the content kind', () => {
    expect(describeToken({ type: 'person', value: '声优甲' }, 'animation')).toBe('声优：声优甲');
    expect(describeToken({ type: 'director', value: '监督甲' }, 'animation')).toBe('监督：监督甲');
    expect(describeToken({ type: 'studio', value: '制作社一' }, 'animation')).toBe('制作：制作社一');
    expect(describeToken({ type: 'series', value: '四季系列' }, 'animation')).toBe('系列：四季系列');
  });
});

describe('describeVariant', () => {
  it('words the variants of the codes library', () => {
    expect(describeVariant('sub')).toBe('中字版');
    expect(describeVariant('uncut+sub')).toBe('未删减版、中字版');
    expect(describeVariant('cd2')).toBe('第 2 部分');
    expect(describeVariant('uhd+vr+re')).toBe('4K、VR、再版');
    // Anything else is another release, said once.
    expect(describeVariant('leaked+mystery')).toBe('其他版本');
  });
});

describe('formatAgo and spaceBefore', () => {
  const now = new Date(2026, 11, 13, 22, 0).getTime();
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  it('says how long ago, then the date', () => {
    expect(formatAgo(ago(0), now)).toBe('刚刚');
    expect(formatAgo(ago(12), now)).toBe('12 分钟前');
    expect(formatAgo(ago(180), now)).toBe('3 小时前');
    expect(formatAgo(ago(60 * 24), now)).toBe('昨天');
    expect(formatAgo(ago(60 * 24 * 4), now)).toBe('4 天前');
    expect(formatAgo(ago(60 * 24 * 9), now)).toBe('12 月 4 日');
  });
  it('spaces a time from the word after it, not a date', () => {
    expect(spaceBefore('今天 21:40')).toBe('今天 21:40 ');
    expect(spaceBefore('12 月 9 日')).toBe('12 月 9 日');
  });
});
