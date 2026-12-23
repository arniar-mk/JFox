import type { AlignmentDecision } from '@jfox/align';
import { formatTimecode } from '@jfox/subtitle-core';
import { namesOf, uniqueNames } from '../data/names';
import type {
  ContentKind,
  Episode,
  FilterToken,
  FollowKind,
  FollowTarget,
  LocalizedText,
  RecommendationReason,
  TitleRef,
  TitleSummary,
} from '../data/types';
import { getLocale, getNameOrder, t, tKind, type MessageKey } from './index';
import { followLabel, isJapaneseTitle, isLikelyChineseText, localizeContentText, toSimplified } from './content';

type AskReason = 'weak-peak' | 'poor-fit' | 'little-speech' | 'one-stretch' | 'many-splits' | 'ambiguous';
type RejectReason = 'no-signal' | 'no-match' | 'contradicted';

/*
 * Formatters that produce interface text. Chinese typography: a thin space
 * between CJK and Latin letters or digits ("118 分钟"), full-width punctuation,
 * and "、" between list items.
 */

/** `118 分钟` */
export function formatRuntime(minutes: number): string {
  return t('unit.minutes', { n: Math.round(minutes) });
}

/** `00:42:48`. Clock readings always show hours so that widths do not jump. */
export function formatClock(ms: number): string {
  return formatTimecode(ms);
}

/** `演员甲、演员丙` */
export function formatList(items: readonly string[]): string {
  return items.join(t('list.separator'));
}

/** The names in a list, everybody (and every genre) once, as they are shown. */
export function formatNames(kind: FollowKind, names: readonly string[]): string {
  return formatList(uniqueNames(kind, names).map((name) => followLabel(kind, name)));
}

function parseIsoDate(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return match ? { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) } : null;
}

/** A month in a date: its number in Chinese (`11 月 28 日`), its short name elsewhere (`Nov 28`, `28 nov`). */
function monthName(m: number): string | number {
  const locale = getLocale();
  if (locale === 'zh-CN') return m;
  return new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2000, m - 1, 1));
}

/** `11 月 28 日`, in local time. */
export function formatDay(day: Date): string {
  return t('date.monthDay', { m: monthName(day.getMonth() + 1), d: day.getDate() });
}

/** `11 月 28 日` from `2025-11-28`. */
export function formatMonthDay(iso: string): string {
  const date = parseIsoDate(iso);
  return date ? t('date.monthDay', { m: monthName(date.m), d: date.d }) : iso;
}

/** `2025 年 11 月 28 日` from `2025-11-28`. */
export function formatDate(iso: string): string {
  const date = parseIsoDate(iso);
  return date ? t('date.full', { ...date, m: monthName(date.m) }) : iso;
}

/** `今天 21:40`, `昨天 09:05`, otherwise `12 月 9 日`. Takes an ISO timestamp. */
export function formatMoment(iso: string, now: number = Date.now()): string {
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return iso;
  const startOfDay = (time: number | Date) => {
    const day = new Date(time);
    day.setHours(0, 0, 0, 0);
    return day.getTime();
  };
  const days = Math.round((startOfDay(now) - startOfDay(then)) / 86_400_000);
  const time = `${String(then.getHours()).padStart(2, '0')}:${String(then.getMinutes()).padStart(2, '0')}`;
  if (days === 0) return t('date.todayAt', { time });
  if (days === 1) return t('date.yesterdayAt', { time });
  return formatDay(then);
}

/**
 * How long ago, inside a line about something that happened recently: `刚刚`,
 * `12 分钟前`, `3 小时前`, `昨天`, `4 天前`; a week or more back, the date
 * (`12 月 9 日`). Takes an ISO timestamp.
 */
export function formatAgo(iso: string, now: number = Date.now()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return iso;
  const minutes = Math.max(0, Math.floor((now - then) / 60_000));
  if (minutes < 1) return t('date.justNow');
  if (minutes < 60) return t('date.minutesAgo', { n: minutes });
  const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((startOfDay(now) - startOfDay(then)) / 86_400_000);
  if (days === 0) return t('date.hoursAgo', { n: Math.floor(minutes / 60) });
  if (days === 1) return t('date.yesterday');
  if (days < 7) return t('date.daysAgo', { n: days });
  return formatDay(new Date(then));
}

