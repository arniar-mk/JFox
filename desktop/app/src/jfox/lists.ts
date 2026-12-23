// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The lists a search reads from the sources (spec M8 3.7, 3.9): what one source finds for
// one name or word, a page it keeps of somebody or something, a genre of one of its feeds.
//
// Each is read and remembered by itself: its titles, where it goes on, and whether its
// source failed. So a search goes on where the last one stopped, whichever names it uses
// and whatever has been learnt since, and a source that fails or is slow takes nothing
// away from what the others gave.
//
// This module does not import 'electron'.
import type { InnerCall } from '../shell-hooks.js';
import { listPage, record, type ListPage } from './calls.js';
import { languageIn, pageOf, type EntityKind } from './entities.js';
import type { Outcome } from './errors.js';
import { foldName, type NameKind } from './libs.js';
import type { SourceInfo } from './permissions.js';
import type { Jfox, LiveCategoryTarget } from './service.js';
import type { TitleQuery } from './types.js';
import { UNKNOWN } from './who.js';

/** How long what was read live is not read again (spec M8 3.7). */
export const WORD_TTL_MS = 10 * 60 * 1000;
/** The same when a source gave less than it probably has. */
export const RETRY_MS = 30_000;
/** Titles of one call for a list, at most. It never changes: a cursor goes on with the request it was given for. */
const PAGE_SIZE = 36;
const GENRE_PAGE_SIZE = 48;
/** Calls for one new page, at most: a list that has to begin again comes past what it has given already. */
const REREAD_PAGES = 16;
/** Upstream's codes of a call that was cut off because its source was being set up anew, for another language. */
const CUT_OFF: ReadonlySet<string> = new Set(['CANCELLED', 'CONFIG']);

/** What the live calls of a request have in common. */
export interface Live {
  readonly jfox: Jfox;
  readonly call: InnerCall;
  /** How many calls it may still make. */
  left(): number;
  readonly session?: string;
  /** The language of the interface. Some sources have their titles, names and pages in it. */
  readonly language: string;
}

/** What a list is of, and how its source is asked for it. */
interface Asked {
  readonly source: string;
  /** The source has no videos: its titles come after those of the others. */
  readonly metadata?: true;
  /** What is searched for; undefined for a page the source keeps. */
  readonly word?: string;
  /** What the source calls every title on it: a genre. */
  readonly genre?: string;
  /** '' asks for the first page. */
  page(live: Live, cursor: string): Promise<ListPage>;
  /** Hears that there is no such page. */
  gone?(): void;
}

/** A list, as far as it has been read. */
export interface LiveList extends Asked {
  /** The spellings of a name it was searched for by: while nothing is found, each of them is tried. */
  readonly tried: ReadonlySet<string>;
  /** In the order of the source. */
  readonly titles: Set<string>;
  /** Where it goes on: '' at its beginning, null at its end. */
  next: string | null;
  /** How many of its pages have come. */
  pages: number;
  /** Its next page, while it is on its way. */
  reading?: Promise<void>;
  /** Why the last page asked for did not come; 'full' when upstream had no room for the call, which is nobody's fault. */
  failed?: Outcome | 'full';
  /** JFox asked wrongly. */
  defect?: unknown;
  /** The searches it was read for. */
  readonly searches: Set<string>;
  /** Whether an answer has shown titles of it. */
  shown: boolean;
  /** Until when it is remembered. */
  until: number;
}

/** What the answers to a search have shown. */
interface Order {
  readonly ids: readonly string[];
  readonly until: number;
}

/** Read to its end, and there was nothing. */
export const isEmpty = (list: LiveList): boolean => list.next === null && !list.titles.size;

export class LiveLists {
  private readonly lists = new Map<string, LiveList>();
  private readonly orders = new Map<string, Order>();
  constructor(private readonly now: () => number) {}

  /** What is remembered under an id. */
  known(id: string): LiveList | undefined {
    const list = this.lists.get(id);
    return list && (list.reading || this.now() < list.until) ? list : undefined;
  }

