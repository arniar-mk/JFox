import type { Interval, TextRange } from '@jfox/subtitle-core';
import type { Api } from '../../data/api';
import type {
  ContentKind,
  Episode,
  FilterToken,
  LanguageCode,
  SubtitleCoverage,
  SubtitleHit,
  TitleSummary,
} from '../../data/types';
import type { SubtitleMode } from '../../state/userStore';

/*
 * The 台词 tab: lines of dialogue across the subtitle library, gathered by
 * title. `Api.searchSubtitles` takes one phrase and returns a flat list;
 * what the tab needs on top of that is done here:
 *
 *  - several words in one request (each is searched, a line that has any of
 *    them is a hit, its marks are merged);
 *  - the rest of the request as a limit on where to look ("演员甲、好久不见"
 *    searches that person's titles only): the titles are asked for with
 *    `Api.searchTitles` and passed on as `titleIds`;
 *  - grouping by title, and for an episodic title which episodes have a hit.
 */

/** Hits asked for per word. The mock's whole library answers a common word with a few hundred. */
export const LINE_LIMIT = 600;
/** Words searched from one request. */
export const MAX_KEYWORDS = 3;
/** Titles asked for when the request limits where to look. */
const SCOPE_LIMIT = 2000;

export interface LineGroup {
  readonly title: TitleSummary;
  /** In the order of the title: by episode, then by time. */
  readonly hits: readonly SubtitleHit[];
  /** An episodic title: one entry per episode, lit where a line was found. `null` for a film, or when unknown. */
  readonly episodes?: SubtitleCoverage | null;
}

export interface LineResults {
  /** Titles with the most lines first. */
  readonly groups: readonly LineGroup[];
  /** Lines in `groups`. */
  readonly shown: number;
  /** Lines found. The library's own count where it is known, otherwise `shown`. */
  readonly total: number;
  /** The search stopped at the limit: there are lines that are not in `groups`. */
  readonly more: boolean;
}

const hitKey = (hit: SubtitleHit) => `${hit.title.id}\n${hit.episodeId ?? ''}\n${hit.cueIndex}`;

