import { dialogueShare, foldText, searchCues } from '@jfox/subtitle-core';
import type { Api } from '../api';
import { toSummary, type TitleRecord } from '../fixtures/catalog';
import { codeLabels, sameCode } from '../codes';
import { createRequestReader, type RequestReader } from '../interpret';
import type { FilterToken, SubtitleHit } from '../types';
import type { MockContext } from './context';

/** Tokens whose words the backend searches the sources for (a negated one excludes, it searches nothing). */
const SEARCHED: ReadonlySet<FilterToken['type']> = new Set([
  'code',
  'keyword',
  'person',
  'series',
  'director',
  'studio',
  'genre',
  'similarTo',
]);

const HIGH_DIALOGUE = 0.2;
const LOW_DIALOGUE = 0.15;
const unique = <T>(values: readonly T[]): T[] => [...new Set(values)];
const present = (values: ReadonlyArray<string | null>): string[] => values.filter((v): v is string => v !== null);

/** Share of the runtime with dialogue; -1 when there is no band to measure (no subtitles, or a series). */
function share(record: TitleRecord): number {
  return record.subtitles ? dialogueShare(record.subtitles.band, record.subtitles.durationMs) : -1;
}

/** How strongly a title answers the words of a request: its name and code most, then people and series, then genres. */
function relevance(record: TitleRecord, tokens: readonly FilterToken[]): number {
  let score = record.subtitles !== null || (record.coverage?.withSubtitles ?? 0) > 0 ? 0.5 : 0;
  for (const token of tokens) {
    if (token.type !== 'keyword' || token.negated) continue;
    const needle = foldText(token.value);
    const has = (value: string | null | undefined) => typeof value === 'string' && foldText(value).includes(needle);
    const named = Object.values(record.name);
    if (named.some((name) => typeof name === 'string' && foldText(name) === needle) || record.code === token.value)
      score += 6;
    else if (named.some(has) || has(record.code)) score += 4;
    else if (record.cast.some(has) || has(record.series) || has(record.director) || has(record.studio)) score += 2;
    else if (record.genres.some(has)) score += 1;
  }
  return score;
}

