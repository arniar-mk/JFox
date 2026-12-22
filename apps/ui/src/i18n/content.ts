import { genreLabel as knownGenre } from '@jfox/names';
import { Converter } from 'opencc-js/t2cn';
import { nameOf } from '../data/names';
import type { FollowKind } from '../data/types';
import { getLocale, type Locale } from './index';

const t2sConverter = Converter({ from: 't', to: 'cn' });

/** Converts Traditional Chinese text to Simplified Chinese offline using OpenCC. */
export function toSimplified(text: string): string {
  return text ? t2sConverter(text) : text;
}

const REAL_KANA_RE = /[\u3041-\u3096\u30a1-\u30fa\uff66-\uff6f\uff71-\uff9d]/;
const TRAIL_ACTRESS_RE = /\s+-\s+[^-\s]{1,24}$/;
const CHINESE_MARKER_RE = /[的了这们吗呢吧啊着著個從為與讓給被這們嗎]/;

/** True when a string contains actual Japanese Hiragana or Katakana letters (excludes middot `・` and `ー`). */
export function hasJapaneseKana(text: string): boolean {
  return REAL_KANA_RE.test(text);
}

/** True when a title string contains real Japanese kana outside a trailing ` - <actress>` suffix. */
export function isJapaneseTitle(text: string): boolean {
  const cleaned = text
    .replace(/^(?:[A-Za-z]{2,10}-\d{2,6}(?:-[a-z-]+)*\s*[—–\-:|]?\s*)+/i, '')
    .replace(/\b(?:AV|OL|NTR|VR|SM|JK|HD|4K|3P|4P|M|S|CD\d+)\b/gi, '')
    .trim();
  const trail = TRAIL_ACTRESS_RE.exec(cleaned);
  const body = trail && trail.index >= 10 ? cleaned.slice(0, trail.index).trim() : cleaned;
  return REAL_KANA_RE.test(body);
}

/** True when a string looks like Chinese prose mislabelled as Japanese. */
export function isLikelyChineseText(text: string): boolean {
  if (isJapaneseTitle(text)) return false;
  if (!/[\u4e00-\u9fff]/.test(text)) return false;
  const hanCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  return CHINESE_MARKER_RE.test(text) || hanCount >= 6;
}

interface LocalizedEntry {
  readonly 'zh-CN': string;
  readonly en: string;
  readonly es: string;
}

const EDITION_LABELS: Readonly<Record<string, LocalizedEntry>> = {
  中字: { 'zh-CN': '中字', en: 'CN Sub', es: 'Sub CN' },
  英字: { 'zh-CN': '英字', en: 'EN Sub', es: 'Sub EN' },
  无码: { 'zh-CN': '无码', en: 'Uncensored', es: 'Sin censura' },
  无码流出: { 'zh-CN': '无码流出', en: 'Uncensored Leak', es: 'Sin censura (filtrado)' },
  原版: { 'zh-CN': '原版', en: 'Original', es: 'Original' },
};

/** Localizes a release edition label (e.g. `中字`, `无码流出`). */
export function editionLabel(edition: string, locale: Locale = getLocale()): string {
  const simplified = toSimplified(edition.trim());
  return EDITION_LABELS[simplified]?.[locale] ?? (locale === 'zh-CN' ? simplified : edition);
}

/** Localizes a stream quality label (e.g. `原画`). */
export function qualityLabel(quality: string, locale: Locale = getLocale()): string {
  if (quality === '原画') {
    if (locale === 'en') return 'Source';
    if (locale === 'es') return 'Original';
    return '原画';
  }
  return quality;
}

const SHELF_TITLES: Readonly<Record<string, LocalizedEntry>> = {
  'feed:new': { 'zh-CN': '最近更新', en: 'Recently updated', es: 'Actualizados' },
  'feed:chinese': { 'zh-CN': '中文字幕', en: 'Chinese subtitles', es: 'Subtítulos chinos' },
  'feed:release': { 'zh-CN': '最新上市', en: 'New releases', es: 'Estrenos' },
  'feed:recommended': { 'zh-CN': '站内推荐', en: 'Recommended', es: 'Recomendados' },
  'feed:uncensored': { 'zh-CN': '无码精选', en: 'Uncensored picks', es: 'Sin censura' },
  'feed:today-hot': { 'zh-CN': '今日热门', en: 'Popular today', es: 'Popular hoy' },
  'feed:hot': { 'zh-CN': '本周热门', en: 'Popular this week', es: 'Popular esta semana' },
};

/** Localizes a Home shelf heading; a category shelf has the name of its genre. */
export function shelfTitle(id: string, fallback: string): string {
  return SHELF_TITLES[id]?.[getLocale()] ?? followLabel('genre', fallback);
}

/** Localizes a genre label by the table of @jfox/names; one it does not know stays as the source wrote it. */
export function genreLabel(raw: string, locale: Locale = getLocale()): string {
  const trimmed = raw.trim();
  if (!trimmed) return raw;
  return knownGenre(trimmed, locale) ?? (locale === 'zh-CN' ? toSimplified(trimmed) : raw);
}

/** Converts Traditional Chinese metadata text to Simplified in `zh-CN` mode without touching Japanese kana. */
export function localizeContentText(text: string, locale: Locale = getLocale()): string {
  if (!text) return text;
  if (locale === 'zh-CN' && !hasJapaneseKana(text)) return toSimplified(text);
  return text;
}

/**
 * The name of a person, series, director, studio or genre as it is shown: the
 * one in the interface's language where the sources have one, in Simplified
 * characters for a reader of Chinese. The one way such a name reaches the
 * screen; what is compared, linked to and followed is in data/names.ts.
 */
export function followLabel(kind: FollowKind, name: string): string {
  const shown = nameOf(kind, name);
  // A translated genre is not looked up again: the word may stand for another one in the table.
  return kind === 'genre' && shown === name ? genreLabel(name) : localizeContentText(shown);
}