/**
 * Text that a Chinese word follows directly: adds the space the house style
 * puts between a Latin letter or digit and a character (`今天 21:40 用过`),
 * and nothing after a character (`12 月 9 日用过`).
 */
export function spaceBefore(text: string): string {
  return /[0-9A-Za-z]$/.test(text) ? `${text} ` : text;
}

/** `1,024` */
export function formatCount(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

/** A message with `{n}` that has another wording for one: `x.one` beside `x`. */
type CountKey = { [K in MessageKey]: `${K}.one` extends MessageKey ? K : never }[MessageKey];

/** So many of something: `1 option`, `1,024 options`. */
export function countText(key: CountKey, n: number): string {
  return n === 1 ? t(`${key}.one`) : t(key, { n: formatCount(n) });
}

/** `3 部`, `1 title`, `1,024 titles` */
export const formatTitleCount = (n: number): string => countText('unit.titles', n);

/** `46 MB` */
export function formatBytes(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  return `${value >= 100 || unit === 0 ? Math.round(value) : Math.round(value * 10) / 10} ${units[unit]}`;
}

/** `+2.4 秒`, `−0.5 秒`, `0 秒`. */
export function formatOffset(ms: number): string {
  const seconds = Math.round(Math.abs(ms) / 100) / 10;
  if (seconds === 0) return t('offset.none');
  return t(ms > 0 ? 'offset.ahead' : 'offset.behind', { n: seconds.toFixed(1) });
}

export function languageName(code: string): string {
  if (code === 'zh') return t('lang.zh');
  if (code === 'ja') return t('lang.ja');
  if (code === 'en') return t('lang.en');
  if (code === 'es') return t('lang.es');
  if (code === 'ko') return t('lang.ko');
  return t('lang.other', { code });
}

function japaneseCandidate(text: LocalizedText): string | null {
  if (text.ja && !isLikelyChineseText(text.ja)) return text.ja;
  for (const key of ['zh-Hant', 'zh', 'zh-Hans'] as const) {
    const value = text[key];
    if (value && isJapaneseTitle(value)) return value;
  }
  return null;
}

function chineseCandidate(text: LocalizedText): string | null {
  for (const key of ['zh-Hans', 'zh', 'zh-Hant'] as const) {
    const value = text[key];
    if (value && !isJapaneseTitle(value)) return toSimplified(value);
  }
  return null;
}

function resolveLocalized(text: LocalizedText | null | undefined): { value: string; lang: string | undefined } | null {
  if (!text) return null;
  const current = getLocale();
  const ja = japaneseCandidate(text);
  const preferred =
    current === 'zh-CN'
      ? (() => {
          const zh = chineseCandidate(text);
          return zh ? { value: zh, lang: undefined } : null;
        })()
      : current === 'en'
        ? text.en
          ? { value: text.en, lang: 'en' }
          : null
        : text.es
          ? { value: text.es, lang: 'es' }
          : null;
  if (getNameOrder() === 'original') {
    if (ja) return { value: ja, lang: 'ja' };
    return preferred;
  }
  if (preferred) return preferred;
  if (ja) return { value: ja, lang: 'ja' };
  return null;
}

/**
 * Picks the text strictly matching the preferred interface language, falling back
 * to Japanese when only Japanese exists (never leaking Chinese into en/es).
 */
export function localized(text: LocalizedText | null | undefined): string | null {
  return resolveLocalized(text)?.value ?? null;
}

/** HTML `lang` attribute for the text `localized(text)` displays (`undefined` for Chinese). */
export function titleDisplayLang(text: LocalizedText | null | undefined): string | undefined {
  return resolveLocalized(text)?.lang;
}

/** A title's display name: preferred language, then Japanese, then code, then first non-empty name. */
export function titleName(title: Pick<TitleSummary, 'name' | 'code'>): string {
  const chosen = localized(title.name);
  if (chosen) return chosen;
  if (title.code) return title.code;
  const fallback = Object.values(title.name).find((value) => Boolean(value));
  return fallback ?? t('name.untitled');
}

/** `第 3 集`, `第 2 季第 3 集`, a special's own label (`OVA 1`), or `特别篇`. */
export function formatEpisode(episode: Pick<Episode, 'season' | 'number' | 'label'>): string {
  if (episode.label) return episode.label;
  if (episode.number === null) return t('unit.special');
  if (episode.season !== null) return t('unit.seasonEpisode', { s: episode.season, n: episode.number });
  return t('unit.episode', { n: episode.number });
}

/** A name inside a Chinese sentence: one in Latin letters is set off by spaces. Trim the sentence, which may end with it. */
const apart = (name: string): string =>
  getLocale() === 'zh-CN' ? spaceBefore(name.replace(/^(?=[0-9A-Za-z])/, ' ')) : name;

/** Somebody or something by the name shown, for a sentence: `已关注山田花子`, `已关注 Hanako Yamada`. Trim it. */
export const nameInText = (kind: FollowKind, name: string): string => apart(followLabel(kind, name));

/** A message about following that may word a series, a studio or a genre differently: `x.thing` beside `x`. */
type FollowTextKey = { [K in MessageKey]: `${K}.thing` extends MessageKey ? K : never }[MessageKey];

/** What is said of following somebody or something: `Siguiendo a Hanako Yamada`, but `Siguiendo Studio One`. */
export function followText(key: FollowTextKey, { kind, name }: Pick<FollowTarget, 'kind' | 'name'>): string {
  const somebody = kind === 'person' || kind === 'director';
  return t(somebody ? key : `${key}.thing`, { name: nameInText(kind, name) }).trim();
}

/**
 * Another title named inside a sentence: its code set off by spaces
 * (` JFX-188 `), or, for a work without a code, its name in title marks
 * (`《夜之车站》`). The surrounding spacing is part of the result.
 */
export function formatTitleRef(ref: TitleRef): string {
  return ref.code ? t('ref.code', { code: ref.code }) : t('ref.name', { name: titleName(ref) });
}

/** What the reasons that name somebody two titles have in common are names of. */
const COMMON: Readonly<Record<'sameCast' | 'sameDirector' | 'sameStudio', FollowKind>> = {
  sameCast: 'person',
  sameDirector: 'director',
  sameStudio: 'studio',
};

/** One line explaining a recommendation. */
export const describeReason = (reason: RecommendationReason): string => reasonText(reason).trim();

function reasonText(reason: RecommendationReason): string {
  switch (reason.kind) {
    case 'followedPerson':
      return t('reason.followedPerson', { name: nameInText('person', reason.name) });
    case 'followedSeries':
      return t('reason.followedSeries', { name: nameInText('series', reason.name) });
    case 'sameSeriesAsFavourite':
      return t('reason.sameSeriesAsFavourite', {
        title: formatTitleRef(reason.ref),
        series: nameInText('series', reason.series),
      });
    case 'sameSeriesAndDirectorAsWatched':
      return t('reason.sameSeriesAndDirectorAsWatched', { title: formatTitleRef(reason.ref) });
    case 'sharedGenres':
      return t('reason.sharedGenres', {
        title: formatTitleRef(reason.ref),
        genres: apart(formatNames('genre', reason.genres)),
      });
    case 'sameSeries': {
      const { source } = reason;
      const series = nameInText('series', reason.series);
      if (!source) return t('reason.sameSeries', { series });
      const title = formatTitleRef(source.ref);
      return source.signal === 'favourite'
        ? t('reason.sameSeriesAsFavourite', { title, series })
        : t('reason.sameSeries.finished', { title, series });
    }
    case 'sameCast':
    case 'sameDirector':
    case 'sameStudio': {
      const { source } = reason;
      const name = nameInText(COMMON[reason.kind], reason.name);
      if (!source) return t(`reason.${reason.kind}`, { name });
      return t(`reason.${reason.kind}.${source.signal}`, { title: formatTitleRef(source.ref), name });
    }
    case 'sameGenres':
      return t('reason.sameGenres', { genres: apart(formatNames('genre', reason.genres)) });
    case 'followedStudio':
      return t('reason.followedStudio', { name: nameInText('studio', reason.name) });
    case 'followedDirector':
      return t('reason.followedDirector', { name: nameInText('director', reason.name) });
    case 'followedGenre':
      return t('reason.followedGenre', { name: nameInText('genre', reason.name) });
    case 'popular':
      return t('reason.popular', { rank: reason.rank });
    case 'related':
      return t('reason.related');
  }
}

/**
 * A code's variant as the codes library names it (`sub`, `uncut+sub`,
 * `cd2`), in words: `中字版`, `未删减版、中字版`, `第 2 部分`.
 */
export function describeVariant(variant: string): string {
  const words = variant
    .split('+')
    .filter((flag) => flag !== '')
    .map((flag) => {
      const part = /^cd(\d+)$/.exec(flag);
      if (part) return t('variant.part', { n: Number(part[1]) });
      switch (flag) {
        case 'sub':
        case 'uncut':
        case 'uhd':
        case 'vr':
        case 're':
          return t(`variant.${flag}`);
        default:
          return t('variant.other');
      }
    });
  return formatList([...new Set(words)]);
}

/** The value of a token, with a 不要 in front when the token excludes it (and the space before a Latin word: 不要 JFX-204). */
const valueOf = (token: FilterToken, value: string) =>
  token.negated ? t('token.not', { value }).replace(/([\u3000-\u9fff])(?=[0-9A-Za-z])/u, '$1 ') : value;

/**
 * What a `similarTo` token has the name of, which it does not say itself:
 * known where that has other names, too, else `undefined` (a title, say).
 */
export const similarKind = (value: string): FollowKind | undefined =>
  (['series', 'person', 'director', 'studio'] as const).find((kind) => namesOf(kind, value).length > 1);

/**
 * The label of a filter token, e.g. `发行：2024 年以后`, `演员：不要演员甲`,
 * `番号：JFX-204（中字版）`. People, directors and studios are worded for the
 * content kind in effect (演员 or 声优).
 */
export function describeToken(token: FilterToken, kind: ContentKind = 'live-action'): string {
  switch (token.type) {
    case 'keyword':
      return t('token.keyword', { value: valueOf(token, token.value) });
    case 'kind':
      return t('token.kind', { value: valueOf(token, tKind('kind', token.value)) });
    case 'code': {
      const value = valueOf(token, token.value);
      return token.variant
        ? t('token.codeVariant', { value, variant: describeVariant(token.variant) })
        : t('token.code', { value });
    }
    case 'person':
      return tKind('token.person', kind, { value: valueOf(token, followLabel('person', token.value)) });
    case 'series':
      return t('token.series', { value: valueOf(token, followLabel('series', token.value)) });
    case 'director':
      return tKind('token.director', kind, { value: valueOf(token, followLabel('director', token.value)) });
    case 'studio':
      return tKind('token.studio', kind, { value: valueOf(token, followLabel('studio', token.value)) });
    case 'genre':
      return t('token.genre', { value: valueOf(token, followLabel('genre', token.value)) });
    case 'releasedFrom':
      return token.negated
        ? t('token.releasedUntil', { year: token.year - 1 })
        : t('token.releasedFrom', { year: token.year });
    case 'releasedUntil':
      return token.negated
        ? t('token.releasedFrom', { year: token.year + 1 })
        : t('token.releasedUntil', { year: token.year });
    case 'maxRuntime':
      return token.negated
        ? t('token.minRuntime', { n: token.minutes + 1 })
        : t('token.maxRuntime', { n: token.minutes });
    case 'minRuntime':
      return token.negated
        ? t('token.maxRuntime', { n: token.minutes - 1 })
        : t('token.minRuntime', { n: token.minutes });
    case 'subtitleLanguage':
      return t('token.subtitleLanguage', { value: valueOf(token, languageName(token.value)) });
    case 'hasSubtitles':
      return t(token.negated ? 'token.noSubtitles' : 'token.hasSubtitles');
    case 'dialogue':
      if (token.negated) return t(token.level === 'high' ? 'token.dialogue.notHigh' : 'token.dialogue.notLow');
      return t(token.level === 'high' ? 'token.dialogue.high' : 'token.dialogue.low');
    case 'similarTo': {
      const named = similarKind(token.value);
      const value = named ? followLabel(named, token.value) : localizeContentText(token.value);
      return t('token.similarTo', { value: valueOf(token, value) });
    }
  }
}

/** What an automatic alignment decided (@jfox/align, `data/alignment.ts`), as a short status. */
export function describeAlignment(decision: AlignmentDecision): string {
  switch (decision.action) {
    case 'apply':
      return t('align.apply');
    case 'ask':
      return t(`align.ask.${decision.reason as AskReason}`);
    case 'reject':
      return t(`align.reject.${decision.reason as RejectReason}`);
  }
}