export function createSearchMock(
  ctx: MockContext,
): Pick<Api, 'interpretRequest' | 'searchTitles' | 'searchSubtitles' | 'getSearchFacets' | 'searchFacetValues' | 'listActresses'> {
  /*
   * The names of the titles the sources describe, read once for as long as
   * the pool stays as it is (installing the first source or removing the
   * last one changes it; imports change subtitles, never names).
   */
  let reader: { readonly size: number; readonly reader: RequestReader } | null = null;
  const readerOf = (): RequestReader => {
    const all = ctx.pool();
    if (reader?.size === all.length) return reader.reader;
    const read = createRequestReader({
      people: unique(all.flatMap((r) => r.cast)),
      series: unique(present(all.map((r) => r.series))),
      directors: unique(present(all.map((r) => r.director))),
      studios: unique(present(all.map((r) => r.studio))),
      genres: unique(all.flatMap((r) => r.genres)),
      codeLabels: codeLabels(all.map((r) => r.code)),
      kinds: ctx.kinds,
    });
    reader = { size: all.length, reader: read };
    return read;
  };

  const languagesOf = (record: TitleRecord) =>
    record.subtitles
      ? record.subtitles.languages
      : unique(record.episodes.flatMap((e) => e.subtitles?.languages ?? []));

  /** Whether a title satisfies a token: matches its condition, or does not when the token excludes it. */
  const satisfies = (record: TitleRecord, token: FilterToken): boolean => matches(record, token) !== !!token.negated;

  const matches = (record: TitleRecord, token: FilterToken): boolean => {
    const year = record.releaseDate ? Number(record.releaseDate.slice(0, 4)) : null;
    switch (token.type) {
      case 'keyword': {
        const needle = foldText(token.value);
        const haystack = [
          record.code,
          ...Object.values(record.name),
          ...record.cast,
          record.series,
          record.studio,
          record.director,
          ...record.genres,
        ];
        return haystack.some((value) => typeof value === 'string' && foldText(value).includes(needle));
      }
      case 'kind':
        return record.kind === token.value;
      case 'code':
        // `JFX-00204`, `jfx204` and `JFX-204` are one work; a variant (`JFX-204-C`) is the same title.
        return sameCode(record.code, token.value);
      case 'person':
        return record.cast.includes(token.value);
      case 'series':
        return record.series === token.value;
      case 'director':
        return record.director === token.value;
      case 'studio':
        return record.studio === token.value;
      case 'genre':
        return record.genres.includes(token.value);
      case 'releasedFrom':
        return year !== null && year >= token.year;
      case 'releasedUntil':
        return year !== null && year <= token.year;
      case 'maxRuntime':
        return record.runtimeMinutes !== null && record.runtimeMinutes <= token.minutes;
      case 'minRuntime':
        return record.runtimeMinutes !== null && record.runtimeMinutes >= token.minutes;
      case 'subtitleLanguage':
        return languagesOf(record).includes(token.value);
      case 'hasSubtitles':
        return record.subtitles !== null || (record.coverage?.withSubtitles ?? 0) > 0;
      case 'dialogue': {
        const value = share(record);
        if (value < 0) return false;
        return token.level === 'high' ? value >= HIGH_DIALOGUE : value < LOW_DIALOGUE;
      }
      case 'similarTo': {
        // What the value names: a series, a title (code or name), a person, a director or a studio.
        const anchors = ctx
          .pool()
          .filter(
            (r) =>
              r.series === token.value ||
              r.id === token.value ||
              sameCode(r.code, token.value) ||
              Object.values(r.name).includes(token.value) ||
              r.cast.includes(token.value) ||
              r.director === token.value ||
              r.studio === token.value,
          );
        return anchors.some(
          (a) =>
            (a.series !== null && a.series === record.series) ||
            (a.director !== null && a.director === record.director),
        );
      }
    }
  };

  return {
    interpretRequest: (text) => ctx.reply(readerOf().read(text, new Date(ctx.now()).getFullYear())),

    searchTitles(query) {
      // A kind the user asked for in words wins over the selected kind.
      const asked = query.tokens.some((token) => token.type === 'kind' && !token.negated);
      let found = ctx
        .pool(asked ? undefined : query.kind)
        .filter((record) => query.tokens.every((token) => satisfies(record, token)));
      // While the sites ask for verification, words nothing known matches could not be searched for.
      if (
        ctx.state.challenge &&
        found.length === 0 &&
        query.tokens.some((token) => SEARCHED.has(token.type) && !token.negated) &&
        ctx.state.sources.some((source) => source.enabled && source.problem !== 'unsupported')
      ) {
        return ctx.fail('needs-verification');
      }
      const newest = (a: TitleRecord, b: TitleRecord) => (b.releaseDate ?? '').localeCompare(a.releaseDate ?? '');
      const hasRuntime = (record: TitleRecord) => record.runtimeMinutes !== null && record.runtimeMinutes > 0;
      const runtimeDesc = (a: TitleRecord, b: TitleRecord) =>
        (hasRuntime(b) ? 1 : 0) - (hasRuntime(a) ? 1 : 0) ||
        (b.runtimeMinutes ?? 0) - (a.runtimeMinutes ?? 0) ||
        newest(a, b);
      const runtimeAsc = (a: TitleRecord, b: TitleRecord) =>
        (hasRuntime(b) ? 1 : 0) - (hasRuntime(a) ? 1 : 0) ||
        (a.runtimeMinutes ?? 0) - (b.runtimeMinutes ?? 0) ||
        newest(a, b);
      // The most talkative first; titles without subtitles have no share to rank by, and come newest first.
      if (query.sort === 'dialogue') found = [...found].sort((a, b) => share(b) - share(a) || newest(a, b));
      else if (query.sort === 'longest') found = [...found].sort(runtimeDesc);
      else if (query.sort === 'shortest') found = [...found].sort(runtimeAsc);
      else if (query.sort === 'popular')
        found = [...found].sort(
          (a, b) =>
            (b.subtitles ? 1 : 0) - (a.subtitles ? 1 : 0) ||
            b.cast.length - a.cast.length ||
            newest(a, b),
        );
      else if (query.sort !== 'relevance') found = [...found].sort(newest);
      else {
        // Relevance: how strongly the words of the request name the title, then subtitles, then the newest.
        const score = new Map(found.map((record) => [record.id, relevance(record, query.tokens)]));
        found = [...found].sort((a, b) => score.get(b.id)! - score.get(a.id)! || newest(a, b));
      }
      if ((query.limit ?? 0) > 48 && ctx.pageFails(`find:${query.limit}`)) return ctx.fail('unavailable');
      const offset = Math.max(0, query.offset ?? 0);
      const page = found.slice(offset, offset + (query.limit ?? found.length));
      return ctx.reply({ titles: page.map(toSummary), total: found.length });
    },

    searchSubtitles(query) {
      const limit = query.limit ?? 50;
      const hits: SubtitleHit[] = [];
      let total = 0;
      if (query.text.trim() !== '') {
        for (const pack of ctx.packages.values()) {
          const { titleId, episodeId } = pack.unit;
          if (query.titleId && query.titleId !== titleId) continue;
          if (query.titleIds && !query.titleIds.includes(titleId)) continue;
          if (query.titleId && query.episodeId && query.episodeId !== episodeId) continue;
          const record = ctx.records.get(titleId);
          if (!record || !ctx.kinds.includes(record.kind) || (query.kind && record.kind !== query.kind)) continue;
          const title = toSummary(record);
          for (const match of searchCues(pack.cues, query.text, { languages: query.languages })) {
            total++;
            if (hits.length < limit) {
              hits.push({
                title,
                episodeId,
                episodeNumber: pack.unit.episodeNumber ?? null,
                cueIndex: match.index,
                startMs: match.cue.start,
                endMs: match.cue.end,
                text: match.cue.text,
                ranges: match.ranges,
              });
            }
          }
        }
      }
      return ctx.reply({ hits, total });
    },

    getSearchFacets(kind) {
      const pool = ctx.pool(kind);
      const years = unique(
        pool
          .map((record) => record.releaseDate)
          .filter((date): date is string => typeof date === 'string' && /^\d{4}/.test(date))
          .map((date) => Number(date.slice(0, 4))),
      ).sort((a, b) => b - a);
      return ctx.reply({
        categories: unique(pool.flatMap((record) => record.genres))
          .sort()
          .map((label) => ({ label })),
        studios: unique(present(pool.map((record) => record.studio))).sort(),
        people: unique(pool.flatMap((record) => record.cast)).sort(),
        years,
      });
    },

    searchFacetValues(kind, facet, query) {
      const needle = query.trim().toLowerCase();
      if (!needle) return ctx.reply([]);
      const pool = ctx.pool(kind);
      const values =
        facet === 'studio'
          ? unique(present(pool.map((record) => record.studio)))
          : unique(pool.flatMap((record) => record.cast));
      return ctx.reply(values.filter((value) => value.toLowerCase().includes(needle)).sort().slice(0, 60));
    },

    listActresses(request = {}) {
      if (request.cursor && ctx.pageFails(`actresses:${request.cursor}`)) return ctx.fail('unavailable');
      if (ctx.state.challenge && ctx.state.sources.some((source) => source.enabled && source.role === 'video')) {
        return ctx.fail('needs-verification');
      }
      const q = (request.q ?? '').trim().toLowerCase();
      const sort = request.sort === 'count' ? 'count' : 'popular';
      const limit = Math.max(1, Math.min(request.limit ?? 24, 60));
      const offset = request.cursor && /^\d+$/.test(request.cursor) ? Number(request.cursor) : 0;
      const counts = new Map<string, number>();
      for (const record of ctx.pool('live-action')) {
        for (const name of record.cast) counts.set(name, (counts.get(name) ?? 0) + 1);
      }
      const list = [...counts.entries()]
        .filter(([name]) => !q || name.toLowerCase().includes(q))
        .sort((a, b) => (sort === 'count' ? b[1] - a[1] : 0) || a[0].localeCompare(b[0]));
      const slice = list.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const hasMore = nextOffset < list.length;
      return ctx.reply({
        items: slice.map(([name, workCount]) => ({ name, avatarUrl: null, workCount })),
        ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
        hasMore,
      });
    },
  };
}
