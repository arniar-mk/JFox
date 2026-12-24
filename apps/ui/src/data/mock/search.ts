import { MAX_LINE_HITS, dialogueShare, foldText, searchCues, shareHits } from '@jfox/subtitle-core';
import { getLocale } from '../../i18n';
import type { Api } from '../api';
import { toSummary, type TitleRecord } from '../fixtures/catalog';
import { codeLabels, sameCode } from '../codes';
import { createRequestReader, type RequestReader } from '../interpret';
import { namesVersion } from '../names';
import type { FilterToken, FollowKind, SubtitleHit } from '../types';
import type { MockContext } from './context';
import { hasName, named, namesIn, namesOfAll } from './names';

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
   * The names the sources have, read once for as long as the pool stays as
   * it is (installing the first source or removing the last one changes it;
   * imports change subtitles, never names), and what is known about names
   * and the language they are shown in.
   */
  let reader: { readonly key: string; readonly reader: RequestReader } | null = null;
  const readerOf = (): RequestReader => {
    ctx.shareNames();
    const all = ctx.pool();
    const key = `${all.length}:${namesVersion()}:${getLocale()}`;
    if (reader?.key === key) return reader.reader;
    const written = (kind: FollowKind) =>
      unique([
        ...all.flatMap((record) => namesIn(record, kind)),
        ...ctx.state.names.groups.flatMap((group) => (group.kind === kind ? group.names : [])),
      ]);
    const read = createRequestReader({
      people: written('person'),
      series: written('series'),
      directors: written('director'),
      studios: written('studio'),
      genres: written('genre'),
      codeLabels: codeLabels(all.map((r) => r.code)),
      kinds: ctx.kinds,
    });
    reader = { key, reader: read };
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
      case 'series':
      case 'director':
      case 'studio':
      case 'genre':
        return hasName(ctx, record, token.type, token.value);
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
              r.id === token.value ||
              sameCode(r.code, token.value) ||
              Object.values(r.name).includes(token.value) ||
              (['series', 'person', 'director', 'studio'] as const).some((kind) => hasName(ctx, r, kind, token.value)),
          );
        return anchors.some(
          (a) =>
            (a.series !== null && hasName(ctx, record, 'series', a.series)) ||
            (a.director !== null && hasName(ctx, record, 'director', a.director)),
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
      // What the list shows already stays at its place.
      if (query.shown) {
        const places = new Map(unique(query.shown).map((id, place) => [id, place]));
        const placeOf = ({ id }: TitleRecord) => places.get(id) ?? places.size;
        found = [...found].sort((a, b) => placeOf(a) - placeOf(b));
      }
      const offset = Math.max(0, query.offset ?? 0);
      const limit = query.limit ?? found.length;
      // A source that fails at a further page leaves what was there.
      if (offset + limit > 48 && ctx.pageFails(`find:${limit}`)) {
        found = found.slice(0, 48);
        return ctx.reply({
          titles: found.slice(offset).map(toSummary),
          total: found.length,
          hasMore: true,
          unanswered: true,
        });
      }
      // Nothing yet, and the sources have more to look through.
      const goesOn = found.length === 0 && ctx.pageFails(`find:${JSON.stringify(query.tokens)}`);
      return ctx.reply({
        titles: found.slice(offset, offset + limit).map(toSummary),
        total: found.length,
        ...(goesOn ? { hasMore: true } : {}),
      });
    },

    searchSubtitles(query) {
      const limit = query.limit ?? 50;
      if (limit < 1 || limit > MAX_LINE_HITS) return ctx.fail('invalid');
      const films: SubtitleHit[][] = [];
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
          const matches = searchCues(pack.cues, query.text, { languages: query.languages });
          total += matches.length;
          films.push(
            matches.slice(0, limit).map((match) => ({
              title,
              episodeId,
              episodeNumber: pack.unit.episodeNumber ?? null,
              cueIndex: match.index,
              startMs: match.cue.start,
              endMs: match.cue.end,
              text: match.cue.text,
              ranges: match.ranges,
            })),
          );
        }
      }
      return ctx.reply({ hits: shareHits(films, limit), total });
    },

    getSearchFacets(kind) {
      const pool = ctx.pool(kind);
      const listed = (of: FollowKind) => namesOfAll(ctx, pool, of).map(({ name }) => name).sort();
      const years = unique(
        pool
          .map((record) => record.releaseDate)
          .filter((date): date is string => typeof date === 'string' && /^\d{4}/.test(date))
          .map((date) => Number(date.slice(0, 4))),
      ).sort((a, b) => b - a);
      return ctx.reply({
        categories: listed('genre').map((label) => ({ label })),
        studios: listed('studio'),
        people: listed('person'),
        years,
      });
    },

    searchFacetValues(kind, facet, query) {
      if (!query.trim()) return ctx.reply([]);
      const values = namesOfAll(ctx, ctx.pool(kind), facet).map(({ name }) => name);
      return ctx.reply(values.filter(named(ctx, facet, query)).sort().slice(0, 60));
    },

    listActresses(request = {}) {
      if (request.cursor && ctx.pageFails(`actresses:${request.cursor}`)) return ctx.fail('unavailable');
      if (ctx.state.challenge && ctx.state.sources.some((source) => source.enabled && source.role === 'video')) {
        return ctx.fail('needs-verification');
      }
      const q = (request.q ?? '').trim();
      const sort = request.sort === 'count' ? 'count' : 'popular';
      const limit = Math.max(1, Math.min(request.limit ?? 24, 60));
      const offset = request.cursor && /^\d+$/.test(request.cursor) ? Number(request.cursor) : 0;
      const wanted = named(ctx, 'person', q);
      const list = namesOfAll(ctx, ctx.pool('live-action'), 'person')
        .filter(({ name }) => !q || wanted(name))
        .sort((a, b) => (sort === 'count' ? b.titles - a.titles : 0) || a.name.localeCompare(b.name));
      const slice = list.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const hasMore = nextOffset < list.length;
      return ctx.reply({
        items: slice.map(({ name, titles }) => ({ name, avatarUrl: null, workCount: titles })),
        ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
        hasMore,
      });
    },
  };
}