/** Two sets of marks on the same text as one: sorted, with overlaps joined. */
export function mergeRanges(a: readonly TextRange[], b: readonly TextRange[]): TextRange[] {
  const sorted = [...a, ...b].sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const out: Array<[number, number]> = [];
  for (const [start, end] of sorted) {
    const last = out[out.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else out.push([start, end]);
  }
  return out;
}

/** The hits of several searches as one list: a line found by more than one word appears once, with every mark. */
export function mergeHits(lists: ReadonlyArray<readonly SubtitleHit[]>): SubtitleHit[] {
  const byKey = new Map<string, SubtitleHit>();
  for (const list of lists) {
    for (const hit of list) {
      const key = hitKey(hit);
      const known = byKey.get(key);
      if (!known) {
        byKey.set(key, hit);
        continue;
      }
      const ranges: Record<LanguageCode, readonly TextRange[]> = { ...known.ranges };
      for (const [language, marks] of Object.entries(hit.ranges)) {
        ranges[language] = mergeRanges(ranges[language] ?? [], marks);
      }
      byKey.set(key, { ...known, ranges });
    }
  }
  return [...byKey.values()];
}

/**
 * Hits by title. Inside a title they run in viewing order (episodes as they
 * first appear in the answer, then by time); the titles with the most lines
 * come first, ties in the order the library answered.
 */
export function groupHits(hits: readonly SubtitleHit[]): LineGroup[] {
  const groups = new Map<string, { title: TitleSummary; hits: SubtitleHit[]; episodes: Map<string, number> }>();
  for (const hit of hits) {
    let group = groups.get(hit.title.id);
    if (!group) groups.set(hit.title.id, (group = { title: hit.title, hits: [], episodes: new Map() }));
    const episode = hit.episodeId ?? '';
    if (!group.episodes.has(episode)) group.episodes.set(episode, hit.episodeNumber ?? 1000 + group.episodes.size);
    group.hits.push(hit);
  }
  return [...groups.values()]
    .map(({ title, hits: list, episodes }) => ({
      title,
      hits: [...list].sort(
        (a, b) =>
          episodes.get(a.episodeId ?? '')! - episodes.get(b.episodeId ?? '')! ||
          a.startMs - b.startMs ||
          a.cueIndex - b.cueIndex,
      ),
    }))
    .sort((a, b) => b.hits.length - a.hits.length);
}

export interface LineRequest {
  /** The words to look for. Empty: there is nothing to search. */
  readonly keywords: readonly string[];
  /** The rest of the request: only titles matching these are searched. */
  readonly scope: readonly FilterToken[];
  readonly kind: ContentKind;
}

/** Which episodes of a title have a hit, in the title's own order of episodes (specials included). */
export function episodesWithHits(
  episodes: readonly Pick<Episode, 'id'>[],
  hits: readonly Pick<SubtitleHit, 'episodeId'>[],
): SubtitleCoverage | null {
  if (episodes.length === 0) return null;
  const said = new Set(hits.map((hit) => hit.episodeId));
  const available = episodes.map((episode) => said.has(episode.id));
  return { total: available.length, withSubtitles: available.filter(Boolean).length, available };
}

/** The episode map of an episodic group. A title that cannot be read has no map rather than no lines. */
async function withEpisodes(api: Api, group: LineGroup): Promise<LineGroup> {
  if (!group.title.coverage) return group;
  const detail = await api.getTitle(group.title.id).catch(() => null);
  return { ...group, episodes: detail ? episodesWithHits(detail.episodes, group.hits) : null };
}

/** Searches the subtitle library for a request. `null` when the request has no words to look for. */
export async function searchLines(api: Api, request: LineRequest): Promise<LineResults | null> {
  const keywords = request.keywords.slice(0, MAX_KEYWORDS);
  if (keywords.length === 0) return null;

  const scope =
    request.scope.length > 0
      ? await api.searchTitles({ tokens: request.scope, kind: request.kind, limit: SCOPE_LIMIT })
      : null;
  if (scope && scope.titles.length === 0) return { groups: [], shown: 0, total: 0, more: false };
  const titleIds = scope?.titles.map((title) => title.id);

  const answers = await Promise.all(
    keywords.map((text) => api.searchSubtitles({ text, kind: request.kind, titleIds, limit: LINE_LIMIT })),
  );
  const hits = mergeHits(answers.map((answer) => answer.hits));
  const cutOff = answers.some((answer) => answer.total > answer.hits.length);
  // One word: the library's own count. Several: a line with two of them is counted once, so only what was seen.
  const total =
    answers.length === 1
      ? Math.max(answers[0]!.total, hits.length)
      : Math.max(hits.length, ...answers.map((answer) => answer.total));
  const groups = await Promise.all(groupHits(hits).map((group) => withEpisodes(api, group)));
  return {
    groups,
    shown: hits.length,
    total,
    more: cutOff || (scope !== null && scope.total > scope.titles.length),
  };
}

/**
 * Where in a film the lines of a group are said, as a band: drawn with
 * `DialogueBand` against the film's length. An episodic title has no single
 * timeline, so it has no such band (`null`).
 */
export function hitBand(group: LineGroup): { band: Interval[]; durationMs: number } | null {
  const subtitles = group.title.subtitles;
  if (!subtitles || subtitles.durationMs <= 0) return null;
  return { band: group.hits.map((hit) => [hit.startMs, hit.endMs] as const), durationMs: subtitles.durationMs };
}

const FALLBACK_LANGUAGES: readonly LanguageCode[] = ['zh', 'ja'];

/**
 * Which languages of a hit to show, the main line first: the viewer's own
 * subtitle languages, and in front of them the language the match is in when
 * it is in neither (searching "letter" shows the English line).
 */
export function lineLanguages(mode: SubtitleMode, hit: Pick<SubtitleHit, 'text' | 'ranges'>): LanguageCode[] {
  const preferred = [mode.primary, mode.secondary].filter((code): code is LanguageCode => code !== null);
  const wanted = [...new Set(preferred.length > 0 ? preferred : FALLBACK_LANGUAGES)];
  const shown = wanted.filter((language) => hit.text[language]);
  const matched = Object.keys(hit.ranges).filter((language) => hit.text[language]);
  if (matched.length === 0 || shown.some((language) => matched.includes(language))) {
    return shown.length > 0 ? shown : Object.keys(hit.text).slice(0, 2);
  }
  return [matched[0]!, ...shown].slice(0, 2);
}
