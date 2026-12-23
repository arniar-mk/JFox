// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The catalogue routes (spec M8 2.3):
//
//   R1  GET  /api/v1/jfox/catalog                     what this backend offers
//   R2  GET  /api/v1/jfox/catalog/features            the features pool, full or as deltas
//   R3  GET  /api/v1/jfox/catalog/vocabulary          names the request reader knows
//   R3b GET  /api/v1/jfox/catalog/facets              the values of Find's filters
//   R3c GET  /api/v1/jfox/catalog/facets/search       people and studios by part of a name
//   R3d GET  /api/v1/jfox/actresses                   the directory of performers
//   R3e GET  /api/v1/jfox/catalog/names               which names belong together
//   R4  GET  /api/v1/jfox/home                         the sources' latest, a genre or a feed
//   R4b GET  /api/v1/jfox/home/shelves                shelves for Home
//   R5  POST /api/v1/jfox/titles/summaries            summaries from the index
//   R6  GET  /api/v1/jfox/titles/:id                  one title; live lookup and detail refresh
//   R6b POST /api/v1/jfox/titles/:id/similar/more     more titles like it
//   R7  POST /api/v1/jfox/titles/search               live search per word, then the index
//
// Sources and titles name one person, studio, series, director or genre in several ways.
// A list has each of them once (EntityStore.keyOf), found by any of its names and shown by
// the one for the language of the interface (`x-jfox-locale`).
//
// This module does not import 'electron'.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { InnerCall, InnerResponse, ShellHooks } from '../shell-hooks.js';
import { body, inBatches, list, nothingSucceeded, params, query, record, searchCall, segment, sourceCall, textParam, until } from './calls.js';
import { pageOf, type EntityKind, type EntityStore } from './entities.js';
import { badRequest, outcomeOf, upstreamFailure, type Outcome } from './errors.js';
import { cleanName, foldName, foldTyped, genreConcept, genreLabel, nameParts, parseCode, shownName, type NameKind } from './libs.js';
import { isName, liveSubjects, MAX_LIVE_WORDS, nameFinder, nameKey, readQuery, searchIndex, tellingNames, type Indexed, type KeyOf, type LiveSubject, type SearchRanking } from './search.js';
import { contentKey } from './sessions.js';
import { CURSOR_TTL_MS, RETRY_MS, WORD_TTL_MS, type ActressCursorSource, type CachedHomeShelf, type HomeCursorEntry, type HomeCursorPage, type HomeCursorSource, type HomeShelvesCacheEntry, type Jfox, type ListedPerson, type LiveCategoryTarget, type PersonRow, type PersonRows, type ScopeCursors, type SimilarCursorEntry, type SimilarTask, type WordEntry } from './service.js';
import type { Row } from './store.js';
import { KNOWN_STUDIOS, studioSearchPrefixes } from './studios.js';
import type { ActressEntry, ActressListPage, ActressSort, CatalogResponse, CategoryOption, ContentKind, FacetSearchResponse, FacetsResponse, FeaturesResponse, HomeFeedChannel, HomeResponse, HomeShelfSection, HomeShelvesResponse, MoreSimilarResponse, NamesResponse, SimilarMatchHint, SimilarWireItem, SummariesResponse, TitleQuery, TitleResponse, TitleSummary, VocabularyResponse } from './types.js';
import { fromB64u, type WorkRef } from './titles.js';
import type { SourceInfo } from './permissions.js';

export const MAX_SUMMARY_IDS = 2000;
export const HOME_LIMIT = 48;
export const SEARCH_LIVE_LIMIT = 48;
/** Pages of one source read again in one answer after its cursor was lost, at most. */
const REREAD_PAGES = 8;
/** Pages of actresses read from one of the (two) sources in one answer, at most. */
const ACTRESS_CALLS = 5;
const MAX_LIVE_TARGET = 1000;
/** Inner calls of one search (R7), and of one look for similar titles (R6b). */
const SEARCH_CALLS = 24;
const SIMILAR_CALLS = 16;
/** Inner calls of one answer of Home for a feed, a genre or a further page (R4). */
const HOME_CALLS = 24;
/** Titles of a further page of Home when they are in store. With fewer than HOME_FEW the sources are asked as well. */
const HOME_BATCH = 24;
const HOME_FEW = 12;
/** How long the other sources have when one has given titles for Home. What comes later is on the next page. */
const HOME_GRACE_MS = 1_500;
/** The feeds in whose order the popularity of a film shows. */
const HOT_FEEDS: ReadonlySet<string> = new Set(['hot', 'today-hot', 'monthly-hot']);
/** A longer "series" is a sentence some source put in the field. */
const MAX_SERIES_NAME = 48;
const KINDS: readonly ContentKind[] = ['live-action', 'animation'];
export const CATALOG: CatalogResponse = Object.freeze({
  kinds: ['live-action' as const],
  client: 'computer',
  capabilities: { browserSources: false, verificationWindow: false, subtitles: false, subtitleSync: false, phoneAccess: false },
});

const kindOf = (value: unknown): ContentKind => {
  if (!KINDS.includes(value as ContentKind)) throw badRequest('kind must be one of ' + KINDS.join(', '));
  return value as ContentKind;
};
/** `since`: absent, or a non-negative integer. */
const sinceOf = (value: unknown): number | undefined => {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d{1,15}$/.test(value)) throw badRequest('since must be a non-negative integer');
  return Number(value);
};
/** Upstream no longer knows the cursor (it keeps one for ten minutes, or until the source is replaced). */
const cursorLost = (cursor: string | undefined, answer: InnerResponse) => cursor !== undefined && upstreamFailure(answer)?.code === 'BAD_REQUEST';
const sortedUnique = (values: Iterable<string>) => [...new Set(values)].sort();

const CJK_RE = /[\u3040-\u30ff\u3400-\u9fff]/;
const KANA_RE = /[\u3040-\u30ff]/;
const sourceSupportsLanguage = (source: SourceInfo) => {
  const settings = Array.isArray(source.manifest.settings) ? source.manifest.settings : [];
  return settings.some((spec) => spec && typeof spec === 'object' && (spec as { key?: unknown }).key === 'language');
};
const isSourceHealthy = (jfox: Jfox, sourceKey: string) => {
  const health = jfox.health.get(sourceKey)?.health;
  return health !== 'error' && health !== 'needs-verification';
};
const localeKey = (raw: unknown): string => (typeof raw === 'string' && raw ? raw : 'zh-CN');

function cleanCategoryLabel(raw: string): string {
  const trimmed = cleanName(raw);
  const stripped = trimmed.replace(/\s+\d[\d,]*\s*(?:部影片|个视频|部|videos?)?$/i, '').trim();
  return stripped || trimmed;
}

/** The name a label is of, without the other names some sources add in brackets. */
const mainName = (kind: EntityKind, label: string) => nameParts(kind, label)[0] ?? cleanName(label);

/** Each of them once, by its name for the language, where the first of its names stands. Names longer than `longest` are left out: a sentence, not a name. */
function eachOnce(jfox: Jfox, kind: EntityKind, names: Iterable<string>, language: string, longest = Infinity): string[] {
  const shown = new Map<string, string>();
  for (const label of names) {
    const name = mainName(kind, label);
    const key = jfox.entities.keyOf(kind, name);
    if (!key || shown.has(key) || name.length > longest) continue;
    const best = jfox.entities.shown(kind, name, language);
    shown.set(key, best.length > longest ? name : best);
  }
  return [...shown.values()];
}

/** Tells whether a person or studio has the typed text in any of its names. */
function hasInName(jfox: Jfox, kind: EntityKind, typed: string): (name: string) => boolean {
  const text = typed.toLowerCase();
  const folded = foldTyped(kind, typed);
  return (name) => jfox.entities.namesOf(kind, name).some((known) => known.toLowerCase().includes(text) || (folded !== '' && foldTyped(kind, known).includes(folded)));
}

/** Whether a genre label can be shown in this language. In Spanish every one can: the UI has the words for them. */
const genreReads = (label: string, language: string) =>
  language === 'en' ? !CJK_RE.test(label) : !language.startsWith('zh') || (CJK_RE.test(label) && !KANA_RE.test(label));

/** A label in the language asked for stays as its source wrote it; one in another becomes what the genre is called in that language. */
const genreLabelIn = (jfox: Jfox, label: string, language: string) => (genreReads(label, language) ? label : jfox.entities.shown('genre', label, language));

/**
 * The categories to choose from: each genre once, where the first of its labels stands,
 * with the page of the source that lists it. English leaves out what is only known in
 * Chinese characters.
 */
function categoryOptions(jfox: Jfox, live: readonly LiveCategoryTarget[], genres: readonly string[], language: string): CategoryOption[] {
  const reads = (label: string) => genreReads(label, language);
  const listed = live.map(({ label, source, value }): CategoryOption => ({ label, source, value }));
  const inOrder = language === 'en' ? listed.sort((a, b) => Number(!reads(a.label)) - Number(!reads(b.label))) : listed;
  const options = new Map<string, CategoryOption>();
  for (const option of [...inOrder, ...genres.map((genre): CategoryOption => ({ label: cleanName(genre) }))]) {
    const key = jfox.entities.keyOf('genre', option.label);
    const known = options.get(key);
    if (key && !known) options.set(key, option);
    else if (known && !reads(known.label) && reads(option.label)) options.set(key, { ...known, ...option });
  }
  return [...options.values()].flatMap((option) => {
    const label = genreLabelIn(jfox, option.label, language);
    return language === 'en' && !reads(label) ? [] : [{ ...option, label }];
  });
}

/** The studios these sources have the most titles from; none they have nothing from. */
function popularStudios(jfox: Jfox, kind: ContentKind, sources: readonly SourceInfo[], language: string, limit: number): string[] {
  const counts = new Map<string, { readonly label: string; readonly titles: number }>();
  for (const { studio, titles } of jfox.titles.studioCounts(kind, sources.map((source) => source.key))) {
    const key = jfox.entities.keyOf('studio', studio);
    if (!key) continue;
    const known = counts.get(key);
    counts.set(key, { label: known?.label ?? jfox.entities.shown('studio', cleanName(studio), language), titles: titles + (known?.titles ?? 0) });
  }
  return [...counts.values()]
    .sort((a, b) => b.titles - a.titles || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map((entry) => entry.label);
}

/**
 * Who a name stands for. A source may have a page for each of two people whose names come
 * out the same in Latin letters (山田花子 and 山田華子: `Hanako Yamada`). Such a name is
 * nobody's and opens the films of both, so they go by what else their pages are called,
 * in every language, as far as that is known.
 */
function namesakes(entities: Pick<EntityStore, 'knownNames' | 'namesOf' | 'resolveTargets'>, sources: readonly SourceInfo[]) {
  /** The page an address is of; none when it does not tell. */
  const pageAt = (source: string, address: string) => {
    const page = pageOf('person', address);
    return page.includes('/') ? [source + '\0' + page] : [];
  };
  const pagesOf = (name: string) => entities.resolveTargets('person', name, sources).flatMap(({ source, category }) => pageAt(source.key, category));
  const isShared = (name: string) => {
    if (entities.namesOf('person', name).length > 1) return false;
    const at = pagesOf(name).map((page) => page.slice(0, page.indexOf('\0')));
    return new Set(at).size < at.length;
  };
  let ownNames: Map<string, string[]> | undefined;
  /** What only the person of a page is called: in characters before Latin letters, and in full. */
  const nameAt = (page: string) => {
    if (!ownNames) {
      ownNames = new Map();
      for (const name of entities.knownNames('person')) {
        if (!isShared(name)) for (const at of pagesOf(name)) ownNames.set(at, [...(ownNames.get(at) ?? []), name]);
      }
    }
    return ownNames.get(page)?.sort((a, b) => Number(CJK_RE.test(b)) - Number(CJK_RE.test(a)) || b.length - a.length)[0];
  };
  return {
    isShared,
    /** The name of the person a row is of. */
    nameOf({ source, name, path }: PersonRow): string {
      const [page] = pageAt(source, path);
      return page === undefined || (!isShared(name) && pagesOf(name).includes(page)) ? name : (nameAt(page) ?? name);
    },
    /** The people with this name, each by their own. */
    behind: (name: string): string[] => (isShared(name) ? pagesOf(name).map((page) => nameAt(page) ?? name) : [name]),
  };
}

/** The people of the index and of the directories read so far, each with the number of titles they are in, under whichever name. */
function localPeople(jfox: Jfox, typed: string, sort: ActressSort, language: string): Array<{ readonly key: string; readonly name: string; readonly titles: number }> {
  const people = new Map<string, { readonly name: string; readonly titles: number }>();
  const count = (names: readonly string[], titles: number) => {
    for (const [key, name] of new Map(names.map((name) => [jfox.entities.keyOf('person', mainName('person', name)), name]))) {
      const known = people.get(key);
      if (key) people.set(key, { name: known?.name ?? name, titles: titles + (known?.titles ?? 0) });
    }
  };
  for (const row of jfox.titles.pool('live-action')) count(jfox.titles.features(row).cast, 1);
  count(jfox.entities.knownNames('person'), 0);
  const wanted = hasInName(jfox, 'person', typed);
  const { behind } = namesakes(jfox.entities, [...jfox.sources().values()]);
  const found = [...people.values()].flatMap(({ name }) => (!typed || wanted(name) ? behind(mainName('person', name)) : []));
  return [...new Map(found.map((name) => [jfox.entities.keyOf('person', name), name]))]
    .map(([key, name]) => ({ key, name: jfox.entities.shown('person', name, language), titles: people.get(key)?.titles ?? 0 }))
    .sort((a, b) => (sort === 'count' ? b.titles - a.titles : 0) || a.name.localeCompare(b.name));
}

function actressBoardOf(source: SourceInfo): string | null {
  if (!source.capabilities.has('rankings')) return null;
  const boards = Array.isArray(source.manifest.rankings) ? source.manifest.rankings : [];
  for (const rawBoard of boards) {
    const board = record(rawBoard);
    if (board.kind === 'actress' && typeof board.key === 'string' && board.key) return board.key;
  }
  return null;
}

/** What an address calls its page: the last segment, or nothing when that is an id. */
function slugOf(path: string): string {
  const raw = path.split('?', 1)[0]!.split('/').filter(Boolean).at(-1) ?? '';
  let slug = raw;
  try {
    slug = decodeURIComponent(raw);
  } catch {
    // Not encoded: as it stands.
  }
  return /^(?:[a-f0-9]{24,}|\d+)$/i.test(slug.trim()) ? '' : slug.trim();
}

function normalizeHepburnToken(token: string): string {
  return token
    .replace(/ou|oh|oo/g, 'o')
    .replace(/uu/g, 'u')
    .replace(/ii/g, 'i')
    .replace(/ee/g, 'e')
    .replace(/aa/g, 'a');
}

function romanizedKey(raw: string): string | null {
  if (!raw || CJK_RE.test(raw)) return null;
  const words = raw
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length >= 2);
  if (words.length < 2) return null;
  const normalized = words.map(normalizeHepburnToken).sort();
  return 'rom:' + normalized.join(' ');
}

