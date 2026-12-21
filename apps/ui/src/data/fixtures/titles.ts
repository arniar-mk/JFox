import type { CoverPalette, LanguageCode } from '../types';

/** Fictional catalogue. Content is fixed; do not edit names, codes or palettes. */
export interface RawTitle {
  readonly id: string;
  readonly zh: string;
  readonly ja: string;
  readonly cast: readonly string[];
  readonly series: string | null;
  readonly studio: string;
  readonly director: string;
  readonly date: string;
  readonly minutes: number;
  readonly subs: readonly LanguageCode[];
  readonly genres: readonly string[];
  /** Relative amount of dialogue; about half of it is the share of the runtime. */
  readonly density: number;
  /** Cover palette: three soft light sources over a base. */
  readonly p: CoverPalette;
}

export const RAW_TITLES: readonly RawTitle[] = [
  {
    id: 'JFX-204',
    zh: '雨夜的访客',
    ja: '雨の夜の訪問者',
    cast: ['演员甲'],
    series: '夜话系列',
    studio: '片商一',
    director: '导演乙',
    date: '2025-03-14',
    minutes: 118,
    subs: ['zh', 'en', 'ja'],
    genres: ['剧情', '访客', '夜晚'],
    density: 0.34,
    p: ['#c9a98f', '#44566e', '#1b2430', '#2b2f38'],
  },
  {
    id: 'JFX-188',
    zh: '夏日终章',
    ja: '夏の終わりに',
    cast: ['演员乙'],
    series: '夜话系列',
    studio: '片商一',
    director: '导演乙',
    date: '2024-08-30',
    minutes: 124,
    subs: ['zh', 'en', 'ja'],
    genres: ['剧情', '夏天'],
    density: 0.48,
    p: ['#e2c7a2', '#9fb8b0', '#b78f6c', '#6d6a5c'],
  },
  {
    id: 'JFX-231',
    zh: '隔壁房间',
    ja: '隣の部屋',
    cast: ['演员甲', '演员丙'],
    series: null,
    studio: '片商二',
    director: '导演甲',
    date: '2025-06-02',
    minutes: 96,
    subs: ['zh', 'ja'],
    genres: ['邻居', '日常'],
    density: 0.3,
    p: ['#d8cbbb', '#a9b3a2', '#8a6f5a', '#5c5750'],
  },
  {
    id: 'JFX-117',
    zh: '午后三点的约定',
    ja: '午後三時の約束',
    cast: ['演员丁'],
    series: '职场系列',
    studio: '片商二',
    director: '导演丙',
    date: '2023-11-17',
    minutes: 142,
    subs: ['zh', 'en', 'ja'],
    genres: ['职场', '剧情'],
    density: 0.52,
    p: ['#b9c1c9', '#d6c3ad', '#5d6670', '#3f454c'],
  },
  {
    id: 'JFX-240',
    zh: '海边旅馆',
    ja: '海辺の旅館',
    cast: ['演员戊'],
    series: '旅情系列',
    studio: '片商一',
    director: '导演乙',
    date: '2025-09-05',
    minutes: 110,
    subs: [],
    genres: ['旅行', '温泉'],
    density: 0.2,
    p: ['#bcd0d6', '#e3d2bb', '#6f8b93', '#49606a'],
  },
  {
    id: 'JFX-162',
    zh: '末班电车',
    ja: '最終電車',
    cast: ['演员丙'],
    series: null,
    studio: '片商二',
    director: '导演甲',
    date: '2024-04-12',
    minutes: 88,
    subs: ['zh', 'ja'],
    genres: ['都市', '夜晚'],
    density: 0.16,
    p: ['#f0c48a', '#3a4658', '#131a26', '#222834'],
  },
  {
    id: 'JFX-209',
    zh: '秘密书房',
    ja: '秘密の書斎',
    cast: ['演员甲'],
    series: '夜话系列',
    studio: '片商一',
    director: '导演乙',
    date: '2025-04-25',
    minutes: 131,
    subs: ['zh', 'en', 'ja'],
    genres: ['剧情', '书房'],
    density: 0.46,
    p: ['#c59a6a', '#7a4f3a', '#2a1f1a', '#3a2c24'],
  },
  {
    id: 'JFX-175',
    zh: '同学会之夜',
    ja: '同窓会の夜',
    cast: ['演员乙', '演员丁'],
    series: null,
    studio: '片商二',
    director: '导演丙',
    date: '2024-06-21',
    minutes: 156,
    subs: ['zh', 'ja'],
    genres: ['重逢', '剧情'],
    density: 0.4,
    p: ['#d9b0a0', '#8c6d7a', '#3c2f3a', '#4a3d44'],
  },
  {
    id: 'JFX-251',
    zh: '雪国旅舍',
    ja: '雪国の宿',
    cast: ['演员戊'],
    series: '旅情系列',
    studio: '片商一',
    director: '导演乙',
    date: '2025-11-28',
    minutes: 102,
    subs: [],
    genres: ['旅行', '冬天'],
    density: 0.22,
    p: ['#e6ebef', '#b9c6d0', '#8695a3', '#6c7884'],
  },
  {
    id: 'JFX-143',
    zh: '周一加班',
    ja: '月曜日の残業',
    cast: ['演员丁'],
    series: '职场系列',
    studio: '片商二',
    director: '导演丙',
    date: '2024-01-19',
    minutes: 115,
    subs: ['zh', 'en', 'ja'],
    genres: ['职场', '办公室'],
    density: 0.34,
    p: ['#9fb0c4', '#e7d7b8', '#2f3945', '#3a424d'],
  },
];

/** Subtitle package revisions; titles not listed are at revision 1. */
export const REVISIONS: Readonly<Record<string, number>> = {
  'JFX-204': 3,
  'JFX-209': 2,
  'JFX-175': 2,
};
