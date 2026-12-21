import type { CoverPalette, LanguageCode } from '../types';

/*
 * Phase 2 fixtures: a second content kind. Fictional and safe for work, like
 * everything else. Hidden while the catalogue offers one kind (the default);
 * open index.html?kinds=all to see them.
 *
 * Between them they cover what the interface must take gracefully: a series
 * with subtitles for some episodes, one with all of them and seasons, a film,
 * a pair of specials without numbers, and a title with no code, no metadata,
 * no cover art and no subtitles at all.
 */
export interface RawAnimation {
  readonly id: string;
  readonly zh: string;
  readonly ja: string;
  /** Voice cast. */
  readonly cast: readonly string[];
  readonly series: string | null;
  readonly studio: string | null;
  readonly director: string | null;
  readonly date: string | null;
  readonly genres: readonly string[];
  readonly p: CoverPalette | null;
  /** A film: one playable unit. */
  readonly film?: { readonly minutes: number; readonly subs: readonly LanguageCode[]; readonly density: number };
  /** An episodic work. */
  readonly episodes?: {
    readonly count: number;
    readonly minutes: number;
    readonly season: number | null;
    /** The first `subtitled` episodes have a subtitle package. */
    readonly subtitled: number;
    readonly subs: readonly LanguageCode[];
    /** Unnumbered specials after the numbered episodes, by label. */
    readonly specials?: readonly string[];
    /** Names of the first episodes, [zh, ja]. */
    readonly names?: ReadonlyArray<readonly [zh: string, ja: string]>;
  };
}

export const RAW_ANIMATION: readonly RawAnimation[] = [
  {
    id: 'ani-yoru-no-eki',
    zh: '夜之车站',
    ja: '夜の駅',
    cast: ['声优甲', '声优乙'],
    series: null,
    studio: '制作社一',
    director: '监督甲',
    date: '2025-10-04',
    genres: ['日常', '夜晚'],
    p: ['#8fa3c9', '#e8c79a', '#2a3350', '#1f2638'],
    episodes: {
      count: 12,
      minutes: 24,
      season: null,
      subtitled: 3,
      subs: ['zh', 'ja'],
      names: [
        ['末班车之后', '終電のあと'],
        ['候车室的灯', '待合室の灯り'],
        ['失物招领', '忘れ物'],
        ['雨停之前', '雨がやむ前に'],
      ],
    },
  },
  {
    id: 'ani-natsu-no-oto',
    zh: '夏之音',
    ja: '夏の音',
    cast: ['声优乙', '声优丙'],
    series: '四季系列',
    studio: '制作社二',
    director: '监督乙',
    date: '2025-07-06',
    genres: ['日常', '音乐'],
    p: ['#f2d9a6', '#9fc7c1', '#6b93a8', '#3f5d6e'],
    episodes: { count: 12, minutes: 24, season: 2, subtitled: 12, subs: ['zh', 'en', 'ja'], specials: ['SP'] },
  },
  {
    id: 'ani-kaze-no-machi',
    zh: '风之街',
    ja: '風の街',
    cast: ['声优乙'],
    series: null,
    studio: '制作社二',
    director: '监督乙',
    date: '2024-07-19',
    genres: ['奇幻', '夜晚'],
    p: ['#cfe0d2', '#e9c9a4', '#5f8473', '#34493f'],
    film: { minutes: 96, subs: ['zh', 'en', 'ja'], density: 0.42 },
  },
  {
    id: 'ani-fuyu-no-hikari',
    zh: '冬之光',
    ja: '冬の光',
    cast: ['声优丙'],
    series: '四季系列',
    studio: '制作社二',
    director: '监督乙',
    date: '2025-01-11',
    genres: ['日常', '冬天'],
    p: ['#e4ecf2', '#b7c7da', '#7d8fa8', '#55637a'],
    episodes: { count: 12, minutes: 24, season: null, subtitled: 5, subs: ['zh', 'ja'] },
  },
  {
    id: 'ani-machikado',
    zh: '街角咖啡店',
    ja: '街角の喫茶店',
    cast: ['声优甲'],
    series: null,
    studio: '制作社一',
    director: '监督甲',
    date: '2024-11-22',
    genres: ['日常', '都市'],
    p: ['#e0b98c', '#a86f52', '#4a3328', '#33251e'],
    film: { minutes: 88, subs: ['zh', 'ja'], density: 0.5 },
  },
  {
    id: 'ani-tsuki-no-yubin',
    zh: '月面邮局',
    ja: '月面郵便局',
    cast: ['声优甲'],
    series: null,
    studio: '制作社一',
    director: '监督甲',
    date: '2025-12-05',
    genres: ['科幻', '日常'],
    p: ['#d7d3e6', '#8f97c4', '#3c3f63', '#26283d'],
    episodes: { count: 0, minutes: 42, season: null, subtitled: 0, subs: [], specials: ['OVA 1', 'OVA 2'] },
  },
  {
    // The sparse case: no code, no cast, no dates, no cover art, no subtitles.
    id: 'ani-hoshikuzu',
    zh: '星屑列车',
    ja: '星屑の列車',
    cast: [],
    series: null,
    studio: null,
    director: null,
    date: null,
    genres: [],
    p: null,
    episodes: { count: 12, minutes: 24, season: null, subtitled: 0, subs: [] },
  },
];

/** The episode the preview viewer stopped in, and where: inside a line, at 00:09:11 of 00:24:00. */
export const ANIMATION_RESUME = { titleId: 'ani-yoru-no-eki', episodeId: 'ep-03', positionMs: 551_200 } as const;