/** One row of a ranking of performers, or null when it names nobody. */
function readPersonRow(raw: unknown, source: string, rank: number): PersonRow | null {
  const item = record(raw);
  const label = cleanName(typeof item.title === 'string' ? item.title : typeof item.name === 'string' ? item.name : '');
  if (!foldName('person', label)) return null;
  const url = typeof item.url === 'string' && URL.canParse(item.url) ? new URL(item.url) : null;
  const directUrl = record(item.coverAuthorization).directUrl;
  const count = typeof item.subtitle === 'string' ? item.subtitle.replace(/,/g, '').trim() : '';
  return {
    source,
    label,
    name: mainName('person', label),
    path: url ? url.pathname + url.search : '/',
    avatarUrl: typeof directUrl === 'string' && directUrl.startsWith('/api/v1/media/direct/') ? directUrl : null,
    workCount: /^\d+$/.test(count) ? Number(count) : undefined,
    rank,
  };
}

/**
 * One page of the directory from the rankings of several sources; `listed` is who the rows
 * of earlier pages are of, the answer's `listed` with those of this page.
 *
 * Rows are one person when they link to one page of a source or when their names are known
 * to be one person's. Names that come out the same in Latin letters (`Hanako Satou`,
 * `Sato Hanako`) are a hint only: it puts two people of this list on one card unless a
 * source has a page for each, says nothing about the names, and is not recorded. Where
 * such pages come up later, who had no card gets one then.
 *
 * What the lists said before of the people on the cards comes from `seen`, which gets
 * these rows too.
 */
export function mergeActressRankingAnswers(
  answers: ReadonlyArray<{ readonly sourceKey: string; readonly items: readonly unknown[] } | null>,
  entities: Pick<EntityStore, 'recordTaxonomyBatch' | 'keyOf' | 'knownNames' | 'namesOf' | 'resolveTargets'>,
  sources: readonly SourceInfo[],
  reqLang: string,
  sort: ActressSort,
  listed: readonly ListedPerson[] = [],
  seen: PersonRows = new Map(),
): { items: ActressEntry[]; listed: ListedPerson[] } {
  const written = answers.flatMap((answer, turn) =>
    (answer?.items ?? []).flatMap((raw, index) => readPersonRow(raw, answer!.sourceKey, index * answers.length + turn) ?? []),
  );
  try {
    entities.recordTaxonomyBatch(written.filter(({ path }) => path !== '/').map(({ label, source, path }) => ({ kind: 'person', label, source, category: path })));
  } catch {
    // Not saved, but known to this process.
  }
  const { isShared, nameOf } = namesakes(entities, sources);
  const rows = written.map((row): PersonRow => ({ ...row, name: nameOf(row) }));

  /** The page an address is of. One that is not told to be somebody's may be the list itself: there the name says who is meant. */
  const pageAt = (name: string, path: string) => {
    const page = pageOf('person', path);
    return page.includes('/') ? page : '?' + entities.keyOf('person', name);
  };
  /** What a row has in common with every other row of the same person. */
  const marksOf = ({ source, name, path }: PersonRow) => [source + '\0' + pageAt(name, path), '\0' + entities.keyOf('person', name)];
  for (const row of rows) seen.set(marksOf(row)[0]!, row);
  // From here on somebody goes by their place in this list. The pictures of earlier pages may have expired: `seen` knows.
  const people = listed.map((person): ListedPerson => ({ ...person, rows: person.rows.map((row) => ({ ...row, avatarUrl: null })) }));
  const known = new Map<string, number>();
  const markAs = (place: number, row: PersonRow) => {
    for (const mark of marksOf(row)) if (!known.has(mark)) known.set(mark, place);
  };
  people.forEach((person, place) => person.rows.forEach((row) => markAs(place, row)));
  const met = new Set<number>();
  for (const row of rows) {
    const place = marksOf(row).flatMap((mark) => known.get(mark) ?? [])[0] ?? people.push({ rows: [], shownWith: null }) - 1;
    people[place]!.rows = [...people[place]!.rows, row];
    markAs(place, row);
    met.add(place);
  }

  /** The pages these rows are of at each source; for a source without any, those it has under their names. */
  const pagesOf = (own: readonly PersonRow[]) => {
    const pages = new Map<string, Set<string>>();
    const add = (source: string, page: string) => pages.set(source, (pages.get(source) ?? new Set<string>()).add(page));
    for (const { source, name, path } of own) add(source, pageAt(name, path));
    const listing = new Set(pages.keys());
    for (const { name } of own) {
      for (const { source, category } of entities.resolveTargets('person', name, sources)) if (!listing.has(source.key)) add(source.key, pageAt(name, category));
    }
    return pages;
  };
  const mayBeOne = (a: readonly PersonRow[], b: readonly PersonRow[]) => {
    const others = pagesOf(b);
    return [...pagesOf(a)].every(([source, pages]) => !others.has(source) || [...pages].some((page) => others.get(source)!.has(page)));
  };
  /** Whose card somebody is on. */
  const cardOf = (place: number) => people[place]!.shownWith ?? place;
  const rowsOn = (card: number, except?: number) => people.flatMap((person, place) => (cardOf(place) === card && place !== except ? person.rows : []));

  // Who needs a card: whoever turns out not to be the person they were shown with, then the new ones.
  // Only a card with a new row can tell; to compare everybody again takes long at the end of a long list.
  const changed = new Set([...met].map(cardOf));
  const apart = people.flatMap((person, place) => (person.shownWith !== null && changed.has(person.shownWith) && !mayBeOne(rowsOn(person.shownWith, place), person.rows) ? [place] : []));
  for (const place of apart) people[place]!.shownWith = null;
  const rankOf = (place: number) => Math.min(...people[place]!.rows.map((row) => row.rank));
  const added = [...people.keys()].slice(listed.length).sort((a, b) => rankOf(a) - rankOf(b));
  const waiting = new Set([...apart, ...added]);

  const hintsOf = (place: number) =>
    new Set(people[place]!.rows.flatMap((row) => [mainName('person', row.label), ...entities.namesOf('person', row.name), slugOf(row.path)].flatMap((name) => romanizedKey(name) ?? [])));
  /** How a name comes out in Latin letters → the cards of those who have one like it. */
  const alike = new Map<string, Set<number>>();
  const remember = (place: number) => {
    for (const hint of hintsOf(place)) alike.set(hint, (alike.get(hint) ?? new Set<number>()).add(cardOf(place)));
  };
  for (const place of people.keys()) if (!waiting.has(place)) remember(place);
  const shown: number[] = [];
  for (const place of waiting) {
    const person = people[place]!;
    const cards = [...hintsOf(place)].flatMap((hint) => [...(alike.get(hint) ?? [])]);
    person.shownWith = cards.find((card) => mayBeOne(rowsOn(card), person.rows)) ?? null;
    if (person.shownWith === null) shown.push(place);
    remember(place);
  }

  /** All that the lists said of somebody, first in these rows. */
  const saidOf = (own: readonly PersonRow[]) => {
    const pages = pagesOf(own.filter(({ name }) => !isShared(name)));
    return [...own, ...[...pages].flatMap(([source, at]) => [...at].flatMap((page) => seen.get(source + '\0' + page) ?? []))];
  };
  const cards = shown.map((place) => {
    const sharing = [place, ...[...people.keys()].filter((other) => other !== place && cardOf(other) === place)].map((one) => people[one]!.rows);
    const names = sharing.map((own) => own.flatMap(({ name }) => (isShared(name) ? [] : entities.namesOf('person', name))));
    const name = shownName('person', names.flat(), reqLang) || sharing[0]![0]!.name;
    // They may be two people after all. The card speaks of the one it names; the others only add what is not known of that one.
    const named = sharing[names.findIndex((own) => own.includes(name))] ?? sharing[0]!;
    const said = [named, ...sharing.filter((own) => own !== named)].map(saidOf);
    const workCount = said.map((all) => Math.max(...all.map((row) => row.workCount ?? -1))).find((count) => count >= 0);
    const source = said.flat().find((row) => row.source)?.source;
    return {
      name,
      avatarUrl: said.flat().find((row) => row.avatarUrl)?.avatarUrl ?? null,
      ...(workCount === undefined ? {} : { workCount }),
      ...(source ? { source } : {}),
    };
  });
  if (sort === 'count') cards.sort((a, b) => (b.workCount ?? -1) - (a.workCount ?? -1));
  return { items: cards, listed: people };
}

/** Every maker or performer the sources list (or find by `keyword`), as they write them; what each links to is kept. */
async function loadLiveSearchFilter(
  jfox: Jfox,
  call: InnerCall,
  filterKey: 'maker' | 'actor',
  reqLang: string,
  session?: string,
  keyword?: string,
): Promise<string[]> {
  const eligible = [...jfox.sources().values()]
    .filter((source) => {
      if (!source.enabled || source.role !== 'video' || !source.liveAction) return false;
      if (!jfox.capabilities.browserSources && source.browserMode) return false;
      const filters = Array.isArray(source.manifest.searchFilters) ? source.manifest.searchFilters : [];
      return filters.some((raw) => {
        const spec = record(raw);
        return spec.key === filterKey && spec.dynamic === true;
      });
    })
    .sort(
      (a, b) =>
        Number(sourceSupportsLanguage(b)) - Number(sourceSupportsLanguage(a)) ||
        Number(isSourceHealthy(jfox, b.key)) - Number(isSourceHealthy(jfox, a.key)),
    );
  if (!eligible.length) return [];
  const trimmedKeyword = keyword?.trim() ?? '';
  const fp = fingerprint(eligible) + '\0' + reqLang;
  const cacheProp = filterKey === 'maker' ? 'makerCache' : 'actorFacetCache';
  if (!trimmedKeyword) {
    const cached = jfox[cacheProp];
    if (cached && cached.fingerprint === fp && jfox.now() - cached.at < WORD_TTL_MS) {
      return [...cached.items];
    }
  }
  const labels = new Set<string>();
  const taxonomy: Array<{ kind: EntityKind; label: string; source: string; category: string }> = [];
  const entityKind: EntityKind = filterKey === 'maker' ? 'studio' : 'person';
  let okCount = 0;
  await inBatches(eligible, 3, async (source) => {
    try {
      const payload: Record<string, unknown> = {
        scope: 'search',
        filter: filterKey,
        values: {},
        ...(trimmedKeyword ? { keyword: trimmedKeyword } : {}),
      };
      const res = await sourceCall(
        jfox,
        source,
        call('POST', '/api/v1/sources/' + segment(source.key) + '/filter-options', payload),
        session,
      );
      if (!res.ok) return;
      okCount++;
      for (const rawItem of list(res.json.items)) {
        const item = record(rawItem);
        if (typeof item.value !== 'string' || !item.value || typeof item.label !== 'string' || !item.label) continue;
        const label = cleanName(item.label);
        if (!label) continue;
        labels.add(label);
        taxonomy.push({ kind: entityKind, label, source: source.key, category: item.value });
      }
    } catch {
      // Single source directory failure never blocks other sources.
    }
  });
  if (taxonomy.length > 0) {
    try {
      jfox.entities.recordTaxonomyBatch(taxonomy);
    } catch {
      // Taxonomy persistence is best-effort.
    }
  }
  const items = [...labels];
  if (!trimmedKeyword && okCount === eligible.length && items.length > 0) {
    jfox[cacheProp] = { at: jfox.now(), fingerprint: fp, items };
  }
  return items;
}

async function loadLiveCategories(jfox: Jfox, call: InnerCall, session?: string, reqLang = 'zh-CN'): Promise<readonly LiveCategoryTarget[]> {
  const eligible = [...jfox.sources().values()]
    .filter((source) => source.enabled && source.role === 'video' && source.liveAction && (jfox.capabilities.browserSources || !source.browserMode))
    .sort(
      (a, b) =>
        Number(sourceSupportsLanguage(b)) - Number(sourceSupportsLanguage(a)) ||
        Number(isSourceHealthy(jfox, b.key)) - Number(isSourceHealthy(jfox, a.key)),
    );
  const candidates: Array<{ source: SourceInfo; feed: string; filterKey: string }> = [];
  for (const source of eligible) {
    const rawFeeds = Array.isArray(source.manifest.feeds) ? source.manifest.feeds : [];
    for (const rawFeed of rawFeeds) {
      const feed = record(rawFeed);
      const feedKey = typeof feed.key === 'string' ? feed.key : '';
      if (!feedKey) continue;
      const options = Array.isArray(feed.options) ? feed.options : [];
      for (const rawOption of options) {
        const option = record(rawOption);
        if (option.dynamic === true && typeof option.key === 'string' && option.key) {
          candidates.push({ source, feed: feedKey, filterKey: option.key });
          break;
        }
      }
    }
  }
  if (!candidates.length) return [];
  const fp = fingerprint(candidates.map((candidate) => candidate.source)) + '\0' + reqLang;
  if (jfox.categoryCache && jfox.categoryCache.fingerprint === fp && jfox.now() - jfox.categoryCache.at < WORD_TTL_MS) {
    return jfox.categoryCache.items;
  }
  const lists = await inBatches(candidates, 3, async ({ source, feed, filterKey }): Promise<LiveCategoryTarget[] | null> => {
    try {
      const res = await sourceCall(
        jfox,
        source,
        call('POST', '/api/v1/sources/' + segment(source.key) + '/filter-options', {
          scope: 'feed',
          feed,
          filter: filterKey,
          values: {},
        }),
        session,
      );
      if (!res.ok) return null;
      return list(res.json.items).flatMap((rawItem) => {
        const item = record(rawItem);
        const label = typeof item.label === 'string' ? cleanCategoryLabel(item.label) : '';
        return typeof item.value === 'string' && item.value && label ? [{ source: source.key, feed, filterKey, value: item.value, label }] : [];
      });
    } catch {
      // Failed source filter-options never block Find or other sources.
      return null;
    }
  });
  const okCount = lists.filter((own) => own !== null).length;
  // In the order of the sources, whichever answered first; each label of a source once.
  const items: LiveCategoryTarget[] = [];
  const seen = new Set<string>();
  for (const item of lists.flatMap((own) => own ?? [])) {
    const at = item.source + '\0' + item.label;
    if (seen.has(at)) continue;
    seen.add(at);
    items.push(item);
  }
  try {
    jfox.entities.recordTaxonomyBatch(
      // Words are the page of a genre wherever they stand; a number means something in its own list only.
      items.map(({ source, feed, filterKey, value, label }) => ({ kind: 'genre', label, source, category: /^\d+$/.test(value) ? 'genres/' + [feed, filterKey, value].join('-') : value })),
    );
  } catch {
    // Taxonomy persistence is best-effort.
  }
  if (okCount === candidates.length && items.length > 0) {
    jfox.categoryCache = { at: jfox.now(), fingerprint: fp, items };
    return items;
  }
  if (okCount > 0 && items.length > 0) {
    jfox.categoryCache = { at: jfox.now() - WORD_TTL_MS + RETRY_MS, fingerprint: fp, items };
    return items;
  }
  if (items.length > 0) return items;
  return jfox.categoryCache?.fingerprint === fp ? jfox.categoryCache.items : [];
}