  /** The list with this id. What found nothing is searched for once more when the name is written otherwise. */
  open(id: string, asked: Asked): LiveList {
    const known = this.known(id);
    const { word } = asked;
    if (known && (!isEmpty(known) || word === undefined || known.tried.has(word))) return known;
    const tried = new Set([...(known?.tried ?? []), ...(word === undefined ? [] : [word])]);
    for (const [other, { until, reading }] of this.lists) if (!reading && until <= this.now()) this.lists.delete(other);
    const list: LiveList = { ...asked, tried, titles: new Set(), next: '', pages: 0, searches: new Set(), shown: false, until: this.now() + WORD_TTL_MS };
    this.lists.set(id, list);
    return list;
  }

  /** Remembered for ten minutes from now. A page with nothing on it, of somebody who has films, and what never came are asked for sooner. */
  touch(list: LiveList): void {
    list.until = this.now() + (!list.pages || (list.word === undefined && isEmpty(list)) ? RETRY_MS : WORD_TTL_MS);
  }

  /** The titles the answers to a search have shown in the last ten minutes, in their order. A search may go by several names. */
  orderOf(searches: readonly string[]): readonly string[] {
    return this.shown(searches)?.ids ?? [];
  }

  /** An answer has shown these. */
  show(searches: readonly string[], ids: readonly string[]): void {
    const before = this.shown(searches);
    const all = [...new Set([...(before?.ids ?? []), ...ids])];
    // With nothing new it is not remembered longer, or a search made again and again would stay as it is forever.
    const order = before && all.length === before.ids.length ? before : { ids: all, until: this.now() + WORD_TTL_MS };
    for (const [other, { until }] of this.orders) if (until <= this.now()) this.orders.delete(other);
    for (const search of searches) this.orders.set(search, order);
  }

  private shown(searches: readonly string[]): Order | undefined {
    return searches.map((search) => this.orders.get(search)).find((order) => order && this.now() < order.until);
  }

  /** The source is installed, changed, switched or removed. */
  drop(source: string): void {
    for (const [id, list] of this.lists) if (list.source === source) this.lists.delete(id);
  }

  clear(): void {
    this.lists.clear();
    this.orders.clear();
  }

  get size(): number {
    return this.lists.size;
  }
}

export const sourceSupportsLanguage = (source: SourceInfo): boolean => {
  const settings = Array.isArray(source.manifest.settings) ? source.manifest.settings : [];
  return settings.some((spec) => record(spec).key === 'language');
};

/** The sources a live search asks, per scope (spec M8 3.9 step 2). */
export function searchScopes(jfox: Jfox): { all: SourceInfo[]; metadata: SourceInfo[] } {
  const sources = [...jfox.sources().values()].filter((source) => source.enabled && source.liveAction);
  return {
    all: sources.filter((source) => source.role === 'video' && (jfox.capabilities.browserSources || !source.browserMode) && source.capabilities.has('search')),
    metadata: sources.filter((source) => source.role === 'metadata' && (source.capabilities.has('search') || source.capabilities.has('metadataSearch'))),
  };
}

const SORT_PREFERENCES: Partial<Record<NonNullable<TitleQuery['sort']>, readonly string[]>> = {
  popular: ['video_viewed', 'hot', 'saved', 'most_favourited', 'popular', 'week', 'month'],
  newest: ['released_at', 'release_date', 'post_date', 'recent', 'published_at', 'newest'],
  relevance: ['relevant', 'relevance'],
};

/** Picks the manifest-declared search sort filter value for a JFox sort mode, if supported. */
export function resolveSearchSort(source: SourceInfo, sort: TitleQuery['sort'] | undefined): { filter?: Record<string, string>; nativeSorted: boolean } {
  const prefs = sort ? SORT_PREFERENCES[sort] : undefined;
  if (!prefs) return { nativeSorted: false };
  const rawFilters = Array.isArray(source.manifest.searchFilters) ? source.manifest.searchFilters : [];
  const sortFilter = rawFilters.map((entry) => record(entry)).find((entry) => entry.key === 'sort');
  if (!sortFilter) return { nativeSorted: false };
  const values = Array.isArray(sortFilter.values)
    ? sortFilter.values
        .map((entry) => (typeof entry === 'string' ? entry : typeof record(entry).value === 'string' ? String(record(entry).value) : null))
        .filter((value): value is string => value !== null)
    : [];
  const picked = prefs.find((candidate) => values.includes(candidate));
  if (picked === undefined) return { nativeSorted: false };
  const defaultValue = typeof sortFilter.default === 'string' ? sortFilter.default : undefined;
  if (picked === '' || picked === defaultValue) return { nativeSorted: true };
  return { filter: { sort: picked }, nativeSorted: true };
}

