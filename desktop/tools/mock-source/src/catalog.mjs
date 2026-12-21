// The mock's catalogue. Every title, code, name and studio is invented for this
// project; every title plays the same synthetic test clip (colour bars and beeps).
import { origin } from './hosts.mjs';

const STUDIO = 'JFox Mock Pictures';
const row = (n, code, title, titleZh, cast, series, director, releaseDate, genres) => ({
  id: `m${n}`,
  code,
  title,
  titleZh,
  cast,
  series,
  studio: STUDIO,
  director,
  releaseDate,
  durationSeconds: 60,
  genres,
  description: `${title}。JFox のテスト用に作られた架空の作品です。映像はカラーバーとビープ音だけです。`,
});

export const TITLES = Object.freeze([
  row(101, 'MOCK-101', 'カラーバーの午後', '彩条的午后', ['試験 花子', '模擬 太郎'], 'テストパターン・シリーズ', '見本 一郎', '2026-01-10', ['テスト映像', 'カラーバー']),
  row(102, 'MOCK-102', 'ビープ音は十秒ごとに', '每十秒一声提示音', ['試験 花子'], 'テストパターン・シリーズ', '見本 一郎', '2026-01-24', ['テスト映像', 'ビープ音']),
  row(103, 'MOCK-103', 'フレーム番号の旅', '帧号之旅', ['模擬 太郎', '仮名 さくら'], 'テストパターン・シリーズ', '見本 二葉', '2026-02-07', ['テスト映像']),
  row(104, 'MOCK-104', '白い四角が光るとき', '白色方块闪烁时', ['仮名 さくら'], '同期テスト', '見本 二葉', '2026-02-21', ['同期', 'テスト映像']),
  row(105, 'MOCK-105', '六十秒の物語', '六十秒的故事', ['試験 花子', '仮名 さくら'], '同期テスト', '見本 一郎', '2026-03-07', ['同期']),
  row(106, 'MOCK-106', '三六〇と七二〇', '三六〇与七二〇', ['模擬 太郎'], '同期テスト', '見本 三郎', '2026-03-21', ['画質', 'テスト映像']),
  row(107, 'MOCK-107', '暗号化されたセグメント', '加密的分片', ['架空 みどり'], '配信テスト', '見本 三郎', '2026-04-04', ['配信', 'HLS']),
  row(108, 'MOCK-108', '鍵は六十秒で切れる', '密钥六十秒后失效', ['架空 みどり', '模擬 太郎'], '配信テスト', '見本 三郎', '2026-04-18', ['配信', 'HLS']),
  row(109, 'MOCK-109', 'リファラーを忘れずに', '别忘了来源页', ['試験 花子'], '配信テスト', '見本 二葉', '2026-05-02', ['配信']),
  row(110, 'MOCK-110', '五回目のリダイレクト', '第五次重定向', ['仮名 さくら', '架空 みどり'], '配信テスト', '見本 一郎', '2026-05-16', ['配信', 'リダイレクト']),
  row(111, 'TEST-201', '字幕は音に合わせて', '字幕与声音同步', ['試験 花子', '模擬 太郎', '仮名 さくら'], '字幕テスト', '見本 二葉', '2026-06-06', ['字幕', '同期']),
  row(112, 'TEST-202', '二つの言語、一つの時間軸', '两种语言，一条时间轴', ['架空 みどり'], '字幕テスト', '見本 三郎', '2026-06-20', ['字幕']),
]);

export const PAGE_SIZE = 5;
export const STILL_COUNT = 3;

/** The self-made account of the mock sign-in pages. It exists only inside the mock. */
export const TEST_ACCOUNT = Object.freeze({ username: 'mock-tester', password: 'colour-bars-60s', displayName: 'モックテスター' });

export const findTitle = (id) => TITLES.find((title) => title.id === id);
export const coverUrl = (title) => `${origin('img')}/covers/${title.id}.png`;
export const stillUrls = (title) => Array.from({ length: STILL_COUNT }, (_, i) => `${origin('img')}/stills/${title.id}-${i + 1}.png`);
export const pageUrl = (title) => `${origin('site')}/title/${title.id}`;

const normaliseCode = (value) => String(value).toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * Search by keyword (title, cast, series, studio; case-insensitive substring) or by
 * code. A code matches with or without the hyphen and in any letter case, and a code
 * match is exact: "MOCK-10" finds nothing.
 */
export function searchTitles(query) {
  const text = String(query ?? '').trim();
  if (!text) return [];
  const code = normaliseCode(text);
  const byCode = TITLES.filter((title) => normaliseCode(title.code) === code);
  if (byCode.length) return byCode;
  const needle = text.toLowerCase();
  return TITLES.filter((title) =>
    [title.title, title.titleZh, title.series, title.studio, title.director, ...title.cast, ...title.genres].some((field) => field.toLowerCase().includes(needle)),
  );
}

export function paginate(items, page, size = PAGE_SIZE) {
  const totalPages = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(Math.max(1, Number.parseInt(page, 10) || 1), totalPages);
  return {
    items: items.slice((current - 1) * size, current * size),
    page: current,
    totalPages,
    total: items.length,
    hasNext: current < totalPages,
  };
}

/** What the JSON API returns for one title in a list. */
export const summary = (title) => ({
  id: title.id,
  code: title.code,
  title: title.title,
  cover: coverUrl(title),
  cast: title.cast,
  series: title.series,
  releaseDate: title.releaseDate,
  durationSeconds: title.durationSeconds,
  url: pageUrl(title),
});

export const detail = (title) => ({
  ...summary(title),
  titleZh: title.titleZh,
  studio: title.studio,
  director: title.director,
  genres: title.genres,
  description: title.description,
  stills: stillUrls(title),
  related: TITLES.filter((other) => other.series === title.series && other.id !== title.id).map(summary),
});