/** `studios` is counted for every answer, not kept with the shelves: a title's studio is often only known once its details are. */
function materializeHomeShelves(jfox: Jfox, kind: ContentKind, entry: HomeShelvesCacheEntry, studios: readonly string[]): HomeShelvesResponse {
  const initialSeen = new Set<string>(entry.todayHot.map((item) => item.id));
  for (const shelf of entry.shelves) {
    for (const item of shelf.titles) initialSeen.add(item.id);
  }
  const shelves: HomeShelfSection[] = entry.shelves.map((shelf) => {
    const buffered = (shelf.buffered ?? []).map((item) => item.id).filter((id) => !initialSeen.has(id));
    const cursorSources: HomeCursorSource[] = shelf.sources
      ? shelf.sources.map((src) => ({
          ...src,
          ...(src.filters ? { filters: { ...src.filters } } : {}),
        }))
      : shelf.source
        ? [
            {
              source: shelf.source,
              ...(shelf.feed ? { feed: shelf.feed } : {}),
              ...(shelf.filters ? { filters: { ...shelf.filters } } : {}),
              ...(shelf.noteLabel ? { noteLabel: shelf.noteLabel } : {}),
              upstreamCursor: shelf.upstreamCursor,
              done: !shelf.upstreamCursor,
            },
          ]
        : [];
    const hasUpstream = cursorSources.some((src) => !src.done && Boolean(src.upstreamCursor));
    const nextCursor =
      buffered.length > 0 || hasUpstream
        ? jfox.rememberHomeCursor({
            kind,
            seen: new Set(initialSeen),
            buffered,
            sources: cursorSources,
            expiresAt: jfox.now() + CURSOR_TTL_MS,
          })
        : undefined;
    return {
      id: shelf.id,
      title: shelf.title,
      kind: shelf.kind,
      key: shelf.key,
      titles: shelf.titles,
      ...(nextCursor ? { nextCursor } : {}),
    };
  });
  return { todayHot: entry.todayHot, shelves, studios };
}

const goesOn = (state: HomeCursorEntry) => state.buffered.length > 0 || state.sources.some((source) => !source.done);

/** Up to `most` of the titles a list of Home has in store, each once; none of a source that was removed meanwhile. */
function fromStore(jfox: Jfox, state: HomeCursorEntry, most: number): TitleSummary[] {
  const given: TitleSummary[] = [];
  while (given.length < most && state.buffered.length > 0) {
    const row = jfox.titles.resolve(state.buffered.shift()!);
    if (!row) continue;
    const id = String(row.id);
    if (state.seen.has(id) || !jfox.titles.hasWorks(id)) continue;
    state.seen.add(id);
    given.push(jfox.titles.summary(row));
  }
  return given;
}

/** Reads the next page of one source for a list of Home. It never throws, and leaves the list as it is until the page is used (`moreOfHome`). */
async function readHomePage({ jfox, call, session, left }: CountedLive, state: HomeCursorEntry, from: HomeCursorSource): Promise<HomeCursorPage> {
  const source = jfox.sources().get(from.source);
  if (!source?.enabled) return { ids: [], done: true };
  let cursor = from.upstreamCursor;
  // Without a cursor it is the first page. Where all of that was shown, the second is read as well.
  let pages = cursor === undefined ? 2 : 1;
  try {
    while (pages-- > 0 && left() > 0) {
      const address = new URLSearchParams({ source: source.key, limit: String(HOME_LIMIT) });
      if (from.feed) address.set('feed', from.feed);
      if (from.filters) address.set('filters', JSON.stringify(from.filters));
      if (cursor) address.set('cursor', cursor);
      const answer = await call('GET', '/api/v1/works?' + address.toString());
      if (cursorLost(cursor, answer)) {
        // From the first page again, past everything that was shown (`seen`).
        cursor = undefined;
        pages = REREAD_PAGES;
        continue;
      }
      const page = await sourceCall(jfox, source, Promise.resolve(answer), session);
      if (!page.ok) return { ids: [], upstreamCursor: cursor, done: false, outcome: page.outcome };
      const ids = jfox.titles.absorb(list(page.json.items), 1);
      if (from.noteLabel) for (const id of ids) jfox.titles.noteEditions(id, [from.noteLabel]);
      if (cursor === undefined && from.feed && HOT_FEEDS.has(from.feed)) jfox.recordHotFeed(source.key, from.feed, ids);
      const next = record(page.json.page).nextCursor;
      cursor = typeof next === 'string' && next ? next : undefined;
      const fresh = ids.filter((id) => !state.seen.has(id) && jfox.titles.resolve(id)?.kind === state.kind);
      if (fresh.length || cursor === undefined) return { ids: fresh, upstreamCursor: cursor, done: cursor === undefined };
    }
    return { ids: [], upstreamCursor: cursor, done: false };
  } catch {
    // One failing source never blocks the others.
    return { ids: [], upstreamCursor: cursor, done: false, outcome: { kind: 'skip' } };
  }
}

/**
 * The next titles of a list of Home: up to `most` that are in store and, when those are few,
 * a page of each of its sources, in the order of the sources. All are asked at once. When
 * there is something to show, the others have HOME_GRACE_MS left: whatever takes longer is
 * in the next answer.
 */
async function moreOfHome(live: CountedLive, state: HomeCursorEntry, most: number): Promise<TitleSummary[]> {
  const { jfox, outcomes } = live;
  const stored = fromStore(jfox, state, most);
  if (stored.length >= HOME_FEW) return stored;
  const open = state.sources.filter((source) => !source.done);
  const pages = open.map((source) => (source.page ??= readHomePage(live, state, source)));
  const here: Array<HomeCursorPage | undefined> = [];
  const all = Promise.all(pages.map(async (page, index) => (here[index] = await page)));
  if (!stored.length) await Promise.race([all, new Promise<void>((resolve) => pages.forEach((page) => page.then(({ ids }) => ids.length > 0 && resolve())))]);
  await until(all, jfox.now() + HOME_GRACE_MS, jfox.now);
  const found = new Set<string>();
  open.forEach((source, index) => {
    const page = here[index];
    if (!page) return;
    source.page = undefined;
    source.upstreamCursor = page.upstreamCursor;
    source.done = page.done;
    if (page.outcome) outcomes.push(page.outcome);
    for (const id of page.ids) found.add(id);
  });
  state.buffered.push(...found);
  return [...stored, ...fromStore(jfox, state, HOME_LIMIT - stored.length)];
}

/** Consensus ranking for todayHot: items present in multiple sources rank first, then round-robin. */
function mergeTodayHot(lists: readonly (readonly TitleSummary[])[], limit: number): TitleSummary[] {
  const stats = new Map<string, { title: TitleSummary; count: number; rankSum: number }>();
  for (const list of lists) {
    const seenInList = new Set<string>();
    list.forEach((title, index) => {
      if (seenInList.has(title.id)) return;
      seenInList.add(title.id);
      const existing = stats.get(title.id);
      if (existing) {
        existing.count += 1;
        existing.rankSum += index;
      } else {
        stats.set(title.id, { title, count: 1, rankSum: index });
      }
    });
  }
  const out: TitleSummary[] = [];
  const emitted = new Set<string>();
  const consensus = [...stats.values()]
    .filter((entry) => entry.count >= 2)
    .sort((a, b) => b.count - a.count || a.rankSum / a.count - b.rankSum / b.count);
  for (const entry of consensus) {
    if (out.length >= limit) return out;
    emitted.add(entry.title.id);
    out.push(entry.title);
  }
  const maxLen = lists.reduce((max, list) => Math.max(max, list.length), 0);
  for (let round = 0; round < maxLen && out.length < limit; round++) {
    for (const list of lists) {
      const item = list[round];
      if (!item || emitted.has(item.id)) continue;
      emitted.add(item.id);
      out.push(item);
      if (out.length >= limit) break;
    }
  }
  return out;
}