/** What a list is remembered by: the source as it is set up, and what it is asked. */
const idOf = ({ language }: Live, source: SourceInfo, ...what: ReadonlyArray<string | null | undefined>): string =>
  JSON.stringify([source.key, source.version, sourceSupportsLanguage(source) ? language : '', ...what]);

const searchPage =
  (source: SourceInfo, request: Record<string, unknown>): Asked['page'] =>
  async ({ jfox, call, session }, cursor) =>
    listPage(jfox, source, cursor, await call('POST', '/api/v1/search', { ...request, source: source.key, limit: PAGE_SIZE, ...(cursor ? { cursor } : {}) }), session);

/** One of the sources that search, and the order it is asked for. */
interface Searcher {
  readonly source: SourceInfo;
  readonly filters?: Record<string, string>;
}

/** The sources that search; one that can puts its titles in the order of `sort`. */
export function searchers(jfox: Jfox, sort: TitleQuery['sort'] | undefined): Searcher[] {
  const { all, metadata } = searchScopes(jfox);
  return [...all.map((source) => ({ source, filters: resolveSearchSort(source, sort).filter })), ...metadata.map((source) => ({ source }))];
}

const wordId = (live: Live, { source, filters }: Searcher, kind: NameKind | null, word: string) =>
  idOf(live, source, 'search', kind, (kind && foldName(kind, word)) || word, filters?.sort);

/** What these sources find for a word (`kind` null) or for names of one and the same: a list for each source and name. */
export function wordLists(live: Live, kind: NameKind | null, words: readonly string[], among: readonly Searcher[]): LiveList[] {
  const lists = words.flatMap((word) =>
    among.map((searcher) => {
      const { source, filters } = searcher;
      const metadata = source.role === 'metadata';
      const request = { query: word, scope: metadata ? 'metadata' : 'all', ...(filters ? { filters } : {}) };
      return live.jfox.lists.open(wordId(live, searcher, kind, word), { source: source.key, ...(metadata ? { metadata } : {}), word, page: searchPage(source, request) });
    }),
  );
  // Two spellings of one name are one list.
  return [...new Set(lists)];
}

/** Of what these sources found for some names, that which an answer has shown. */
export function shownLists(live: Live, kind: NameKind, names: readonly string[], among: readonly Searcher[]): LiveList[] {
  const lists = names.flatMap((name) => among.flatMap((searcher) => live.jfox.lists.known(wordId(live, searcher, kind, name)) ?? []));
  return [...new Set(lists)].filter(({ shown }) => shown);
}

/** The pages sources keep of somebody or something (/models/..., /cn/actresses/..., etc.). One that is gone is forgotten. */
export function pageLists(live: Live, kind: EntityKind, pages: ReadonlyArray<{ readonly source: SourceInfo; readonly category: string }>, sort?: TitleQuery['sort']): LiveList[] {
  const { entities, lists } = live.jfox;
  return pages.map(({ source, category }) => {
    const order = sort === 'popular' || sort === 'newest' ? resolveSearchSort(source, sort).filter : undefined;
    const page = pageOf(kind, category);
    // A page that has an address in each language is one all the same: the list goes on where it was begun.
    return lists.open(idOf(live, source, 'page', page === UNKNOWN ? category : page, languageIn(category) && live.language, order?.sort), {
      source: source.key,
      page: searchPage(source, { query: '', scope: 'all', filters: { category, ...order } }),
      gone: () => entities.gone(kind, source.key, category),
    });
  });
}

/** The pages of genres in the feeds of the sources. */
export function genreLists(live: Live, pages: readonly LiveCategoryTarget[]): LiveList[] {
  return pages.flatMap(({ source: key, feed, filterKey, value, label }): LiveList | [] => {
    const source = live.jfox.sources().get(key);
    if (!source?.enabled) return [];
    const address = { source: key, feed, filters: JSON.stringify({ [filterKey]: value }), limit: String(GENRE_PAGE_SIZE) };
    return live.jfox.lists.open(idOf(live, source, 'genre', feed, filterKey, value), {
      source: key,
      genre: label,
      page: async ({ jfox, call, session }, cursor) =>
        listPage(jfox, source, cursor, await call('GET', '/api/v1/works?' + new URLSearchParams({ ...address, ...(cursor ? { cursor } : {}) }).toString()), session),
    });
  });
}

