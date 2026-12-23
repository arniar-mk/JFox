import type { Episode, LanguageCode, SubtitleUpdate, TitleSummary } from '../../data/types';
import { getLocale, t } from '../../i18n';
import { formatEpisode, formatList, languageName } from '../../i18n/format';

/* How the screen words what it lists. Pure. */

/*
 * Chinese typography for a name set into a sentence: a space where Chinese
 * meets Latin letters or digits. `inSentence('English')` is ` English `, so
 * `新增{language}字幕` reads `新增 English 字幕`; `inSentence('日本語')` is unchanged.
 * Trim the finished sentence: a name at its edge leaves a space there.
 */
const LATIN_EDGE = /[A-Za-z0-9]/;

export function inSentence(name: string): string {
  if (name === '' || getLocale() !== 'zh-CN') return name;
  const before = LATIN_EDGE.test(name[0]!) ? ' ' : '';
  const after = LATIN_EDGE.test(name[name.length - 1]!) ? ' ' : '';
  return `${before}${name}${after}`;
}

/** What an update did, as a phrase: `新增 English 字幕`. */
export function describeChange(update: Pick<SubtitleUpdate, 'change' | 'language'>): string {
  const language = inSentence(update.language ? languageName(update.language) : '');
  switch (update.change) {
    case 'added':
      return t('subtitles.change.added');
    case 'languageAdded':
      return t('subtitles.change.languageAdded', { language }).trim();
    case 'retranslated':
      return t('subtitles.change.retranslated', { language }).trim();
    case 'retimed':
      return t('subtitles.change.retimed');
  }
}

/** What was done, or is to be done, to the subtitles in some languages: `已移除中文、English 字幕`. */
export function aboutLanguages(
  key: `subtitles.imported.${'removeOne' | 'removed' | 'replaced'}` | 'subtitles.import.replaces',
  languages: readonly LanguageCode[],
): string {
  return t(key, { language: inSentence(formatList(languages.map(languageName))) }).trim();
}

/**
 * What a row says under its name: the episode, else the code (as `TitleRow`
 * would), and, where the row is folded and has no column for the fact, the
 * fact after it. `undefined` leaves it to `TitleRow`.
 */
export function rowLead(
  title: Pick<TitleSummary, 'code' | 'episodeCount'>,
  episode: Pick<Episode, 'season' | 'number' | 'label'> | null,
  fact: string,
  folded: boolean,
): string | undefined {
  const lead =
    (episode && formatEpisode(episode)) ??
    title.code ??
    (title.episodeCount ? t('unit.episodes', { n: title.episodeCount }) : null);
  if (!folded) return episode ? (lead ?? undefined) : undefined;
  return lead ? t('subtitles.row.lead', { lead, fact }) : fact;
}