/** Round-robin interleaves multiple source lists while deduplicating by title id. */
function interleaveTitleLists(lists: readonly (readonly TitleSummary[])[]): TitleSummary[] {
  const out: TitleSummary[] = [];
  const seen = new Set<string>();
  const maxLen = lists.reduce((max, list) => Math.max(max, list.length), 0);
  for (let round = 0; round < maxLen; round++) {
    for (const list of lists) {
      const item = list[round];
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
  }
  return out;
}

/** The sources that have videos of a kind to list. */
const videoSources = (jfox: Jfox, kind: ContentKind): SourceInfo[] =>
  [...jfox.sources().values()].filter(
    (source) => source.enabled && source.role === 'video' && (kind !== 'live-action' || source.liveAction) && (jfox.capabilities.browserSources || !source.browserMode),
  );

function availableHomeFeeds(jfox: Jfox, kind: ContentKind): HomeFeedChannel[] {
  if (kind !== 'live-action') return [];
  const out: HomeFeedChannel[] = [];
  const seen = new Set<string>();
  for (const source of jfox.sources().values()) {
    if (!source.enabled || source.role !== 'video' || !source.liveAction) continue;
    if (!jfox.capabilities.browserSources && source.browserMode) continue;
    const rawFeeds = Array.isArray(source.manifest.feeds) ? source.manifest.feeds : [];
    for (const rawFeed of rawFeeds) {
      const feed = record(rawFeed);
      const key = typeof feed.key === 'string' ? feed.key.trim() : '';
      const label = typeof feed.label === 'string' ? feed.label.trim() : '';
      if (!key || !label || seen.has(key)) continue;
      const options = Array.isArray(feed.options) ? feed.options : [];
      if (options.some((opt) => record(opt).dynamic === true)) continue;
      seen.add(key);
      out.push({ key, label });
    }
  }
  return out;
}

/** The sources a live search asks, per scope (spec M8 3.9 step 2). */
export function searchScopes(jfox: Jfox): { all: SourceInfo[]; metadata: SourceInfo[] } {
  const sources = [...jfox.sources().values()].filter((source) => source.enabled && source.liveAction);
  return {
    all: sources.filter((source) => source.role === 'video' && (jfox.capabilities.browserSources || !source.browserMode) && source.capabilities.has('search')),
    metadata: sources.filter((source) => source.role === 'metadata' && (source.capabilities.has('search') || source.capabilities.has('metadataSearch'))),
  };
}
const fingerprint = (sources: readonly SourceInfo[]) => sortedUnique(sources.map((source) => source.key + '@' + source.version)).join(',');

/**
 * Upstream's discovery throws only when every feed failed, with each source's status in
 * `details.sources`, and caches only answers that have shelves. So that answer, unlike a
 * 200, is never a replay: its statuses are this request's own source calls (spec M8 2.2).
 */
function feedsFailed(jfox: Jfox, answer: { json: unknown }): void {
  const sources = jfox.sources();
  for (const raw of list(record(record(record(answer.json).error).details).sources)) {
    const status = record(raw);
    const source = sources.get(String(status.source));
    if (source && status.status === 'error' && typeof status.code === 'string') {
      jfox.health.failed(source.key, outcomeOf({ code: status.code, causeCategory: 'source' }, source.browserMode && !jfox.capabilities.browserSources));
    }
  }
}

const SORT_PREFERENCES: Partial<Record<NonNullable<TitleQuery['sort']>, readonly string[]>> = {
  popular: ['video_viewed', 'hot', 'saved', 'most_favourited', 'popular', 'week', 'month'],
  newest: ['released_at', 'release_date', 'post_date', 'recent', 'published_at', 'newest'],
  relevance: ['relevant', 'relevance'],
};

/** Picks the manifest-declared search sort filter value for a JFox sort mode, if supported. */
function resolveSearchSort(source: SourceInfo, sort: TitleQuery['sort'] | undefined): { filter?: Record<string, string>; nativeSorted: boolean } {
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

function fuseIdLists(lists: readonly (readonly string[])[], mode: 'consensus' | 'interleave'): string[] {
  const out: string[] = [];
  const emitted = new Set<string>();
  if (mode === 'consensus' && lists.length >= 2) {
    const stats = new Map<string, { count: number; rankSum: number }>();
    for (const ids of lists) {
      const seenInList = new Set<string>();
      ids.forEach((id, index) => {
        if (seenInList.has(id)) return;
        seenInList.add(id);
        const existing = stats.get(id);
        if (existing) {
          existing.count += 1;
          existing.rankSum += index;
        } else {
          stats.set(id, { count: 1, rankSum: index });
        }
      });
    }
    const consensus = [...stats.entries()]
      .filter(([, value]) => value.count >= 2)
      .sort((a, b) => b[1].count - a[1].count || a[1].rankSum / a[1].count - b[1].rankSum / b[1].count);
    for (const [id] of consensus) {
      emitted.add(id);
      out.push(id);
    }
  }
  const maxLen = lists.reduce((max, ids) => Math.max(max, ids.length), 0);
  for (let round = 0; round < maxLen; round++) {
    for (const ids of lists) {
      const id = ids[round];
      if (!id || emitted.has(id)) continue;
      emitted.add(id);
      out.push(id);
    }
  }
  return out;
}

const isTaxonomyCapable = (sources: readonly SourceInfo[]): boolean =>
  sources.some((source) => Array.isArray(source.manifest.searchFilters) && source.manifest.searchFilters.length > 0);

/** What a request's live searches have in common. */
interface Live {
  readonly jfox: Jfox;
  readonly call: InnerCall;
  /** Collects what failed. */
  readonly outcomes: Outcome[];
  readonly session?: string;
}

/** With the inner calls the request has left. */
interface CountedLive extends Live {
  left(): number;
}

/** Titles the sources list page by page: what they find for some words, or a page one of them keeps. */
interface Listing {
  /** Its name in ScopeCursors. */
  readonly id: string;
  readonly sources: readonly SourceInfo[];
  /** The genre its source calls every title on it. */
  readonly genre?: string;
  /** Without a cursor: the first page. `items` null: it failed. `next` null: that was the last one. */
  read(cursor: string): Promise<{ readonly items: unknown[] | null; readonly next: string | null }>;
}

/** A listing behind POST /api/v1/search. `missing` hears of one that is not there. */
function searchListing({ jfox, call, outcomes, session }: Live, id: string, sources: readonly SourceInfo[], request: Record<string, unknown>, missing?: () => void): Listing {
  return {
    id,
    sources,
    async read(cursor) {
      const answer = await call('POST', '/api/v1/search', cursor ? { ...request, cursor } : request);
      if (cursor && cursorLost(cursor, answer)) return { items: [], next: '' };
      const found = await searchCall(jfox, async () => answer, request, session);
      if (missing && !cursor && upstreamFailure(answer)?.code === 'NOT_FOUND') {
        missing();
        return { items: [], next: null };
      }
      outcomes.push(...found.outcomes);
      return { items: found.items, next: found.nextCursor };
    },
  };
}

/**
 * A search for some words, in each scope that has sources. Several words are names of one
 * and the same: the sources look for each. When one of them can put its answer in the
 * order of `sort`, each source is asked by itself, so that its own order is kept.
 */
function wordListings(live: Live, words: readonly string[], limit: number, sort?: TitleQuery['sort'], scopes = searchScopes(live.jfox)): Listing[] {
  const request = (most: number) => ({ query: words[0], ...(words.length > 1 ? { keywords: words } : {}), limit: Math.min(most * words.length, 200) });
  const plans = scopes.all.map((source) => ({ source, filters: resolveSearchSort(source, sort).filter }));
  const listings = plans.some(({ filters }) => filters)
    ? plans.map(({ source, filters }) => searchListing(live, source.key, [source], { ...request(Math.min(limit, 36)), scope: 'all', source: source.key, ...(filters ? { filters } : {}) }))
    : scopes.all.length
      ? [searchListing(live, 'scope all', scopes.all, { ...request(limit), scope: 'all', sources: scopes.all.map((source) => source.key) })]
      : [];
  if (scopes.metadata.length) listings.push(searchListing(live, 'scope metadata', scopes.metadata, { ...request(limit), scope: 'metadata' }));
  return listings;
}

/** The pages sources keep of somebody or something (/models/..., /cn/actresses/..., etc.). One that is gone is forgotten. */
function pageListings(live: Live, kind: EntityKind, pages: ReadonlyArray<{ readonly source: SourceInfo; readonly category: string }>, limit: number, sort?: TitleQuery['sort']): Listing[] {
  return pages.map(({ source, category }) => {
    const order = sort === 'popular' || sort === 'newest' ? resolveSearchSort(source, sort).filter : undefined;
    const request = { query: '', scope: 'all', source: source.key, limit: Math.min(limit, 36), filters: { category, ...order } };
    return searchListing(live, source.key + '\0' + category, [source], request, () => live.jfox.entities.gone(kind, source.key, category));
  });
}

/** The pages sources keep of a genre, whatever they call it: at most so many of one source, always in the same order. */
function genrePages(jfox: Jfox, genre: string, most = 3): LiveCategoryTarget[] {
  const key = jfox.entities.keyOf('genre', genre);
  const pages = (jfox.categoryCache?.items ?? []).filter((page) => jfox.entities.keyOf('genre', page.label) === key);
  const byAddress = pages.sort((a, b) => (a.feed + '\0' + a.value).localeCompare(b.feed + '\0' + b.value));
  return [...jfox.sources().values()].filter((source) => source.enabled).flatMap((source) => byAddress.filter((page) => page.source === source.key).slice(0, most));
}

function genreListings({ jfox, call, outcomes, session }: Live, pages: readonly LiveCategoryTarget[]): Listing[] {
  return pages.flatMap(({ source: key, feed, filterKey, value, label }): Listing | [] => {
    const source = jfox.sources().get(key);
    if (!source?.enabled) return [];
    const address = { source: key, feed, filters: JSON.stringify({ [filterKey]: value }), limit: String(SEARCH_LIVE_LIMIT) };
    return {
      id: [key, feed, filterKey, value].join('\0'),
      sources: [source],
      genre: label,
      async read(cursor) {
        const answer = await call('GET', '/api/v1/works?' + new URLSearchParams({ ...address, ...(cursor ? { cursor } : {}) }).toString());
        if (cursor && cursorLost(cursor, answer)) return { items: [], next: '' };
        const page = await sourceCall(jfox, source, Promise.resolve(answer), session);
        if (!page.ok) {
          outcomes.push(page.outcome);
          return { items: null, next: null };
        }
        const next = record(page.json.page).nextCursor;
        return { items: list(page.json.items), next: typeof next === 'string' && next ? next : null };
      },
    };
  });
}

/**
 * Reads the next page of every listing that has one, `most` of them at the most, and files
 * the titles. Without `cursors` it begins with all of them. The hits are in the order of
 * `sort`: several listings of one source count as one, those of the metadata sources come last.
 * `bare`: the sources of the listings that have nothing at all.
 */
async function readListings(jfox: Jfox, listings: readonly Listing[], sort?: TitleQuery['sort'], cursors?: ScopeCursors, most = Infinity): Promise<{ hits: string[]; failed: boolean; cursors: ScopeCursors; bare: string[] }> {
  const open = new Map<string, string>(cursors ?? listings.map(({ id }) => [id, '']));
  const due = [...open.keys()].flatMap((id) => listings.find((listing) => listing.id === id) ?? []).slice(0, most);
  const pages = await Promise.all(due.map((listing) => listing.read(open.get(listing.id) ?? '')));
  const bySource = new Map<string, string[][]>();
  const metadata: string[] = [];
  const bare: string[] = [];
  due.forEach(({ id, sources, genre }, index) => {
    const { items, next } = pages[index]!;
    if (items?.length === 0 && next === null && !open.get(id)) bare.push(...sources.map(({ key }) => key));
    // Goes behind the listings there was no room for, which come first the next time.
    open.delete(id);
    if (!items) return;
    if (next !== null) open.set(id, next);
    const ids = jfox.titles.absorb(items, 1);
    if (genre) for (const titleId of ids) jfox.titles.noteEditions(titleId, [genre]);
    const from = fingerprint(sources);
    if (sources[0]?.role === 'metadata') metadata.push(...ids);
    else bySource.set(from, [...(bySource.get(from) ?? []), ids]);
  });
  const lists = [...bySource.values()].map((own) => fuseIdLists(own, 'interleave'));
  return {
    hits: [...new Set([...fuseIdLists(lists, sort === 'popular' ? 'consensus' : 'interleave'), ...metadata])],
    failed: pages.length > 0 && pages.every(({ items }) => items === null),
    cursors: open,
    bare,
  };
}

/** One live search for a word, in each scope that has sources: files what came back. */
const liveSearch = (jfox: Jfox, call: InnerCall, word: string, limit: number, outcomes: Outcome[], session?: string) =>
  readListings(jfox, wordListings({ jfox, call, outcomes, session }, [word], limit));

/** Of several names of one person or genre, only the first. */
function firstOfEach(jfox: Jfox, kind: NameKind, names: readonly string[]): string[] {
  const keys = names.map((name) => jfox.entities.keyOf(kind, name));
  return names.filter((_, index) => keys.indexOf(keys[index]!) === index);
}

/** The codes a studio's titles begin with, by whichever of its names has them. */
const studioPrefixes = (jfox: Jfox, studio: string): readonly string[] =>
  jfox.entities.namesOf('studio', studio).map((name) => studioSearchPrefixes(name)).find((prefixes) => prefixes?.length) ?? [];

/** What to search the sources for to find somebody or something: up to three names, the same whichever of them is given. */
function searchWords(jfox: Jfox, kind: NameKind, value: string): string[] {
  const concept = kind === 'genre' ? genreConcept(value) : null;
  // The titles of a studio are found by their codes.
  const prefixes = kind === 'studio' ? studioPrefixes(jfox, value) : [];
  const words = concept
    ? [genreLabel(concept, 'zh-CN'), genreLabel(concept, 'en')]
    : prefixes.length
      ? prefixes
      : tellingNames(kind, jfox.entities.namesOf(kind, value));
  const usable = [...new Set(words)].flatMap((word) => (word && word.length <= 256 ? [word] : []));
  return usable.length ? usable.slice(0, 3) : [value];
}

/** The most calls a bootstrap makes: a search in both scopes and three details. */
const BOOTSTRAP_CALLS = 5;

/**
 * Finds the pages sources keep of somebody never met before: one small search for their
 * names, then the details of up to 3 works across distinct sources. Once for all names.
 */
async function bootstrapEntityTargets(live: Live, kind: EntityKind, value: string, sources: readonly SourceInfo[], deadline: number): Promise<void> {
  const { jfox, call, session } = live;
  const probed = () => nameKey(kind, jfox.entities.keyOf(kind, value));
  const at = probed();
  if (jfox.now() - (jfox.entityProbeAt.get(at) ?? -Infinity) < WORD_TTL_MS) return;
  jfox.entityProbeAt.set(at, jfox.now());
  const probe = await until(readListings(jfox, wordListings(live, searchWords(jfox, kind, value), 12)), Math.min(deadline, jfox.now() + 8_000), jfox.now);
  if (!probe?.hits.length) return;

  const eligibleSources = new Map(sources.filter((source) => source.capabilities.has('detail')).map((source) => [source.key, source]));
  const hasName = nameFinder(kind, jfox.entities.namesOf(kind, value));
  const candidates = probe.hits.flatMap((id) => {
    const row = jfox.titles.resolve(id);
    if (!row) return [];
    const works = jfox.titles.works(id).filter((work) => work.role === 'video' && eligibleSources.has(work.source));
    const named = Object.values(jfox.titles.summary(row).name).some((name) => typeof name === 'string' && hasName(name));
    return [{ works, sources: new Set(works.map((work) => work.source)).size, named }];
  });
  // A title read at two sources tells that two names are one, so those that more sources have come first;
  // then those with the name in theirs, then upstream's order.
  candidates.sort((a, b) => b.sources - a.sources || Number(b.named) - Number(a.named));
  const picked = new Map<string, { work: WorkRef; source: SourceInfo }>();
  for (const work of candidates.slice(0, 4).flatMap(({ works }) => works)) {
    if (!picked.has(work.source) && picked.size < 3) picked.set(work.source, { work, source: eligibleSources.get(work.source)! });
  }
  await until(
    Promise.all(
      [...picked.values()].map(async ({ work, source }) => {
        try {
          const detail = await sourceCall(jfox, source, call('GET', '/api/v1/works/' + segment(work.source) + '/' + segment(work.workId)), session);
          if (!detail.ok) return;
          const absorbed = jfox.titles.absorb([detail.json], 2);
          if (absorbed[0]) jfox.entities.absorbWorkDetail(absorbed[0], source.key, detail.json);
        } catch {
          // Single detail failure never blocks remaining sources.
        }
      }),
    ),
    Math.min(deadline, jfox.now() + 6_000),
    jfox.now,
  );
  // More names may be known by now, and another key. A source that has recovered meanwhile is to be asked again.
  if (jfox.entityProbeAt.has(at)) jfox.entityProbeAt.set(probed(), jfox.now());
}

/** What R7 asks the sources for one of the things a request names. */
interface Lookup extends LiveSubject {
  /** In Jfox.words. */
  readonly key: string;
  readonly listings: readonly Listing[];
  /** Whether these are the pages of it; otherwise what a search for `words` finds. */
  readonly byPage: boolean;
  readonly words?: readonly string[];
  /** The titles found so far, the best first; undefined until a source has answered. */
  hits?: readonly string[];
  /** Undefined before the first page is read. */
  cursors?: ScopeCursors;
  readonly asked?: string;
  /** The sources whose page of it had nothing on it. */
  bare?: readonly string[];
}

/** The index as search reads it. */
function indexed(jfox: Jfox, rows: readonly Row[]): Indexed[] {
  const workStats = jfox.titles.workStats();
  const hotRanks = jfox.hotRankMap();
  return rows.map((row) => {
    const summary = jfox.titles.summary(row);
    const features = jfox.titles.features(row);
    const stat = workStats.get(summary.id);
    const hotRank = hotRanks.get(summary.id);
    return {
      id: summary.id,
      kind: summary.kind,
      code: summary.code,
      names: Object.values(summary.name).filter((name): name is string => typeof name === 'string'),
      cast: summary.cast,
      series: summary.series,
      studio: features.studio,
      director: features.director,
      genres: features.genres,
      releaseDate: summary.releaseDate,
      runtimeMinutes: summary.runtimeMinutes,
      subtitles: summary.subtitles,
      sourceCount: stat?.sourceCount ?? 1,
      seenAt: stat?.seenAt ?? null,
      ...(hotRank !== undefined ? { hotRank } : {}),
      summary,
    };
  });
}

function readStoredRelated(jfox: Jfox, parentTitleId: string, session: string): Array<{ source: SourceInfo; presented: unknown }> {
  let catalog: { persistWork?: (src: string, input: unknown) => unknown; presentWork?: (work: unknown, sid: string) => unknown; work?: (src: string, wid: string) => unknown } | undefined;
  try {
    catalog = jfox.core.catalog as unknown as typeof catalog;
  } catch {
    return [];
  }
  if (!catalog?.persistWork || !catalog?.presentWork || !catalog?.work) return [];
  const sources = jfox.sources();
  const out: Array<{ source: SourceInfo; presented: unknown }> = [];
  for (const work of jfox.titles.works(parentTitleId)) {
    if (work.role !== 'video') continue;
    const source = sources.get(work.source);
    if (!source?.enabled || !source.liveAction || (!jfox.capabilities.browserSources && source.browserMode)) continue;
    let storedWork: Record<string, unknown> | undefined;
    try {
      storedWork = catalog.work(work.source, work.workId) as Record<string, unknown> | undefined;
    } catch {
      continue;
    }
    if (!storedWork || !Array.isArray(storedWork.related) || storedWork.related.length === 0) continue;
    for (const rawItem of storedWork.related) {
      if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) continue;
      try {
        const persisted = catalog.persistWork(source.key, rawItem);
        out.push({ source, presented: catalog.presentWork(persisted, session) });
      } catch {
        // Ignore malformed related item without failing parent detail.
      }
    }
  }
  return out;
}

function collectRelatedSummaries(jfox: Jfox, parentTitleId: string, session: string): TitleSummary[] {
  const seen = new Set<string>([parentTitleId]);
  const out: TitleSummary[] = [];
  for (const { source, presented } of readStoredRelated(jfox, parentTitleId, session)) {
    const summary = jfox.titles.previewSummary(presented, source);
    if (!summary || seen.has(summary.id)) continue;
    seen.add(summary.id);
    out.push(summary);
  }
  return out;
}

function absorbStoredRelated(jfox: Jfox, parentTitleId: string, session: string): string[] {
  const items = readStoredRelated(jfox, parentTitleId, session).map((entry) => entry.presented);
  if (!items.length) return [];
  const seen = new Set<string>([parentTitleId]);
  const ids: string[] = [];
  for (const id of jfox.titles.absorb(items, 1)) {
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

/** Loads a detail (a source call) and the stills it brought (content), for R6 and R11. */
export async function loadDetail(jfox: Jfox, call: InnerCall, session: string, work: WorkRef, source: SourceInfo): Promise<boolean> {
  const address = '/api/v1/works/' + segment(work.source) + '/' + segment(work.workId);
  const detail = await sourceCall(jfox, source, call('GET', address), session);
  if (!detail.ok) return false;
  const absorbed = jfox.titles.absorb([detail.json], 2);
  if (absorbed[0]) jfox.entities.absorbWorkDetail(absorbed[0], source.key, detail.json);
  const content = await call('GET', address + '/content');
  if (content.status === 200) storeContent(jfox, session, work, content.json);
  return true;
}

/** Keeps a `content` answer for the session (R11) and the still count for the index. */
export function storeContent(jfox: Jfox, session: string, work: { source: string; workId: string }, answer: unknown): { images: string[]; thumbnails: string[] } {
  const urls = (items: unknown) => list(items).map((item) => record(record(item).mediaAuthorization).directUrl).filter((url): url is string => typeof url === 'string' && url.startsWith('/api/v1/media/direct/'));
  const images = urls(record(answer).images);
  const thumbnails = urls(record(answer).thumbnails);
  jfox.sessions.of(session).contents.set(contentKey(work.source, work.workId), { at: jfox.now(), source: work.source, images, thumbnails });
  const count = images.length || thumbnails.length;
  if (count) jfox.titles.setStills(work.source, work.workId, count);
  return { images, thumbnails };
}

/** R6: the works whose detail is due (spec M8 3.7): the first metadata work and the first two video works whose sources declare a detail. */
function detailsDue(jfox: Jfox, titleId: string): Array<{ work: WorkRef; source: SourceInfo }> {
  const sources = jfox.sources();
  const usable = (work: WorkRef, capability: string) => {
    const source = sources.get(work.source);
    return source && source.enabled && (jfox.capabilities.browserSources || !source.browserMode) && source.capabilities.has(capability) ? source : undefined;
  };
  const due: Array<{ work: WorkRef; source: SourceInfo }> = [];
  const works = jfox.titles.works(titleId);
  const metadata = works.flatMap((work) => {
    const source = work.role === 'metadata' ? usable(work, 'metadataDetail') : undefined;
    return source ? [{ work, source }] : [];
  })[0];
  if (metadata && jfox.titles.detailDue(metadata.work)) due.push(metadata);
  const videos = works.flatMap((work) => {
    const source = work.role === 'video' ? usable(work, 'detail') : undefined;
    return source ? [{ work, source }] : [];
  });
  const seenVideoSources = new Set<string>();
  const distinctVideos: Array<{ work: WorkRef; source: SourceInfo }> = [];
  for (const entry of videos) {
    if (seenVideoSources.has(entry.work.source)) continue;
    seenVideoSources.add(entry.work.source);
    distinctVideos.push(entry);
    if (distinctVideos.length >= 3) break;
  }
  for (const video of distinctVideos) if (jfox.titles.detailDue(video.work)) due.push(video);
  return due;
}

export function registerCatalogRoutes(app: FastifyInstance, hooks: ShellHooks, jfox: Jfox): void {
  const base = '/api/v1/jfox';
  const any = { audience: 'any' } as const;
  const noStore = (reply: FastifyReply) => reply.header('cache-control', 'no-store');

  // R1
  hooks.route(app, 'GET', base + '/catalog', async (request, reply): Promise<CatalogResponse> => {
    noStore(reply);
    return {
      kinds: CATALOG.kinds,
      client: hooks.deviceOf(request) === null ? 'computer' : 'device',
      capabilities: {
        browserSources: jfox.capabilities.browserSources,
        verificationWindow: jfox.capabilities.verificationWindow,
        subtitles: jfox.capabilities.subtitles,
        // No central library to download from yet: ours holds what was imported on this device.
        subtitleSync: false,
        phoneAccess: true,
      },
    };
  }, any);

  // R2
  hooks.route(app, 'GET', base + '/catalog/features', async (request, reply): Promise<FeaturesResponse> => {
    const given = query(request);
    const kind = kindOf(given.kind);
    const since = sinceOf(given.since);
    noStore(reply);
    const revision = jfox.titles.revision;
    if (since === revision) return { revision, kind, mode: 'unchanged' };
    if (since === undefined || since < jfox.titles.changesFrom || since > revision) {
      return { revision, kind, mode: 'full', titles: jfox.titles.pool(kind).map((row) => jfox.titles.features(row)) };
    }
    const upserted = [];
    const removed = [];
    for (const id of jfox.titles.changedSince(since)) {
      const row = jfox.titles.byId(id);
      if (row && jfox.titles.inPoolNow(row, kind)) upserted.push(jfox.titles.features(row));
      else removed.push(id);
    }
    return { revision, kind, mode: 'changes', upserted, removed };
  }, any);

  // R3
  hooks.route(app, 'GET', base + '/catalog/vocabulary', async (request, reply): Promise<VocabularyResponse> => {
    const given = query(request);
    const kind = kindOf(given.kind);
    const since = sinceOf(given.since);
    noStore(reply);
    // Names are learnt, and joined, without a title changing.
    const revision = jfox.titles.revision + jfox.entities.revision + jfox.entities.size;
    if (since === revision) return { revision, unchanged: true };
    const pool = jfox.titles.pool(kind).map((row) => ({ code: row.code, ...jfox.titles.features(row) }));
    // Every name and not one for each: a request may use any of them, and the answer is the same in every language.
    const named = (kind: EntityKind, labels: ReadonlyArray<string | null>) =>
      sortedUnique([...labels.flatMap((label) => (label ? nameParts(kind, label) : [])), ...jfox.entities.knownNames(kind)]);
    return {
      revision,
      unchanged: false,
      people: named('person', pool.flatMap((title) => title.cast)),
      series: named('series', pool.map((title) => title.series)),
      directors: named('director', pool.map((title) => title.director)),
      studios: named('studio', pool.map((title) => title.studio)),
      genres: sortedUnique(sortedUnique(pool.flatMap((title) => title.genres)).flatMap((genre) => [genre, ...jfox.entities.namesOf('genre', genre)])),
      codeLabels: sortedUnique(pool.flatMap((title) => (typeof title.code === 'string' ? [parseCode(title.code)?.code?.label ?? ''] : [])).filter(Boolean)),
      kinds: CATALOG.kinds,
    };
  }, any);

  // R3b: filter facets for Find (live dynamic categories, makers, popular actors + local metadata, years).
  hooks.route(app, 'GET', base + '/catalog/facets', async (request, reply): Promise<FacetsResponse> => {
    const reqLang = localeKey(request.headers['x-jfox-locale']);
    await jfox.syncLocale(reqLang);
    const given = query(request);
    const kind = kindOf(given.kind);
    const call = hooks.inner(app, request, reply, { budget: 12 });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);

    const deadline = jfox.now() + 12_000;
    const [liveCategories, liveMakers, liveActors] = await Promise.all([
      until(loadLiveCategories(jfox, call, session, reqLang), deadline, jfox.now).then((res) => res ?? []),
      kind === 'live-action'
        ? until(loadLiveSearchFilter(jfox, call, 'maker', reqLang, session), deadline, jfox.now).then((res) => res ?? [])
        : Promise.resolve([]),
      kind === 'live-action'
        ? until(loadLiveSearchFilter(jfox, call, 'actor', reqLang, session), deadline, jfox.now).then((res) => res ?? [])
        : Promise.resolve([]),
    ]);

    const pool = jfox.titles.pool(kind).map((row) => jfox.titles.features(row));
    const { entities } = jfox;
    const categories = categoryOptions(jfox, liveCategories, sortedUnique(pool.flatMap((title) => title.genres)), reqLang);
    const studios = eachOnce(
      jfox,
      'studio',
      [...(kind === 'live-action' ? KNOWN_STUDIOS : []), ...liveMakers, ...pool.flatMap((title) => title.studio ?? []), ...entities.knownNames('studio')],
      reqLang,
    );
    const people = eachOnce(jfox, 'person', [...liveActors, ...pool.flatMap((title) => title.cast), ...entities.knownNames('person')], reqLang);
    const series = eachOnce(jfox, 'series', [...pool.flatMap((title) => title.series ?? []), ...entities.knownNames('series')], reqLang, MAX_SERIES_NAME);
    const directors = eachOnce(jfox, 'director', [...pool.flatMap((title) => title.director ?? []), ...entities.knownNames('director')], reqLang);
    const yearSet = new Set<number>();
    for (const { releaseDate } of pool) {
      if (releaseDate && /^\d{4}/.test(releaseDate)) yearSet.add(Number(releaseDate.slice(0, 4)));
    }
    const years = [...yearSet].sort((a, b) => b - a);
    return {
      categories,
      studios,
      people,
      series,
      directors,
      years,
    };
  }, any);

  // R3c: live facet value search for Find FilterBar (studio / person).
  hooks.route(app, 'GET', base + '/catalog/facets/search', async (request, reply): Promise<FacetSearchResponse> => {
    const reqLang = localeKey(request.headers['x-jfox-locale']);
    await jfox.syncLocale(reqLang);
    const given = query(request);
    const kind = kindOf(given.kind);
    const facet = given.facet;
    if (facet !== 'studio' && facet !== 'person') throw badRequest('facet must be studio or person');
    const q = typeof given.q === 'string' ? given.q.trim() : '';
    if (!q || q.length > 128) throw badRequest('q must be 1 to 128 characters');
    const call = hooks.inner(app, request, reply, { budget: 6 });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);

    const live =
      kind === 'live-action'
        ? (await until(loadLiveSearchFilter(jfox, call, facet === 'studio' ? 'maker' : 'actor', reqLang, session, q), jfox.now() + 8_000, jfox.now)) ?? []
        : [];
    // After the sources have answered: what they call somebody is known by then.
    const pool = jfox.titles.pool(kind).map((row) => jfox.titles.features(row));
    const local =
      facet === 'studio'
        ? [...(kind === 'live-action' ? KNOWN_STUDIOS : []), ...(jfox.makerCache?.items ?? []), ...pool.flatMap((title) => title.studio ?? [])]
        : [...(jfox.actorFacetCache?.items ?? []), ...pool.flatMap((title) => title.cast)];
    const wanted = [...new Set([...local, ...jfox.entities.knownNames(facet)])].filter(hasInName(jfox, facet, q));
    const items = eachOnce(jfox, facet, [...wanted, ...live], reqLang).slice(0, 60);
    return { items };
  }, any);

  // R3d: paginated AV actress directory backed by ranking boards (with local fallback).
  hooks.route(app, 'GET', base + '/actresses', async (request, reply): Promise<ActressListPage> => {
    const reqLang = localeKey(request.headers['x-jfox-locale']);
    await jfox.syncLocale(reqLang);
    const given = query(request);
    const q = typeof given.q === 'string' ? given.q.trim() : '';
    if (q.length > 128) throw badRequest('q is too long');
    const rawSort = given.sort;
    if (rawSort !== undefined && rawSort !== 'popular' && rawSort !== 'count') throw badRequest('sort must be popular or count');
    const sort: ActressSort = rawSort === 'count' ? 'count' : 'popular';
    const rawCursor = given.cursor;
    if (rawCursor !== undefined && (typeof rawCursor !== 'string' || !rawCursor || rawCursor.length > 128)) {
      throw badRequest('cursor is invalid');
    }
    const rawLimit = given.limit !== undefined ? Number(given.limit) : 24;
    if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 60) throw badRequest('limit must be 1 to 60');
    const limit = rawLimit;
    const call = hooks.inner(app, request, reply, { budget: 2 * ACTRESS_CALLS });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);

    const eligibleSources = [...jfox.sources().values()]
      .filter((source) => source.enabled && source.role === 'video' && source.liveAction && (jfox.capabilities.browserSources || !source.browserMode) && actressBoardOf(source) !== null)
      .sort(
        (a, b) =>
          Number(sourceSupportsLanguage(b)) - Number(sourceSupportsLanguage(a)) ||
          Number(isSourceHealthy(jfox, b.key)) - Number(isSourceHealthy(jfox, a.key)),
      );

    // Fallback: no enabled source exposes an actress ranking board.
    if (!eligibleSources.length) {
      const offset = rawCursor && /^\d+$/.test(rawCursor) ? Number(rawCursor) : 0;
      const people = localPeople(jfox, q, sort, reqLang);
      const slice = people.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const hasMore = nextOffset < people.length;
      return {
        items: slice.map(({ name, titles }) => ({
          name,
          avatarUrl: null,
          ...(titles > 0 ? { workCount: titles } : {}),
        })),
        ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
        hasMore,
      };
    }

    let cursorSources: ActressCursorSource[];
    let listed: readonly ListedPerson[] = [];
    if (rawCursor) {
      const held = jfox.actressCursors.get(rawCursor);
      if (!held || held.expiresAt <= jfox.now()) {
        if (held) jfox.actressCursors.delete(rawCursor);
        return { items: [], hasMore: false };
      }
      listed = held.listed;
      cursorSources = held.sources.map((src) => ({ ...src }));
    } else {
      cursorSources = eligibleSources.slice(0, 2).map((source) => ({
        source: source.key,
        board: actressBoardOf(source)!,
        sort,
        ...(q ? { q } : {}),
        done: false,
      }));
    }

    const activeSources = cursorSources.filter((src) => !src.done);
    const outcomes: Outcome[] = [];
    const installed = [...jfox.sources().values()];
    const seen = jfox.personRowsOf(session);
    const merge = (answers: Parameters<typeof mergeActressRankingAnswers>[0], before = listed) =>
      mergeActressRankingAnswers(answers, jfox.entities, installed, reqLang, sort, before, seen);
    const answers = await Promise.all(
      activeSources.map(async (srcState) => {
        const source = jfox.sources().get(srcState.source);
        if (!source?.enabled) {
          srcState.done = true;
          return null;
        }
        const optionsObj: Record<string, string> = {};
        if (srcState.sort === 'count') optionsObj.sort = 'count';
        else optionsObj.sort = source.key === 'av123' ? 'views' : 'popular';
        if (srcState.q) optionsObj.q = srcState.q;
        let reread = false;
        for (let calls = 0; calls < ACTRESS_CALLS; calls++) {
          const qs = new URLSearchParams({
            source: source.key,
            board: srcState.board,
            options: JSON.stringify(optionsObj),
            limit: String(limit),
            ...(srcState.upstreamCursor ? { cursor: srcState.upstreamCursor } : {}),
          });
          try {
            const response = await call('GET', '/api/v1/rankings?' + qs.toString());
            if (cursorLost(srcState.upstreamCursor, response)) {
              // From the first page again, past everyone who was shown (`listed`).
              srcState.upstreamCursor = undefined;
              reread = true;
              continue;
            }
            const res = await sourceCall(jfox, source, Promise.resolve(response), session);
            if (!res.ok) {
              outcomes.push(res.outcome);
              break;
            }
            const page = record(res.json.page);
            const next = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined;
            srcState.upstreamCursor = next;
            srcState.done = !next;
            const items = list(res.json.items);
            const answer = { sourceKey: source.key, items };
            if (!reread || !next || merge([answer]).items.length > 0) return answer;
          } catch {
            outcomes.push({ kind: 'problem', problem: 'unreachable' });
            break;
          }
        }
        // One that has a next page can still give it later; one that never answered is left out.
        srcState.done = !srcState.upstreamCursor;
        return null;
      }),
    );
    // A page nobody could read is a failure to see to or to try again: not an empty list, nor the end of one.
    if (outcomes.length > 0 && answers.every((answer) => answer === null)) throw nothingSucceeded(outcomes);

    let page = merge(answers);
    let hasMore = cursorSources.some((src) => !src.done && Boolean(src.upstreamCursor));
    const typed = cursorSources[0]?.q;
    if (!hasMore && typed) {
      // A source finds people by the names it uses itself. Who is known here by another one that has the text comes after its last page.
      const shown = new Set(page.listed.flatMap(({ rows }) => rows.map((row) => jfox.entities.keyOf('person', row.name))));
      const others = localPeople(jfox, typed, sort, reqLang).filter((person) => !shown.has(person.key));
      const rest = merge([{ sourceKey: '', items: others.slice(0, limit) }], page.listed);
      page = { items: [...page.items, ...rest.items], listed: rest.listed };
      hasMore = others.length > limit;
    }
    const nextCursor = hasMore
      ? jfox.rememberActressCursor({
          listed: page.listed,
          sources: cursorSources,
          expiresAt: jfox.now() + CURSOR_TTL_MS,
        })
      : undefined;
    return {
      items: page.items,
      ...(nextCursor ? { nextCursor } : {}),
      hasMore,
    };
  }, any);

  // R3e: the names that belong together, for the UI to compare names and choose one to show; the same in every language.
  hooks.route(app, 'GET', base + '/catalog/names', async (request, reply): Promise<NamesResponse> => {
    const since = sinceOf(query(request).since);
    noStore(reply);
    const { revision } = jfox.entities;
    return since === revision ? { revision, unchanged: true } : { revision, unchanged: false, groups: jfox.entities.groups() };
  }, any);

  /** The inner calls of one request, counted: one beyond the budget would fail the whole request. */
  const countedCalls = (request: FastifyRequest, reply: FastifyReply, budget: number) => {
    const inner = hooks.inner(app, request, reply, { budget });
    let left = budget;
    const call: InnerCall = (...given) => {
      left -= 1;
      return inner(...given);
    };
    return { call, left: () => left };
  };

  // R4: empty when upstream's discovery fails; health only from that failure (feedsFailed).
  // Supports optional `feed` (channel), `category`, and `cursor` continuation.
  hooks.route(app, 'GET', base + '/home', async (request, reply): Promise<HomeResponse> => {
    await jfox.syncLocale(request.headers['x-jfox-locale']);
    const given = query(request);
    const kind = kindOf(given.kind);
    const rawCursor = given.cursor;
    if (rawCursor !== undefined && (typeof rawCursor !== 'string' || !rawCursor || rawCursor.length > 128)) {
      throw badRequest('cursor is invalid');
    }
    const rawFeed = given.feed;
    if (rawFeed !== undefined && (typeof rawFeed !== 'string' || !rawFeed || rawFeed.length > 64)) {
      throw badRequest('feed is invalid');
    }
    const rawCategory = given.category;
    if (rawCategory !== undefined && (typeof rawCategory !== 'string' || !rawCategory || rawCategory.length > 256)) {
      throw badRequest('category is invalid');
    }
    const plain = rawCursor === undefined && rawFeed === undefined && rawCategory === undefined;
    const session = hooks.sessionOf(request, reply);
    const live: CountedLive = { jfox, outcomes: [], session, ...countedCalls(request, reply, plain ? 1 : HOME_CALLS) };
    noStore(reply);

    if (rawCursor !== undefined) {
      const state = jfox.homeCursors.get(rawCursor);
      if (!state || state.kind !== kind || state.expiresAt <= jfox.now()) {
        if (state) jfox.homeCursors.delete(rawCursor);
        return { latest: [], chart: [] };
      }
      state.expiresAt = jfox.now() + CURSOR_TTL_MS;
      const latest = await moreOfHome(live, state, HOME_BATCH);
      if (latest.length === 0 && live.outcomes.length > 0) throw nothingSucceeded(live.outcomes);
      if (goesOn(state)) return { latest, chart: [], nextCursor: rawCursor };
      jfox.homeCursors.delete(rawCursor);
      return { latest, chart: [] };
    }

    const feeds = availableHomeFeeds(jfox, kind);
    const begun = (sources: HomeCursorSource[], buffered: string[]): HomeCursorEntry => ({ kind, seen: new Set(), buffered, sources, expiresAt: jfox.now() + CURSOR_TTL_MS });
    const first = (state: HomeCursorEntry, latest: TitleSummary[]): HomeResponse => ({
      latest,
      chart: [],
      ...(goesOn(state) ? { nextCursor: jfox.rememberHomeCursor(state) } : {}),
      ...(feeds.length > 1 ? { feeds } : {}),
    });
    /** The first titles of these pages; without any, of those already known. */
    const read = async (pages: HomeCursorSource[], known: string[] = []): Promise<HomeResponse> => {
      const state = begun(pages, known);
      // A source that fails at its first page is left out of the list.
      for (const from of pages) from.page = readHomePage(live, state, from).then((page) => (page.outcome ? { ids: [], done: true } : page));
      return first(state, await moreOfHome(live, state, HOME_LIMIT));
    };

    if (rawCategory !== undefined) {
      // A genre in the list of genres does not wait for a newer list, however old this one is.
      if (!genrePages(jfox, rawCategory).length) {
        await until(loadLiveCategories(jfox, live.call, session, localeKey(request.headers['x-jfox-locale'])), jfox.now() + 12_000, jfox.now);
      }
      const pages = genrePages(jfox, rawCategory, Infinity);
      if (pages.length) return read(pages.map(({ source, feed, filterKey, value, label }) => ({ source, feed, filters: { [filterKey]: value }, noteLabel: label, done: false })));
      const genreOf = (label: string) => jfox.entities.keyOf('genre', label);
      const wanted = genreOf(rawCategory);
      const known = jfox.titles.pool(kind).filter((row) => jfox.titles.features(row).genres.some((genre) => genreOf(genre) === wanted));
      return read([], known.map((row) => String(row.id)));
    }
    if (rawFeed !== undefined) {
      const sources = videoSources(jfox, kind).filter((source) => source.feeds.includes(rawFeed));
      return read(sources.map(({ key }) => ({ source: key, feed: rawFeed, done: false })));
    }

    const answer = await live.call('GET', '/api/v1/discovery?limit=' + HOME_LIMIT);
    if (answer.status !== 200) {
      feedsFailed(jfox, answer);
      return { latest: [], chart: [] };
    }
    const shelves = list(record(answer.json).shelves).map(record);
    const found = jfox.titles.absorb(shelves.flatMap((shelf) => list(shelf.items)), 1).filter((id) => jfox.titles.resolve(id)?.kind === kind);
    if (!found.length) return { latest: [], chart: [] };
    const installed = jfox.sources();
    const sources = new Map<string, HomeCursorSource>();
    for (const shelf of shelves) {
      if (shelf.hasNext !== true || typeof shelf.source !== 'string' || sources.has(shelf.source)) continue;
      const info = installed.get(shelf.source);
      if (!info || !info.enabled || (kind === 'live-action' && !info.liveAction)) continue;
      sources.set(shelf.source, { source: shelf.source, feed: typeof shelf.feedKey === 'string' && shelf.feedKey ? shelf.feedKey : undefined, done: false });
    }
    const state = begun([...sources.values()], found);
    return first(state, fromStore(jfox, state, HOME_LIMIT));
  }, any);

  // R4b: curated discovery shelves for Home (consensus Today's Top 5, merged multi-source feeds, categories, producers).
  hooks.route(app, 'GET', base + '/home/shelves', async (request, reply): Promise<HomeShelvesResponse> => {
    const rawLocale = request.headers['x-jfox-locale'];
    const reqLang: 'cn' | 'en' | 'ja' = rawLocale === 'en' ? 'en' : rawLocale === 'es' ? 'ja' : 'cn';
    await jfox.syncLocale(rawLocale);
    const given = query(request);
    const kind = kindOf(given.kind);
    const rawSource = given.source === undefined ? undefined : textParam(given.source, 'source', 100);
    const call = hooks.inner(app, request, reply, { budget: 24 });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);

    const eligible = videoSources(jfox, kind).filter((source) => !rawSource || source.key === rawSource);
    if (!eligible.length) return { todayHot: [], shelves: [], studios: [] };

    const cacheKey = kind + ':' + (rawSource ?? 'all') + ':' + reqLang;
    const fp = fingerprint(eligible);
    const cached = jfox.homeShelvesCache.get(cacheKey);
    if (cached && cached.fingerprint === fp && jfox.now() - cached.at < WORD_TTL_MS) {
      return materializeHomeShelves(jfox, kind, cached, popularStudios(jfox, kind, eligible, localeKey(rawLocale), 10));
    }

    const deadline = jfox.now() + 20_000;
    const summarize = (rawItems: unknown[], limit: number, noteLabel?: string): TitleSummary[] => {
      const seen = new Set<string>();
      const out: TitleSummary[] = [];
      for (const titleId of jfox.titles.absorb(rawItems, 1)) {
        if (seen.has(titleId)) continue;
        if (noteLabel) jfox.titles.noteEditions(titleId, [noteLabel]);
        const row = jfox.titles.resolve(titleId);
        if (!row || row.kind !== kind) continue;
        seen.add(titleId);
        out.push(jfox.titles.summary(row));
        if (out.length >= limit) break;
      }
      return out;
    };

    interface LaneResult {
      readonly id: string;
      readonly title: string;
      readonly kind: 'feed' | 'category';
      readonly key: string;
      readonly titles: readonly TitleSummary[];
      readonly noteLabel?: string;
      readonly sources?: readonly HomeCursorSource[];
      readonly source?: string;
      readonly feed?: string;
      readonly filters?: Readonly<Record<string, unknown>>;
      readonly upstreamCursor?: string;
    }

    const fetchMergedFeedLane = async (
      laneId: string,
      laneTitle: string,
      feedKey: string,
      laneKey: string,
      noteLabel?: string,
    ): Promise<LaneResult | null> => {
      const laneSources = eligible.filter((source) => source.feeds.includes(feedKey)).slice(0, 4);
      if (!laneSources.length) return null;
      const perSource: TitleSummary[][] = laneSources.map(() => []);
      const cursorSources: HomeCursorSource[][] = laneSources.map(() => []);
      await Promise.all(
        laneSources.map(async (source, idx) => {
          try {
            const page = await sourceCall(
              jfox,
              source,
              call('GET', '/api/v1/works?' + new URLSearchParams({ source: source.key, feed: feedKey, limit: String(HOME_LIMIT) }).toString()),
              session,
            );
            if (!page.ok) return;
            perSource[idx] = summarize(list(page.json.items), HOME_LIMIT, noteLabel);
            const nextUp = record(page.json.page).nextCursor;
            if (typeof nextUp === 'string' && nextUp) {
              cursorSources[idx] = [{ source: source.key, feed: feedKey, ...(noteLabel ? { noteLabel } : {}), upstreamCursor: nextUp, done: false }];
            }
          } catch {
            // One failing source never blocks merged shelves.
          }
        }),
      );
      const merged = interleaveTitleLists(perSource);
      if (!merged.length) return null;
      return {
        id: laneId,
        title: laneTitle,
        kind: 'feed',
        key: laneKey,
        titles: merged,
        ...(noteLabel ? { noteLabel } : {}),
        sources: cursorSources.flat(),
      };
    };

    const hotSources = eligible.filter((source) => source.feeds.includes('today-hot')).slice(0, 4);
    const todayHotLists: TitleSummary[][] = hotSources.map(() => []);
    const hotTask = async (): Promise<void> => {
      if (!hotSources.length) return;
      await Promise.all(
        hotSources.map(async (source, idx) => {
          try {
            const page = await sourceCall(
              jfox,
              source,
              call('GET', '/api/v1/works?' + new URLSearchParams({ source: source.key, feed: 'today-hot', limit: '12' }).toString()),
              session,
            );
            if (page.ok) {
              const items = summarize(list(page.json.items), 12);
              todayHotLists[idx] = items;
              if (items.length > 0) {
                jfox.recordHotFeed(source.key, 'today-hot', items.map((item) => item.id));
                jfox.hotWarmedAt = jfox.now();
              }
            }
          } catch {
            // Ignore single-source failure.
          }
        }),
      );
    };

    const feedSpecs: Array<{ id: string; title: string; feedKey: string; key: string; noteLabel?: string }> =
      eligible.length >= 2
        ? [
            { id: 'feed:new', title: '最近更新', feedKey: 'new', key: 'new' },
            { id: 'feed:chinese', title: '中文字幕', feedKey: 'chinese', key: 'chinese', noteLabel: '中文字幕' },
            { id: 'feed:release', title: '最新上市', feedKey: 'release', key: 'release' },
            { id: 'feed:uncensored', title: '无码精选', feedKey: 'uncensored', key: 'uncensored', noteLabel: '无码' },
          ]
        : [
            { id: 'feed:new', title: '最近更新', feedKey: 'new', key: 'new' },
            { id: 'feed:chinese', title: '中文字幕', feedKey: 'chinese', key: 'chinese', noteLabel: '中文字幕' },
            { id: 'feed:release', title: '最新上市', feedKey: 'release', key: 'release' },
            { id: 'feed:recommended', title: '站内推荐', feedKey: 'recommended', key: 'recommended' },
            { id: 'feed:uncensored', title: '无码精选', feedKey: 'uncensored', key: 'uncensored', noteLabel: '无码' },
          ];
    const activeFeedSpecs = feedSpecs.filter((spec) => eligible.some((source) => source.feeds.includes(spec.feedKey)));
    // The genres a feed already has a shelf for, whatever a category calls them.
    const genreOf = (label: string) => jfox.entities.keyOf('genre', label);
    const covered = new Set<string>();
    if (activeFeedSpecs.some((spec) => spec.feedKey === 'chinese')) covered.add(genreOf('中文字幕'));
    if (activeFeedSpecs.some((spec) => spec.feedKey === 'uncensored')) {
      for (const label of ['无码', '无码流出', '无码精选', 'モザイク破壊']) covered.add(genreOf(label));
    }

    const catLimit = eligible.length >= 2 ? 2 : activeFeedSpecs.length <= 1 ? 4 : 2;
    const feedLaneResults = new Map<string, LaneResult>();
    const categoryLanes = new Map<string, LaneResult>();

    const eligibleKeys = new Set(eligible.map((source) => source.key));
    const [liveCats] = await Promise.all([
      until(loadLiveCategories(jfox, call, session, localeKey(rawLocale)), deadline, jfox.now),
      until(hotTask(), deadline, jfox.now),
      until(
        inBatches(activeFeedSpecs, 3, async (spec) => {
          const lane = await fetchMergedFeedLane(spec.id, spec.title, spec.feedKey, spec.key, spec.noteLabel);
          if (lane) feedLaneResults.set(spec.id, lane);
        }),
        deadline,
        jfox.now,
      ),
    ]);

    const supportsLanguage = (sourceKey: string) => {
      const settings = eligible.find((source) => source.key === sourceKey)?.manifest.settings;
      return Array.isArray(settings) && settings.some((spec) => spec && typeof spec === 'object' && (spec as { key?: unknown }).key === 'language');
    };
    const isHealthy = (sourceKey: string) => {
      const h = jfox.health.get(sourceKey)?.health;
      return h !== 'error' && h !== 'needs-verification';
    };
    const rawCatList = [...(liveCats ?? [])];
    if (reqLang === 'en' || reqLang === 'ja') {
      rawCatList.sort(
        (a, b) =>
          Number(supportsLanguage(b.source)) - Number(supportsLanguage(a.source)) ||
          Number(isHealthy(b.source)) - Number(isHealthy(a.source)),
      );
    }
    const dedupedCats: LiveCategoryTarget[] = [];
    for (const item of rawCatList) {
      if (!eligibleKeys.has(item.source)) continue;
      const genre = genreOf(item.label);
      if (covered.has(genre)) continue;
      covered.add(genre);
      dedupedCats.push(item);
      if (dedupedCats.length >= catLimit) break;
    }

    if (dedupedCats.length > 0 && jfox.now() < deadline) {
      await until(
        inBatches(dedupedCats, 2, async (target) => {
          const sourceInfo = eligible.find((source) => source.key === target.source);
          if (!sourceInfo) return;
          try {
            const filters = { [target.filterKey]: target.value };
            const qs = new URLSearchParams({
              source: target.source,
              feed: target.feed,
              filters: JSON.stringify(filters),
              limit: String(HOME_LIMIT),
            });
            const page = await sourceCall(jfox, sourceInfo, call('GET', '/api/v1/works?' + qs.toString()), session);
            if (!page.ok) return;
            const nextUp = record(page.json.page).nextCursor;
            categoryLanes.set(target.label, {
              id: 'cat:' + target.label,
              title: genreLabelIn(jfox, target.label, localeKey(rawLocale)),
              kind: 'category',
              key: target.label,
              titles: summarize(list(page.json.items), HOME_LIMIT, target.label),
              noteLabel: target.label,
              source: target.source,
              feed: target.feed,
              filters,
              ...(typeof nextUp === 'string' && nextUp ? { upstreamCursor: nextUp } : {}),
            });
          } catch {
            // One failing category never fails the whole Home response.
          }
        }),
        deadline,
        jfox.now,
      );
    }

    const todayHot = mergeTodayHot(todayHotLists, 6);
    const orderedLanes: LaneResult[] = [];
    for (const spec of activeFeedSpecs) {
      const lane = feedLaneResults.get(spec.id);
      if (lane) orderedLanes.push(lane);
    }
    for (const target of dedupedCats) {
      const lane = categoryLanes.get(target.label);
      if (lane) orderedLanes.push(lane);
    }

    const globalSeen = new Set<string>(todayHot.map((item) => item.id));
    const cachedShelves: CachedHomeShelf[] = [];
    for (const lane of orderedLanes) {
      const deduped = lane.titles.filter((item) => !globalSeen.has(item.id));
      const initial = deduped.slice(0, 12);
      if (initial.length === 0) continue;
      for (const item of initial) globalSeen.add(item.id);
      const buffered = deduped.slice(12);
      cachedShelves.push({
        id: lane.id,
        title: lane.title,
        kind: lane.kind,
        key: lane.key,
        titles: initial,
        ...(buffered.length ? { buffered } : {}),
        ...(lane.noteLabel ? { noteLabel: lane.noteLabel } : {}),
        ...(lane.sources ? { sources: lane.sources } : {}),
        ...(lane.source ? { source: lane.source } : {}),
        ...(lane.feed ? { feed: lane.feed } : {}),
        ...(lane.filters ? { filters: lane.filters } : {}),
        ...(lane.upstreamCursor ? { upstreamCursor: lane.upstreamCursor } : {}),
      });
    }

    const entry: HomeShelvesCacheEntry = {
      at: jfox.now(),
      fingerprint: fp,
      todayHot,
      shelves: cachedShelves,
    };
    if (todayHot.length > 0 || cachedShelves.length > 0) {
      jfox.homeShelvesCache.set(cacheKey, entry);
    }
    return materializeHomeShelves(jfox, kind, entry, popularStudios(jfox, kind, eligible, localeKey(rawLocale), 10));
  }, any);

  // R5
  hooks.route(app, 'POST', base + '/titles/summaries', async (request, reply): Promise<SummariesResponse> => {
    const ids = body(request).ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > MAX_SUMMARY_IDS) throw badRequest('ids must hold 1 to ' + MAX_SUMMARY_IDS + ' ids');
    const titles = ids.map((id) => jfox.titles.resolve(textParam(id, 'id', 512))).filter((row): row is Row => row !== undefined);
    noStore(reply);
    return { titles: titles.map((row) => jfox.titles.summary(row)) };
  }, any);

  // R6
  hooks.route(app, 'GET', base + '/titles/:id', async (request, reply): Promise<TitleResponse> => {
    await jfox.syncLocale(request.headers['x-jfox-locale']);
    const id = textParam(params(request).id, 'id');
    const deadline = jfox.now() + jfox.deadlines.title;
    const call = hooks.inner(app, request, reply, { budget: 12 });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);
    let row = jfox.titles.resolve(id);
    // An unknown code, or a known one no installed source has (an orphan): ask the sources
    // for it, at most one call per scope.
    const key = row ? (typeof row.code === 'string' && !jfox.titles.hasWorks(String(row.id)) ? row.code : null) : id.startsWith('~') ? null : jfox.titles.keyOf(id);
    if (key) {
      const outcomes: Outcome[] = [];
      const lookup = await until(liveSearch(jfox, call, key, 5, outcomes, session), deadline, jfox.now);
      row = jfox.titles.resolve(key) ?? row;
      // Nothing is known of the code and no source answered for it (or in time): that is
      // the answer (spec M8 2.2), not "no such title".
      if (!row && (lookup === undefined || lookup.failed)) throw nothingSucceeded(outcomes);
    }
    if (!row && id.startsWith('~')) {
      const rest = id.slice(1);
      const sep = rest.indexOf('~');
      const decoded = sep > 0 ? fromB64u(rest.slice(sep + 1)) : null;
      if (sep > 0 && decoded) {
        const srcKey = rest.slice(0, sep);
        const src = jfox.sources().get(srcKey);
        if (src?.enabled && src.liveAction && (jfox.capabilities.browserSources || !src.browserMode)) {
          try {
            const storedWork = jfox.core.catalog.work(srcKey, decoded);
            if (storedWork) {
              jfox.titles.absorb([jfox.core.catalog.presentWork(storedWork, session)], 1);
              row = jfox.titles.resolve(id);
            }
          } catch {
            // Work not in upstream catalog.
          }
        }
      }
    }
    if (!row) return { title: null };
    const due = detailsDue(jfox, String(row.id));
    if (due.length) await until(Promise.all(due.map(({ work, source }) => loadDetail(jfox, call, session, work, source))), deadline, jfox.now);
    row = jfox.titles.resolve(String(row.id)) ?? row;
    const relatedTitles = collectRelatedSummaries(jfox, String(row.id), session);
    const detail = jfox.titles.detail(row);
    return { title: relatedTitles.length ? { ...detail, relatedTitles } : detail };
  }, any);

  // R6b: live expansion for similar titles (upstream related + cast/genre/studio live search).
  hooks.route(app, 'POST', base + '/titles/:id/similar/more', async (request, reply): Promise<MoreSimilarResponse> => {
    await jfox.syncLocale(request.headers['x-jfox-locale']);
    const id = textParam(params(request).id, 'id');
    const rawBody = body(request);
    const excludeRaw = rawBody.exclude;
    if (excludeRaw !== undefined && (!Array.isArray(excludeRaw) || excludeRaw.length > MAX_SUMMARY_IDS)) {
      throw badRequest('exclude must hold at most ' + MAX_SUMMARY_IDS + ' ids');
    }
    const exclude = Array.isArray(excludeRaw) ? excludeRaw.map((entry) => textParam(entry, 'id', 512)) : [];
    const rawLimit = rawBody.limit;
    const limit = rawLimit === undefined ? 12 : typeof rawLimit === 'number' && Number.isInteger(rawLimit) ? Math.min(Math.max(rawLimit, 1), 48) : (() => { throw badRequest('limit must be 1..48'); })();
    const rawCursor = rawBody.cursor;
    if (rawCursor !== undefined && (typeof rawCursor !== 'string' || !rawCursor || rawCursor.length > 128)) {
      throw badRequest('cursor is invalid');
    }

    noStore(reply);
    const row = jfox.titles.resolve(id);
    if (!row) return { items: [], hasMore: false };
    const titleId = String(row.id);
    const kind: ContentKind = row.kind === 'animation' ? 'animation' : 'live-action';
    const { call, left } = countedCalls(request, reply, SIMILAR_CALLS);
    const session = hooks.sessionOf(request, reply);
    const deadline = jfox.now() + 15_000;

    let state: SimilarCursorEntry | undefined = rawCursor ? jfox.similarCursors.get(rawCursor) : undefined;
    if (!state || state.titleId !== titleId || state.expiresAt <= jfox.now()) {
      if (rawCursor && state) jfox.similarCursors.delete(rawCursor);
      const features = jfox.titles.features(row);
      const tasks: SimilarTask[] = [];
      for (const name of firstOfEach(jfox, 'person', features.cast).slice(0, 2)) {
        const pages = jfox.entities.resolveTargets('person', name, searchScopes(jfox).all);
        tasks.push({ kind: 'sameCast', name, pages, words: searchWords(jfox, 'person', name), done: false });
      }
      if (features.genres.length > 0) {
        await until(loadLiveCategories(jfox, call, session, localeKey(request.headers['x-jfox-locale'])), deadline, jfox.now);
        const keyOf = (label: string) => jfox.entities.keyOf('genre', label);
        // These say little about a film: they come last.
        const general = new Set(['中文字幕', '無碼', '无码', '無碼流出', '无码流出', '英文字幕'].map(keyOf));
        const genres = firstOfEach(jfox, 'genre', features.genres).map((genre) => ({ genre, pages: genrePages(jfox, genre) }));
        const listed = genres.filter(({ pages }) => pages.length).sort((a, b) => Number(general.has(keyOf(a.genre))) - Number(general.has(keyOf(b.genre))));
        tasks.push(...listed.slice(0, 3).map(({ genre, pages }) => ({ kind: 'sameGenres' as const, genre, pages, done: false })));
      }
      if (features.studio) {
        for (const prefix of studioPrefixes(jfox, features.studio).slice(0, 2)) {
          tasks.push({ kind: 'sameStudio', name: features.studio, pages: [], words: [prefix], done: false });
        }
      }
      state = {
        titleId,
        kind,
        seen: new Set([titleId, ...exclude]),
        tasks,
        expiresAt: jfox.now() + 10 * 60_000,
      };
    } else {
      for (const ex of exclude) state.seen.add(ex);
    }

    const { seen, tasks } = state;
    const isNew = (found: string) => !seen.has(found) && jfox.titles.resolve(found)?.kind === kind;
    const collected: SimilarWireItem[] = [];
    /** Answers with as many of these as there is room for, and returns the others. */
    const give = (ids: readonly string[], match: SimilarMatchHint): string[] => {
      const fresh = [...new Set(ids)].filter(isNew);
      const given = fresh.slice(0, limit - collected.length);
      for (const found of given) {
        seen.add(found);
        collected.push({ title: jfox.titles.summary(jfox.titles.resolve(found)!), match });
      }
      return fresh.slice(given.length);
    };

    const related = give(absorbStoredRelated(jfox, titleId, session), { kind: 'related' });
    const live: Live = { jfox, call, outcomes: [], session };
    const waiting = (task: SimilarTask) => task.rest?.some(isNew) === true;
    for (let round = 0; collected.length < limit && round < 10; round++) {
      const task = tasks.find((entry) => waiting(entry) || !entry.done);
      if (!task) break;
      if (!waiting(task)) {
        if (left() <= 0 || jfox.now() >= deadline) break;
        const sort = task.kind === 'sameCast' && task.pages.length ? 'popular' : undefined;
        const listings =
          task.kind === 'sameGenres' ? genreListings(live, task.pages) : task.pages.length ? pageListings(live, 'person', task.pages, 24, sort) : wordListings(live, task.words, 24);
        const result = await until(readListings(jfox, listings, sort, task.cursors, left()), deadline, jfox.now);
        if (!result || result.failed) {
          task.done = true;
          continue;
        }
        task.cursors = result.cursors;
        task.rest = result.hits;
        task.done = result.cursors.size === 0;
      }
      task.rest = give(task.rest ?? [], task.kind === 'sameGenres' ? { kind: task.kind, genre: task.genre } : { kind: task.kind, name: task.name });
    }

    const hasMore = related.length > 0 || tasks.some((task) => waiting(task) || !task.done);
    if (hasMore) {
      state.expiresAt = jfox.now() + 10 * 60_000;
      const nextCursor = rawCursor && jfox.similarCursors.get(rawCursor) === state ? rawCursor : jfox.rememberSimilarCursor(state);
      return { items: collected, nextCursor, hasMore: true };
    }
    if (rawCursor) jfox.similarCursors.delete(rawCursor);
    return { items: collected, hasMore: false };
  }, any);

  // R7
  hooks.route(app, 'POST', base + '/titles/search', async (request, reply) => {
    await jfox.syncLocale(request.headers['x-jfox-locale']);
    const search = readQuery(request.body);
    const deadline = jfox.now() + jfox.deadlines.search;
    const { call, left } = countedCalls(request, reply, SEARCH_CALLS);
    const session = hooks.sessionOf(request, reply);
    noStore(reply);
    const scopes = searchScopes(jfox);
    const searched = [...scopes.all, ...scopes.metadata];
    const limit = search.limit ?? 50;
    const targetCount = Math.min(Math.max(limit + (search.offset ?? 0), SEARCH_LIVE_LIMIT), MAX_LIVE_TARGET);
    const outcomes: Outcome[] = [];
    const live: Live = { jfox, call, outcomes, session };
    const canonical = (code: string) => jfox.titles.keyOf(code);
    const keyOf: KeyOf = (kind, value) => jfox.entities.keyOf(kind, value);
    const taxonomyCapable = isTaxonomyCapable(scopes.all);
    const pagesOf = (kind: EntityKind, value: string) => (taxonomyCapable ? jfox.entities.resolveTargets(kind, value, scopes.all) : []);

    if (search.tokens.some((token) => token.type === 'genre') && !jfox.categoryCache && scopes.all.length) {
      await until(loadLiveCategories(jfox, call, session, localeKey(request.headers['x-jfox-locale'])), deadline, jfox.now);
    }

    // Where a source can sort its answer, the order is a part of what it was asked.
    const order = scopes.all.some((source) => resolveSearchSort(source, search.sort).filter !== undefined) ? search.sort : undefined;
    /** A key of Jfox.words: how it was asked, whom (dropWords reads this line), and what for. */
    const cacheKey = (how: string, sources: readonly SourceInfo[], what: string, sort?: string) => [how, fingerprint(sources), what, ...(sort ? [sort] : [])].join('\n');
    const cached = (key: string): WordEntry | undefined => {
      const entry = jfox.words.get(key);
      return entry && jfox.now() - entry.at < WORD_TTL_MS ? entry : undefined;
    };
    const progress = (entry: WordEntry | undefined) => entry && { hits: entry.hits, cursors: entry.cursors ?? new Map<string, string>(), asked: entry.asked, bare: entry.bare };
    /** A search for the names of a subject, or for words as they are. */
    const searchFor = ({ kind, value, wanted }: LiveSubject, within: typeof scopes): Lookup => {
      const sources = [...within.all, ...within.metadata];
      const names = kind === null ? [value] : searchWords(jfox, kind, value);
      const key =
        kind === null
          ? cacheKey('words', sources, value, order)
          : cacheKey('names', sources, [kind, ...names.map((name) => foldName(kind, name) || name)].join('\0'), order);
      let entry = cached(key);
      // Another spelling of the names may find what this one did not.
      if (entry && !entry.hits.length && entry.words?.join('\0') !== names.join('\0')) entry = undefined;
      const words = entry?.words ?? names;
      return { kind, value, wanted, key, listings: wordListings(live, words, SEARCH_LIVE_LIMIT, search.sort, within), byPage: false, words, ...progress(entry) };
    };
    /** What to ask the sources for, by what is known of the names at the moment: some searches, the pages of names, those of genres. */
    const plan = (): Lookup[] => {
      const searches: Lookup[] = [];
      const pages: Lookup[] = [];
      const genres: Lookup[] = [];
      for (const subject of liveSubjects(search.tokens, canonical, keyOf)) {
        const { kind, value, wanted } = subject;
        // The pages of somebody together give as many titles as are wanted. A genre is mostly there
        // beside another condition, which few of its titles meet: each of its pages is read as far.
        const together = kind === null || kind === 'genre' ? [] : pageListings(live, kind, pagesOf(kind, value), SEARCH_LIVE_LIMIT, search.sort);
        const lists = kind === 'genre' ? genreListings(live, genrePages(jfox, value)).map((listing) => [listing]) : together.length ? [together] : [];
        for (const listings of lists) {
          // By the pages themselves: another name changes nothing then, while another page has to be read.
          const key = cacheKey('pages', listings.flatMap(({ sources }) => sources), listings.map(({ id }) => id).join('\0'), kind === 'genre' ? undefined : order);
          (kind === 'genre' ? genres : pages).push({ ...subject, key, listings, byPage: true, ...progress(cached(key)) });
        }
        // Whoever is wanted is on the pages. To leave somebody out, what a search finds counts too.
        if ((lists.length && wanted) || !searched.length || searches.length >= MAX_LIVE_WORDS) continue;
        searches.push(searchFor(subject, scopes));
      }
      return [...searches, ...pages, ...genres];
    };

    if (taxonomyCapable) {
      for (const { kind, value, wanted } of liveSubjects(search.tokens, canonical, keyOf)) {
        if (!wanted || kind === null || kind === 'genre' || pagesOf(kind, value).length) continue;
        // Every lookup needs a call of its own afterwards.
        if (left() < BOOTSTRAP_CALLS + plan().length || jfox.now() >= deadline) break;
        await bootstrapEntityTargets(live, kind, value, scopes.all, deadline);
      }
    }
    const lookups = plan();

    // Warm hot feeds when browsing popular titles without words, genres or exact entities.
    if (search.sort === 'popular' && !lookups.length && scopes.all.length > 0) {
      const hotSources = scopes.all.filter((source) => source.feeds.includes('hot') || source.feeds.includes('today-hot')).slice(0, 4);
      if (hotSources.length > 0 && (jfox.hotBySource.size === 0 || jfox.now() - jfox.hotWarmedAt >= WORD_TTL_MS)) {
        await until(
          Promise.all(
            hotSources.map(async (source) => {
              const feedKey = source.feeds.includes('hot') ? 'hot' : 'today-hot';
              try {
                const page = await sourceCall(
                  jfox,
                  source,
                  call('GET', '/api/v1/works?' + new URLSearchParams({ source: source.key, feed: feedKey, limit: '24' }).toString()),
                  session,
                );
                if (!page.ok) return;
                const absorbed = jfox.titles.absorb(list(page.json.items), 1);
                if (absorbed.length > 0) {
                  jfox.recordHotFeed(source.key, feedKey, absorbed);
                  jfox.hotWarmedAt = jfox.now();
                }
              } catch {
                // Individual hot-feed warm failure never blocks search.
              }
            }),
          ),
          deadline,
          jfox.now,
        );
      }
    }

    /** This request, whichever names it uses. */
    const asked = JSON.stringify([{ ...search, tokens: search.tokens.filter((token) => !isName(token)) }, lookups.map(({ key, wanted }) => [key, wanted])]);
    let waiting = 0;
    // What is not back by the deadline is still absorbed, but neither cached nor answered with.
    let late = false;
    const ask = async (lookup: Lookup): Promise<void> => {
      waiting -= 1;
      const sources = lookup.listings.flatMap((listing) => listing.sources);
      // What happened to the asked sources' caches meanwhile (see Jfox.stamp).
      const stamps = () => JSON.stringify(sources.map((source) => jfox.stamp(source.key)));
      const before = stamps();
      const found = new Set(lookup.hits);
      const rounds = lookup.hits ? 3 : 1;
      let read = false;
      for (let round = 0; round < rounds && left() > 0; round++) {
        if (round > 0 && jfox.now() >= deadline) break;
        // Each of those still waiting keeps a call.
        const page = await readListings(jfox, lookup.listings, search.sort, lookup.cursors, Math.max(1, left() - waiting));
        if (late) return;
        read = true;
        for (const id of page.hits) found.add(id);
        lookup.hits = page.failed && !found.size ? undefined : [...found];
        lookup.cursors = page.failed ? new Map() : page.cursors;
        if (lookup.byPage && lookup.kind !== 'genre') lookup.bare = [...(lookup.bare ?? []), ...page.bare];
        if (found.size >= targetCount || !lookup.cursors.size) break;
      }
      if (read && lookup.hits && stamps() === before) {
        const at = jfox.now() - (lookup.bare?.length ? WORD_TTL_MS - RETRY_MS : 0);
        jfox.rememberWord(lookup.key, { at, hits: lookup.hits, cursors: lookup.cursors, words: lookup.words, asked, bare: lookup.bare });
      }
    };
    /** Asks what has to be asked, and says what that was. */
    const askAll = async (some: readonly Lookup[]): Promise<Lookup[]> => {
      // Those never asked come first. The others read on when they have fewer titles than are wanted, but not for the same request again.
      const due = [
        ...some.filter(({ hits }) => !hits),
        ...some.filter((lookup) => lookup.hits && limit > 0 && lookup.asked !== asked && lookup.hits.length < targetCount && lookup.cursors?.size),
      ];
      waiting = due.length;
      const lanes = [due.filter(({ byPage }) => !byPage), due.filter(({ byPage }) => byPage)].map((lane) => inBatches(lane, 2, ask));
      if ((await until(Promise.all(lanes), deadline, jfox.now)) === undefined) late = true;
      return due;
    };
    const due = await askAll(lookups);
    // Where a page has nothing this time, its source is searched for the names instead.
    const instead = lookups.flatMap((lookup) => {
      const all = lookup.wanted && !late ? scopes.all.filter((source) => lookup.bare?.includes(source.key)) : [];
      return all.length ? [searchFor(lookup, { all, metadata: [] })] : [];
    });
    await askAll(instead);
    lookups.push(...instead);

    // By the keys of this moment: an answer may have told that two names are one person's.
    const hits = new Map<string, Set<string>>();
    const nameHits = new Map<string, Set<string>>();
    const entityHits = new Map<string, Set<string>>();
    const strictFallback = new Set<string>();
    /** Everything wanted has one say in the order, however many pages it is on. */
    const ranked = new Set<Set<string>>();
    for (const { kind, value, wanted, byPage, hits: found } of lookups) {
      const at = kind === null ? value : nameKey(kind, keyOf(kind, value));
      const into = kind === null ? hits : byPage ? entityHits : nameHits;
      const ids = into.get(at) ?? new Set<string>();
      for (const id of found ?? []) ids.add(id);
      into.set(at, ids);
      if (wanted) ranked.add(ids);
      if (taxonomyCapable && kind === 'person' && wanted && !byPage) strictFallback.add(at);
    }
    const rankLists = [...ranked].map((ids) => [...ids]);
    const liveRank = new Map(fuseIdLists(rankLists, search.sort === 'popular' ? 'consensus' : 'interleave').map((id, index) => [id, index]));
    const wantedLookups = lookups.filter((lookup) => lookup.wanted);
    const ranking: SearchRanking = {
      liveRank,
      liveSortedNewest:
        search.sort === 'newest' &&
        wantedLookups.some(({ kind, byPage }) => !(kind === 'genre' && byPage)) &&
        scopes.all.some((source) => resolveSearchSort(source, 'newest').nativeSorted),
      entity: { keyOf, namesOf: (kind, value) => jfox.entities.namesOf(kind, value), entityHits, nameHits, strictFallback },
    };
    const result = searchIndex(indexed(jfox, jfox.titles.pool('live-action').concat(jfox.titles.pool('animation'))), search, hits, canonical, ranking);
    if (due.length && due.every((lookup) => !lookup.hits) && result.total === 0) throw nothingSucceeded(outcomes);
    const hasMore = limit > 0 && wantedLookups.some((lookup) => lookup.cursors?.size !== 0 && (lookup.hits?.length ?? 0) < MAX_LIVE_TARGET);
    return { ...result, ...(hasMore ? { hasMore: true } : {}) };
  }, any);
}