/**
 * Reads the next titles of a list. It never fails: what went wrong is noted on the list. Who
 * wants them while they are on their way waits for the same ones.
 */
export function readOn(live: Live, list: LiveList): Promise<void> {
  if (list.reading) return list.reading;
  if (list.next === null || live.left() <= 0) return Promise.resolve();
  const { lists } = live.jfox;
  list.reading = nextTitles(live, list).finally(() => {
    list.reading = undefined;
    lists.touch(list);
  });
  return list.reading;
}

async function nextTitles(live: Live, list: LiveList): Promise<void> {
  const { titles } = live.jfox;
  list.failed = undefined;
  list.defect = undefined;
  let cutOff = false;
  try {
    for (let calls = 0; calls < REREAD_PAGES && live.left() > 0; calls++) {
      const cursor = list.next ?? '';
      const { items, next, failure, lost } = await list.page(live, cursor);
      if (lost) {
        // From the beginning, then, and past what is known.
        list.next = '';
        continue;
      }
      const known = list.titles.size;
      if (items) {
        for (const id of titles.absorb(items, 1)) {
          list.titles.add(id);
          if (list.genre) titles.noteEditions(id, [list.genre]);
        }
        list.pages += 1;
        // Upstream goes through twenty pages for something new. When it comes back with nothing, the source repeats itself.
        list.next = items.length ? next : null;
      }
      if (failure) {
        const { code, outcome } = failure;
        const wasCutOff = CUT_OFF.has(code);
        if (outcome.kind === 'skip' && !wasCutOff) {
          // There is no such page, or the source has no such thing.
          list.next = null;
          if (code === 'NOT_FOUND' && !list.pages && list.gone) {
            list.gone();
            list.pages = 1;
          } else if (!list.pages) list.failed = outcome;
          return;
        }
        // It failed after it had found something: it goes on from the beginning only.
        if (items) list.next = '';
        if (wasCutOff && !cutOff) {
          cutOff = true;
          continue;
        }
        list.failed = outcome;
        return;
      }
      if (list.next === null || list.titles.size > known) return;
    }
  } catch (error) {
    list.failed = 'full';
    if (record(error).code !== 'UNAVAILABLE') list.defect = error;
  }
}

/** How several lists become one: a title of each in turn, or first what most of them have. */
export type Fusion = 'interleave' | 'consensus';

export function fuse(lists: ReadonlyArray<Iterable<string>>, mode: Fusion): string[] {
  const own = lists.map((ids) => [...new Set(ids)]);
  const out = new Set<string>();
  if (mode === 'consensus') {
    const places = new Map<string, number[]>();
    for (const ids of own) ids.forEach((id, place) => places.set(id, [...(places.get(id) ?? []), place]));
    const mean = (at: readonly number[]) => at.reduce((sum, place) => sum + place, 0) / at.length;
    const shared = [...places].filter(([, at]) => at.length >= 2);
    for (const [id] of shared.sort(([, a], [, b]) => b.length - a.length || mean(a) - mean(b))) out.add(id);
  }
  const longest = own.reduce((most, ids) => Math.max(most, ids.length), 0);
  for (let place = 0; place < longest; place++) {
    for (const ids of own) for (const id of ids.slice(place, place + 1)) out.add(id);
  }
  return [...out];
}

/** The titles of some lists: those of one source count as one, and those of the metadata sources come last. */
export function titlesOf(lists: readonly LiveList[], mode: Fusion): string[] {
  const videos = lists.filter(({ metadata }) => !metadata);
  const bySource = [...new Set(videos.map(({ source }) => source))].map((source) => fuse(videos.filter((list) => list.source === source).map(({ titles }) => titles), 'interleave'));
  return [...new Set([...fuse(bySource, mode), ...lists.filter(({ metadata }) => metadata).flatMap(({ titles }) => [...titles])])];
}
