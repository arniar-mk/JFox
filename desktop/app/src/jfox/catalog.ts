// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// The catalogue routes (spec M8 2.3):
//
//   R1  GET  /api/v1/jfox/catalog                     what this backend offers
//   R2  GET  /api/v1/jfox/catalog/features            the features pool, full or as deltas
//   R3  GET  /api/v1/jfox/catalog/vocabulary          names the request reader knows
//   R4  GET  /api/v1/jfox/home                         the sources' latest (upstream discovery)
//   R5  POST /api/v1/jfox/titles/summaries            summaries from the index
//   R6  GET  /api/v1/jfox/titles/:id                  one title; live lookup and detail refresh
//   R7  POST /api/v1/jfox/titles/search               live search per word, then the index
//
// This module does not import 'electron'.
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { InnerCall, InnerResponse, ShellHooks } from '../shell-hooks.js';
import { body, inBatches, list, nothingSucceeded, params, query, record, searchCall, segment, sourceCall, textParam, until } from './calls.js';
import { cleanEntityDisplay, extractNameVariants, foldEntityName, type EntityKind } from './entities.js';
import { badRequest, outcomeOf, upstreamFailure, type Outcome } from './errors.js';
import { parseCode } from './libs.js';
import { liveWords, readQuery, searchIndex, type Indexed, type SearchRanking } from './search.js';
import { contentKey } from './sessions.js';
import { CURSOR_TTL_MS, WORD_TTL_MS, type ActressCursorSource, type CachedHomeShelf, type HomeCursorSource, type HomeShelvesCacheEntry, type Jfox, type LiveCategoryTarget, type ScopeCursors, type SimilarCursorEntry, type SimilarTask } from './service.js';
import type { Row } from './store.js';
import { KNOWN_STUDIOS, studioSearchPrefixes } from './studios.js';
import type { ActressEntry, ActressListPage, ActressSort, CatalogResponse, CategoryOption, ContentKind, FacetSearchResponse, FacetsResponse, FeaturesResponse, HomeFeedChannel, HomeResponse, HomeShelfSection, HomeShelvesResponse, MoreSimilarResponse, SimilarMatchHint, SimilarWireItem, SummariesResponse, TitleQuery, TitleResponse, TitleSummary, VocabularyResponse } from './types.js';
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
const foldStudioKey = (value: string) =>
  cleanEntityDisplay(value)
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u3400-\u9fff]+/g, '');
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
  const trimmed = cleanEntityDisplay(raw);
  const stripped = trimmed.replace(/\s+\d[\d,]*\s*(?:部影片|个视频|部|videos?)?$/i, '').trim();
  return stripped || trimmed;
}

function dedupeValues(values: Iterable<string>, fold: (value: string) => string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const label = cleanEntityDisplay(raw);
    if (!label) continue;
    const key = fold(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

/** The studios these sources have the most titles from, under their usual spelling; none they have nothing from. */
function popularStudios(jfox: Jfox, kind: ContentKind, sources: readonly SourceInfo[], limit: number): string[] {
  const usual = new Map(KNOWN_STUDIOS.map((name) => [foldStudioKey(name), name]));
  const counts = new Map<string, { readonly label: string; readonly titles: number }>();
  for (const { studio, titles } of jfox.titles.studioCounts(kind, sources.map((source) => source.key))) {
    const label = cleanEntityDisplay(studio);
    const key = foldStudioKey(label);
    if (!key) continue;
    const known = counts.get(key);
    counts.set(key, { label: usual.get(key) ?? known?.label ?? label, titles: titles + (known?.titles ?? 0) });
  }
  return [...counts.values()]
    .sort((a, b) => b.titles - a.titles || a.label.localeCompare(b.label))
    .slice(0, limit)
    .map((entry) => entry.label);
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

const KANA_RE = /[\u3040-\u30ff]/;
const HAN_RE = /[\u3400-\u9fff]/;

function lastDecodedSegment(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  const raw = parts[parts.length - 1] ?? '';
  if (!raw) return '';
  try {
    return decodeURIComponent(raw).trim();
  } catch {
    return raw.trim();
  }
}

function slugAliasesFromPath(pathname: string): string[] {
  const decoded = lastDecodedSegment(pathname);
  if (!decoded || /^[a-f0-9]{24,}$/i.test(decoded) || /^\d+$/.test(decoded)) return [];
  if (!CJK_RE.test(decoded)) return [];
  return extractNameVariants(decoded);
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

function actressNameScore(label: string, sourceKey: string, reqLang: string): number {
  const hasCjk = CJK_RE.test(label);
  const hasHan = HAN_RE.test(label);
  const hasKana = KANA_RE.test(label);
  if (reqLang === 'en') {
    return (!hasCjk ? 10 : 0) + (sourceKey === 'av123' ? 1 : 0);
  }
  if (reqLang === 'es') {
    return (hasCjk ? 10 : 0) + (sourceKey === 'missav' ? 1 : 0);
  }
  const scriptScore = hasHan && !hasKana ? 20 : hasCjk ? 10 : 5;
  return scriptScore + (sourceKey === 'missav' ? 2 : 0);
}

function dedupePeopleWithAliases(
  entries: ReadonlyArray<{ readonly label: string; readonly source: string }>,
  aliasesOf: (value: string) => Set<string>,
  reqLang: string,
): string[] {
  interface PeopleGroup {
    label: string;
    score: number;
    keys: Set<string>;
  }
  const groups: PeopleGroup[] = [];
  const keyToGroup = new Map<string, PeopleGroup>();
  for (const raw of entries) {
    const label = cleanEntityDisplay(raw.label);
    if (!label) continue;
    const folded = foldEntityName(label);
    if (!folded) continue;
    const keys = new Set<string>([folded]);
    const rom = romanizedKey(label);
    if (rom) keys.add(rom);
    for (const alias of aliasesOf(label)) {
      if (alias) keys.add(alias);
    }
    const matched: PeopleGroup[] = [];
    const seenGroups = new Set<PeopleGroup>();
    for (const key of keys) {
      const existing = keyToGroup.get(key);
      if (existing && !seenGroups.has(existing)) {
        seenGroups.add(existing);
        matched.push(existing);
      }
    }
    const score = actressNameScore(label, raw.source, reqLang);
    if (matched.length === 0) {
      const created: PeopleGroup = { label, score, keys };
      groups.push(created);
      for (const key of keys) keyToGroup.set(key, created);
    } else {
      const primary = matched[0]!;
      for (let i = 1; i < matched.length; i++) {
        const extra = matched[i]!;
        if (extra.score > primary.score) {
          primary.label = extra.label;
          primary.score = extra.score;
        }
        for (const key of extra.keys) {
          primary.keys.add(key);
          keyToGroup.set(key, primary);
        }
        const idx = groups.indexOf(extra);
        if (idx >= 0) groups.splice(idx, 1);
      }
      if (score > primary.score) {
        primary.label = label;
        primary.score = score;
      }
      for (const key of keys) {
        primary.keys.add(key);
        keyToGroup.set(key, primary);
      }
    }
  }
  return groups.map((group) => group.label);
}

export interface ActressMergeEntityStore {
  aliasesOf(kind: EntityKind, value: string): Set<string>;
  recordTaxonomyBatch(
    entries: ReadonlyArray<{
      readonly kind: EntityKind;
      readonly label: string;
      readonly source: string;
      readonly category: string;
      readonly aliases?: readonly string[];
    }>,
    persist?: boolean,
  ): boolean;
}

/** Merges cross-source actress ranking boards by folded script variants, URL slugs, Romanization, and stored aliases. */
export function mergeActressRankingAnswers(
  answers: ReadonlyArray<{ readonly sourceKey: string; readonly items: readonly unknown[] } | null>,
  entities: ActressMergeEntityStore,
  reqLang: string,
  sort: ActressSort,
  seen: Set<string>,
): { items: ActressEntry[]; keysToMark: string[] } {
  interface ActressGroup {
    entry: ActressEntry;
    nameScore: number;
    rank: number;
    keys: Set<string>;
    aliases: Set<string>;
    paths: Array<{ source: string; category: string }>;
  }
  const groups: ActressGroup[] = [];
  const keyToGroup = new Map<string, ActressGroup>();

  answers.forEach((answer, sourceIndex) => {
    if (!answer) return;
    answer.items.forEach((rawItem, itemIndex) => {
      const item = record(rawItem);
      const rawTitle = typeof item.title === 'string' ? item.title : typeof item.name === 'string' ? item.name : '';
      const name = cleanEntityDisplay(rawTitle);
      const folded = foldEntityName(name);
      if (!name || !folded) return;
      const directUrl = record(item.coverAuthorization).directUrl;
      const avatarUrl = typeof directUrl === 'string' && directUrl.startsWith('/api/v1/media/direct/') ? directUrl : null;
      const sub = typeof item.subtitle === 'string' ? item.subtitle.replace(/,/g, '').trim() : '';
      const parsedCount = /^\d+$/.test(sub) ? Number(sub) : undefined;
      let category: string | null = null;
      if (typeof item.url === 'string' && item.url) {
        try {
          const path = new URL(item.url).pathname;
          if (path && path !== '/') category = path;
        } catch {
          // Ignore malformed item URLs.
        }
      }
      const slugAliases = category ? slugAliasesFromPath(category) : [];
      const decodedSlug = category ? lastDecodedSegment(category) : '';
      const itemKeys = new Set<string>([folded]);
      for (const alias of slugAliases) {
        const fa = foldEntityName(alias);
        if (fa) itemKeys.add(fa);
      }
      const romName = romanizedKey(name);
      if (romName) itemKeys.add(romName);
      const romSlug = decodedSlug && !/^[a-f0-9]{24,}$/i.test(decodedSlug) ? romanizedKey(decodedSlug) : null;
      if (romSlug) itemKeys.add(romSlug);
      for (const existingAlias of entities.aliasesOf('person', name)) {
        if (existingAlias) itemKeys.add(existingAlias);
      }
      for (const alias of slugAliases) {
        for (const existingAlias of entities.aliasesOf('person', alias)) {
          if (existingAlias) itemKeys.add(existingAlias);
        }
      }

      const matched: ActressGroup[] = [];
      const seenMatched = new Set<ActressGroup>();
      for (const key of itemKeys) {
        const hit = keyToGroup.get(key);
        if (hit && !seenMatched.has(hit)) {
          seenMatched.add(hit);
          matched.push(hit);
        }
      }

      const rank = itemIndex * Math.max(1, answers.length) + sourceIndex;
      const score = actressNameScore(name, answer.sourceKey, reqLang);
      const itemAliases = [name, ...slugAliases];

      let target: ActressGroup;
      if (matched.length === 0) {
        target = {
          entry: {
            name,
            avatarUrl,
            ...(parsedCount !== undefined ? { workCount: parsedCount } : {}),
            source: answer.sourceKey,
          },
          nameScore: score,
          rank,
          keys: new Set(itemKeys),
          aliases: new Set(itemAliases),
          paths: category ? [{ source: answer.sourceKey, category }] : [],
        };
        groups.push(target);
      } else {
        target = matched[0]!;
        for (let i = 1; i < matched.length; i++) {
          const extra = matched[i]!;
          if (extra.nameScore > target.nameScore) {
            target.entry = { ...target.entry, name: extra.entry.name, source: extra.entry.source };
            target.nameScore = extra.nameScore;
          }
          const mergedAvatar = target.entry.avatarUrl ?? extra.entry.avatarUrl;
          const mergedCount =
            extra.entry.workCount !== undefined &&
            (target.entry.workCount === undefined || extra.entry.workCount > target.entry.workCount)
              ? extra.entry.workCount
              : target.entry.workCount;
          target.entry = {
            ...target.entry,
            avatarUrl: mergedAvatar,
            ...(mergedCount !== undefined ? { workCount: mergedCount } : {}),
          };
          target.rank = Math.min(target.rank, extra.rank);
          for (const key of extra.keys) target.keys.add(key);
          for (const alias of extra.aliases) target.aliases.add(alias);
          for (const p of extra.paths) {
            if (!target.paths.some((existing) => existing.source === p.source)) {
              target.paths.push(p);
            }
          }
          const idx = groups.indexOf(extra);
          if (idx >= 0) groups.splice(idx, 1);
        }
        if (score > target.nameScore) {
          target.entry = { ...target.entry, name, source: answer.sourceKey };
          target.nameScore = score;
        }
        const betterAvatar = target.entry.avatarUrl ?? avatarUrl;
        const betterCount =
          parsedCount !== undefined && (target.entry.workCount === undefined || parsedCount > target.entry.workCount)
            ? parsedCount
            : target.entry.workCount;
        target.entry = {
          ...target.entry,
          avatarUrl: betterAvatar,
          ...(betterCount !== undefined ? { workCount: betterCount } : {}),
        };
        target.rank = Math.min(target.rank, rank);
        for (const key of itemKeys) target.keys.add(key);
        for (const alias of itemAliases) target.aliases.add(alias);
        if (category && !target.paths.some((existing) => existing.source === answer.sourceKey)) {
          target.paths.push({ source: answer.sourceKey, category });
        }
      }
      for (const key of target.keys) keyToGroup.set(key, target);
    });
  });

  const taxonomy: Array<{ kind: EntityKind; label: string; source: string; category: string; aliases?: readonly string[] }> = [];
  for (const group of groups) {
    const aliases = [...group.aliases];
    for (const p of group.paths) {
      taxonomy.push({ kind: 'person', label: group.entry.name, source: p.source, category: p.category, aliases });
    }
  }
  if (taxonomy.length > 0) {
    try {
      entities.recordTaxonomyBatch(taxonomy);
    } catch {
      // Taxonomy recording is best-effort.
    }
  }

  const ordered = groups
    .filter((group) => {
      for (const key of group.keys) {
        if (seen.has(key)) return false;
      }
      return true;
    })
    .sort((a, b) =>
      sort === 'count' ? (b.entry.workCount ?? -1) - (a.entry.workCount ?? -1) || a.rank - b.rank : a.rank - b.rank,
    );

  const items: ActressEntry[] = [];
  const keysToMark: string[] = [];
  for (const group of ordered) {
    items.push(group.entry);
    for (const key of group.keys) keysToMark.push(key);
  }
  return { items, keysToMark };
}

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
  const labels: string[] = [];
  const actorEntries: Array<{ label: string; source: string }> = [];
  const taxonomy: Array<{ kind: EntityKind; label: string; source: string; category: string; aliases?: readonly string[] }> = [];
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
        const label = cleanEntityDisplay(item.label);
        if (!label) continue;
        labels.push(label);
        if (filterKey === 'actor') {
          actorEntries.push({ label, source: source.key });
          const slugAliases = slugAliasesFromPath(item.value);
          taxonomy.push({
            kind: entityKind,
            label,
            source: source.key,
            category: item.value,
            ...(slugAliases.length > 0 ? { aliases: slugAliases } : {}),
          });
        } else {
          taxonomy.push({ kind: entityKind, label, source: source.key, category: item.value });
        }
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
  const deduped =
    filterKey === 'maker'
      ? dedupeValues(labels, foldStudioKey)
      : dedupePeopleWithAliases(actorEntries, (label) => jfox.entities.aliasesOf('person', label), reqLang);
  if (!trimmedKeyword && okCount === eligible.length && deduped.length > 0) {
    jfox[cacheProp] = { at: jfox.now(), fingerprint: fp, items: deduped };
  }
  return deduped;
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
  const items: LiveCategoryTarget[] = [];
  const seen = new Set<string>();
  let okCount = 0;
  await inBatches(candidates, 3, async ({ source, feed, filterKey }) => {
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
      if (!res.ok) return;
      okCount++;
      for (const rawItem of list(res.json.items)) {
        const item = record(rawItem);
        if (typeof item.value !== 'string' || !item.value || typeof item.label !== 'string' || !item.label) continue;
        const label = cleanCategoryLabel(item.label);
        if (!label) continue;
        const dedupeKey = source.key + '\0' + label;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);
        items.push({ source: source.key, feed, filterKey, value: item.value, label });
      }
    } catch {
      // Failed source filter-options never block Find or other sources.
    }
  });
  if (okCount === candidates.length && items.length > 0) {
    jfox.categoryCache = { at: jfox.now(), fingerprint: fp, items };
    return items;
  }
  if (okCount > 0 && items.length > 0) {
    jfox.categoryCache = { at: jfox.now() - WORD_TTL_MS + 30_000, fingerprint: fp, items };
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
    const buffered = shelf.buffered ? shelf.buffered.filter((item) => !initialSeen.has(item.id)) : [];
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
function interleaveTitleLists(lists: readonly (readonly TitleSummary[])[], limit: number): TitleSummary[] {
  const out: TitleSummary[] = [];
  const seen = new Set<string>();
  const maxLen = lists.reduce((max, list) => Math.max(max, list.length), 0);
  for (let round = 0; round < maxLen && out.length < limit; round++) {
    for (const list of lists) {
      const item = list[round];
      if (!item || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
      if (out.length >= limit) break;
    }
  }
  return out;
}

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
const fingerprint = (sources: readonly SourceInfo[]) => sources.map((source) => source.key + '@' + source.version).sort().join(',');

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

const hasMoreCursors = (cursors?: ScopeCursors): boolean =>
  Boolean(cursors?.all || cursors?.metadata || Object.values(cursors?.bySource ?? {}).some(Boolean));

const ENTITY_TYPES = new Set<string>(['person', 'series', 'director', 'studio']);
const isTaxonomyCapable = (sources: readonly SourceInfo[]): boolean =>
  sources.some((source) => Array.isArray(source.manifest.searchFilters) && source.manifest.searchFilters.length > 0);

/** Queries exact upstream taxonomy pages (/models/..., /cn/actresses/..., etc.) and fuses ordered hits. */
async function liveEntitySearch(
  jfox: Jfox,
  call: InnerCall,
  targets: readonly { source: SourceInfo; category: string }[],
  limit: number,
  outcomes: Outcome[],
  session?: string,
  prevCursors?: ScopeCursors,
  sort?: TitleQuery['sort'],
): Promise<{ hits: Set<string>; failed: boolean; cursors: ScopeCursors }> {
  const calls = targets.flatMap((target) => {
    const prev = prevCursors?.bySource?.[target.source.key];
    if (prevCursors !== undefined && !prev) return [];
    const sortFilter = sort === 'popular' || sort === 'newest' ? resolveSearchSort(target.source, sort).filter : undefined;
    return [
      searchCall(
        jfox,
        call,
        {
          query: '',
          scope: 'all',
          source: target.source.key,
          limit: Math.min(limit, 36),
          filters: {
            category: target.category,
            ...(sortFilter ?? {}),
          },
          ...(prev ? { cursor: prev } : {}),
        },
        session,
      ).then((res) => {
        outcomes.push(...res.outcomes);
        return { sourceKey: target.source.key, items: res.items, nextCursor: res.nextCursor };
      }),
    ];
  });
  const answers = await Promise.all(calls);
  const perSourceLists: string[][] = [];
  const bySource: Record<string, string | null> = {};
  for (const answer of answers) {
    if (!answer.items) continue;
    perSourceLists.push(jfox.titles.absorb(answer.items, 1));
    if (answer.nextCursor) bySource[answer.sourceKey] = answer.nextCursor;
  }
  const fused = fuseIdLists(perSourceLists, sort === 'popular' ? 'consensus' : 'interleave');
  return {
    hits: new Set(fused),
    failed: answers.length > 0 && answers.every((answer) => answer.items === null),
    cursors: { all: null, metadata: null, bySource },
  };
}

/**
 * Bootstraps exact taxonomy paths for a never-visited entity by running one small
 * search and fetching detail metadata for up to 3 works across distinct sources.
 */
async function bootstrapEntityTargets(
  jfox: Jfox,
  call: InnerCall,
  kind: EntityKind,
  value: string,
  scopes: { all: SourceInfo[]; metadata: SourceInfo[] },
  outcomes: Outcome[],
  session: string | undefined,
  deadline: number,
): Promise<Array<{ source: SourceInfo; category: string }>> {
  if (!isTaxonomyCapable(scopes.all)) return [];
  const folded = foldEntityName(value);
  if (!folded) return [];
  const probeKey = kind + '\0' + folded;
  const lastProbe = jfox.entityProbeAt.get(probeKey);
  if (lastProbe !== undefined && jfox.now() - lastProbe < WORD_TTL_MS) {
    return jfox.entities.resolveTargets(kind, value, scopes.all);
  }
  jfox.entityProbeAt.set(probeKey, jfox.now());
  const probe = await until(liveSearch(jfox, call, value, 12, outcomes, session), Math.min(deadline, jfox.now() + 8_000), jfox.now);
  if (!probe || probe.hits.size === 0) return jfox.entities.resolveTargets(kind, value, scopes.all);

  // Rank candidate titles: name match first, then upstream order.
  const rankedIds = [...probe.hits].sort((a, b) => {
    const aRow = jfox.titles.resolve(a);
    const bRow = jfox.titles.resolve(b);
    const aNames = aRow ? Object.values(jfox.titles.summary(aRow).name).filter((n): n is string => typeof n === 'string').map(foldEntityName) : [];
    const bNames = bRow ? Object.values(jfox.titles.summary(bRow).name).filter((n): n is string => typeof n === 'string').map(foldEntityName) : [];
    const aMatch = aNames.some((name) => name.includes(folded)) ? 0 : 1;
    const bMatch = bNames.some((name) => name.includes(folded)) ? 0 : 1;
    return aMatch - bMatch;
  });

  const eligibleSources = new Map(
    scopes.all.filter((source) => source.capabilities.has('detail')).map((source) => [source.key, source]),
  );
  const pickedSources = new Set<string>();
  const picked: Array<{ work: WorkRef; source: SourceInfo }> = [];
  for (const titleId of rankedIds.slice(0, 4)) {
    for (const work of jfox.titles.works(titleId)) {
      if (work.role !== 'video' || pickedSources.has(work.source)) continue;
      const source = eligibleSources.get(work.source);
      if (!source) continue;
      pickedSources.add(work.source);
      picked.push({ work, source });
      if (picked.length >= 3) break;
    }
    if (picked.length >= 3) break;
  }

  if (picked.length > 0) {
    await until(
      Promise.all(
        picked.map(async ({ work, source }) => {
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
  }
  return jfox.entities.resolveTargets(kind, value, scopes.all);
}

/**
 * One live search of one word, in each scope that has sources: absorbs what came back.
 * When `sort` maps to source-declared `searchFilters`, queries each source separately so
 * each upstream site returns its own sorted order, then fuses the lists.
 */
async function liveSearch(
  jfox: Jfox,
  call: InnerCall,
  word: string,
  limit: number,
  outcomes: Outcome[],
  session?: string,
  prevCursors?: ScopeCursors,
  sort?: TitleQuery['sort'],
): Promise<{ hits: Set<string>; failed: boolean; cursors: ScopeCursors }> {
  const scopes = searchScopes(jfox);
  const sourcePlans = scopes.all.map((source) => ({ source, ...resolveSearchSort(source, sort) }));
  const hasPerSourceFilters = sourcePlans.some((plan) => plan.filter !== undefined);
  const calls: Array<Promise<{ scope: 'all' | 'metadata'; sourceKey?: string; items: unknown[] | null; nextCursor: string | null }>> = [];
  if (scopes.all.length) {
    if (hasPerSourceFilters) {
      for (const plan of sourcePlans) {
        const prev = prevCursors?.bySource?.[plan.source.key];
        if (prevCursors !== undefined && !prev) continue;
        calls.push(
          searchCall(
            jfox,
            call,
            {
              query: word,
              scope: 'all',
              source: plan.source.key,
              limit: Math.min(limit, 36),
              ...(plan.filter ? { filters: plan.filter } : {}),
              ...(prev ? { cursor: prev } : {}),
            },
            session,
          ).then((res) => collect('all', res, plan.source.key)),
        );
      }
    } else if (prevCursors === undefined || prevCursors.all) {
      calls.push(
        searchCall(
          jfox,
          call,
          {
            query: word,
            scope: 'all',
            limit,
            sources: scopes.all.map((source) => source.key),
            ...(prevCursors?.all ? { cursor: prevCursors.all } : {}),
          },
          session,
        ).then((res) => collect('all', res)),
      );
    }
  }
  if (scopes.metadata.length && (prevCursors === undefined || prevCursors.metadata)) {
    calls.push(
      searchCall(
        jfox,
        call,
        {
          query: word,
          scope: 'metadata',
          limit,
          ...(prevCursors?.metadata ? { cursor: prevCursors.metadata } : {}),
        },
        session,
      ).then((res) => collect('metadata', res)),
    );
  }
  function collect(
    scope: 'all' | 'metadata',
    result: { items: unknown[] | null; outcomes: Outcome[]; nextCursor: string | null },
    sourceKey?: string,
  ) {
    outcomes.push(...result.outcomes);
    return { scope, sourceKey, items: result.items, nextCursor: result.nextCursor };
  }
  const answers = await Promise.all(calls);
  const perSourceLists: string[][] = [];
  const metaIds: string[] = [];
  let allCursor: string | null = null;
  let metaCursor: string | null = null;
  const bySource: Record<string, string | null> = {};
  for (const answer of answers) {
    if (!answer.items) continue;
    const absorbed = jfox.titles.absorb(answer.items, 1);
    if (answer.scope === 'metadata') {
      metaIds.push(...absorbed);
      metaCursor = answer.nextCursor;
    } else if (answer.sourceKey) {
      perSourceLists.push(absorbed);
      if (answer.nextCursor) bySource[answer.sourceKey] = answer.nextCursor;
    } else {
      perSourceLists.push(absorbed);
      allCursor = answer.nextCursor;
    }
  }
  const fused = fuseIdLists(perSourceLists, sort === 'popular' ? 'consensus' : 'interleave');
  const hits = new Set<string>([...fused, ...metaIds]);
  const cursors: ScopeCursors = hasPerSourceFilters
    ? { all: null, metadata: metaCursor, bySource }
    : { all: allCursor, metadata: metaCursor };
  return { hits, failed: answers.length > 0 && answers.every((answer) => answer.items === null), cursors };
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
    const revision = jfox.titles.revision;
    if (since === revision) return { revision, unchanged: true };
    const pool = jfox.titles.pool(kind).map((row) => ({ summary: jfox.titles.summary(row), features: jfox.titles.features(row) }));
    return {
      revision,
      unchanged: false,
      people: sortedUnique([...pool.flatMap((title) => title.summary.cast), ...jfox.entities.knownNames('person')]),
      series: sortedUnique([...pool.flatMap((title) => (title.summary.series ? [title.summary.series] : [])), ...jfox.entities.knownNames('series')]),
      directors: sortedUnique([...pool.flatMap((title) => (title.features.director ? [title.features.director] : [])), ...jfox.entities.knownNames('director')]),
      studios: sortedUnique([...pool.flatMap((title) => (title.features.studio ? [title.features.studio] : [])), ...jfox.entities.knownNames('studio')]),
      genres: sortedUnique(pool.flatMap((title) => title.features.genres)),
      codeLabels: sortedUnique(pool.flatMap((title) => (title.summary.code ? [parseCode(title.summary.code)?.code?.label ?? ''] : [])).filter(Boolean)),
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

    const categoryByKey = new Map<string, CategoryOption>();
    const orderedCategories =
      reqLang === 'en'
        ? [...liveCategories].sort((a, b) => Number(CJK_RE.test(a.label)) - Number(CJK_RE.test(b.label)))
        : liveCategories;
    for (const item of orderedCategories) {
      const key = cleanEntityDisplay(item.label).toLowerCase();
      if (!key || categoryByKey.has(key)) continue;
      categoryByKey.set(key, { label: item.label, source: item.source, value: item.value });
    }
    const pool = jfox.titles.pool(kind).map((row) => ({ summary: jfox.titles.summary(row), features: jfox.titles.features(row) }));
    for (const genre of sortedUnique(pool.flatMap((title) => title.features.genres))) {
      const label = cleanEntityDisplay(genre);
      if (reqLang === 'en' && CJK_RE.test(label)) continue;
      const key = label.toLowerCase();
      if (!key || categoryByKey.has(key)) continue;
      categoryByKey.set(key, { label });
    }
    const localStudios = [...pool.flatMap((title) => (title.features.studio ? [title.features.studio] : [])), ...jfox.entities.knownNames('studio')];
    const studios =
      kind === 'live-action'
        ? dedupeValues([...KNOWN_STUDIOS, ...liveMakers, ...localStudios], foldStudioKey)
        : dedupeValues(localStudios, foldStudioKey);
    const people = dedupePeopleWithAliases(
      [...liveActors, ...pool.flatMap((title) => title.summary.cast), ...jfox.entities.knownNames('person')].map(
        (label) => ({ label, source: '' }),
      ),
      (label) => jfox.entities.aliasesOf('person', label),
      reqLang,
    );
    const series = dedupeValues(
      [...pool.flatMap((title) => (title.summary.series ? [title.summary.series] : [])), ...jfox.entities.knownNames('series')].filter(
        (name) => name.trim().length > 0 && name.trim().length <= 48,
      ),
      foldEntityName,
    );
    const directors = dedupeValues(
      [...pool.flatMap((title) => (title.features.director ? [title.features.director] : [])), ...jfox.entities.knownNames('director')],
      foldEntityName,
    );
    const yearSet = new Set<number>();
    for (const title of pool) {
      const date = title.summary.releaseDate;
      if (date && /^\d{4}/.test(date)) yearSet.add(Number(date.slice(0, 4)));
    }
    const years = [...yearSet].sort((a, b) => b - a);
    return {
      categories: [...categoryByKey.values()],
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

    const needle = q.toLowerCase();
    const foldedNeedle = facet === 'studio' ? foldStudioKey(q) : foldEntityName(q);
    const pool = jfox.titles.pool(kind).map((row) => ({ summary: jfox.titles.summary(row), features: jfox.titles.features(row) }));
    const local =
      facet === 'studio'
        ? [
            ...(kind === 'live-action' ? KNOWN_STUDIOS : []),
            ...(jfox.makerCache?.items ?? []),
            ...pool.flatMap((title) => (title.features.studio ? [title.features.studio] : [])),
            ...jfox.entities.knownNames('studio'),
          ]
        : [
            ...(jfox.actorFacetCache?.items ?? []),
            ...pool.flatMap((title) => title.summary.cast),
            ...jfox.entities.knownNames('person'),
          ];
    const matchesLocal = (value: string) => {
      const lower = value.toLowerCase();
      if (lower.includes(needle)) return true;
      const f = facet === 'studio' ? foldStudioKey(value) : foldEntityName(value);
      return Boolean(foldedNeedle && f.includes(foldedNeedle));
    };
    const live =
      kind === 'live-action'
        ? (await until(loadLiveSearchFilter(jfox, call, facet === 'studio' ? 'maker' : 'actor', reqLang, session, q), jfox.now() + 8_000, jfox.now)) ?? []
        : [];
    const items = dedupeValues([...local.filter(matchesLocal), ...live], facet === 'studio' ? foldStudioKey : foldEntityName).slice(0, 60);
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
      const pool = jfox.titles.pool('live-action');
      const counts = new Map<string, { name: string; count: number }>();
      for (const row of pool) {
        for (const name of jfox.titles.summary(row).cast) {
          const clean = cleanEntityDisplay(name);
          const key = foldEntityName(clean);
          if (!key) continue;
          const prev = counts.get(key);
          if (prev) prev.count += 1;
          else counts.set(key, { name: clean, count: 1 });
        }
      }
      for (const name of jfox.entities.knownNames('person')) {
        const clean = cleanEntityDisplay(name);
        const key = foldEntityName(clean);
        if (key && !counts.has(key)) counts.set(key, { name: clean, count: 0 });
      }
      const needle = foldEntityName(q);
      const filtered = [...counts.values()]
        .filter((entry) => !needle || foldEntityName(entry.name).includes(needle) || entry.name.toLowerCase().includes(q.toLowerCase()))
        .sort((a, b) => (sort === 'count' ? b.count - a.count : 0) || a.name.localeCompare(b.name));
      const slice = filtered.slice(offset, offset + limit);
      const nextOffset = offset + slice.length;
      const hasMore = nextOffset < filtered.length;
      return {
        items: slice.map((entry) => ({
          name: entry.name,
          avatarUrl: null,
          ...(entry.count > 0 ? { workCount: entry.count } : {}),
        })),
        ...(hasMore ? { nextCursor: String(nextOffset) } : {}),
        hasMore,
      };
    }

    let cursorSources: ActressCursorSource[];
    let seen: Set<string>;
    if (rawCursor) {
      const held = jfox.actressCursors.get(rawCursor);
      if (!held || held.expiresAt <= jfox.now()) {
        if (held) jfox.actressCursors.delete(rawCursor);
        return { items: [], hasMore: false };
      }
      seen = new Set(held.seen);
      cursorSources = held.sources.map((src) => ({ ...src }));
    } else {
      seen = new Set<string>();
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
    const isNew = (raw: unknown) => {
      const { title, name } = record(raw);
      const key = foldEntityName(cleanEntityDisplay(typeof title === 'string' ? title : typeof name === 'string' ? name : ''));
      return key !== '' && !seen.has(key);
    };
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
            const answer = await call('GET', '/api/v1/rankings?' + qs.toString());
            if (cursorLost(srcState.upstreamCursor, answer)) {
              // From the first page again, past everyone who was shown (`seen`).
              srcState.upstreamCursor = undefined;
              reread = true;
              continue;
            }
            const res = await sourceCall(jfox, source, Promise.resolve(answer), session);
            if (!res.ok) {
              outcomes.push(res.outcome);
              break;
            }
            const page = record(res.json.page);
            const next = typeof page.nextCursor === 'string' && page.nextCursor ? page.nextCursor : undefined;
            srcState.upstreamCursor = next;
            srcState.done = !next;
            const items = list(res.json.items);
            if (!reread || !next || items.some(isNew)) return { sourceKey: source.key, items };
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

    const { items, keysToMark } = mergeActressRankingAnswers(answers, jfox.entities, reqLang, sort, seen);
    for (const key of keysToMark) seen.add(key);

    const hasMore = cursorSources.some((src) => !src.done && Boolean(src.upstreamCursor));
    const nextCursor = hasMore
      ? jfox.rememberActressCursor({
          seen,
          sources: cursorSources,
          expiresAt: jfox.now() + CURSOR_TTL_MS,
        })
      : undefined;
    return {
      items,
      ...(nextCursor ? { nextCursor } : {}),
      hasMore,
    };
  }, any);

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
    const budget = rawCursor === undefined && rawFeed === undefined && rawCategory === undefined ? 1 : 24;
    const call = hooks.inner(app, request, reply, { budget });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);

    if (rawCursor !== undefined) {
      const state = jfox.homeCursors.get(rawCursor);
      if (!state || state.kind !== kind || state.expiresAt <= jfox.now()) {
        if (state) jfox.homeCursors.delete(rawCursor);
        return { latest: [], chart: [] };
      }
      const collected: ReturnType<typeof jfox.titles.summary>[] = [];
      if (state.buffered && state.buffered.length > 0) {
        while (state.buffered.length > 0 && collected.length < 24) {
          const item = state.buffered.shift()!;
          if (state.seen.has(item.id)) continue;
          state.seen.add(item.id);
          const freshRow = jfox.titles.resolve(item.id);
          collected.push(freshRow ? jfox.titles.summary(freshRow) : item);
        }
      }
      const outcomes: Outcome[] = [];
      let calls = 24;
      if (collected.length < 12) {
        for (const entry of state.sources) {
          if (entry.done) continue;
          const sourceInfo = jfox.sources().get(entry.source);
          if (!sourceInfo || !sourceInfo.enabled) {
            entry.done = true;
            continue;
          }
          let hops = entry.upstreamCursor === undefined ? 2 : 1;
          while (hops-- > 0 && calls-- > 0 && !entry.done) {
            const search = new URLSearchParams({ source: entry.source, limit: String(HOME_LIMIT) });
            if (entry.feed) search.set('feed', entry.feed);
            if (entry.filters) search.set('filters', JSON.stringify(entry.filters));
            if (entry.upstreamCursor) search.set('cursor', entry.upstreamCursor);
            const answer = await call('GET', '/api/v1/works?' + search.toString());
            if (cursorLost(entry.upstreamCursor, answer)) {
              // From the first page again, past everything that was shown (`seen`).
              entry.upstreamCursor = undefined;
              hops = REREAD_PAGES;
              continue;
            }
            const page = await sourceCall(jfox, sourceInfo, Promise.resolve(answer), session);
            if (!page.ok) {
              outcomes.push(page.outcome);
              break;
            }
            const nextUp = record(page.json.page).nextCursor;
            entry.upstreamCursor = typeof nextUp === 'string' && nextUp ? nextUp : undefined;
            if (!entry.upstreamCursor) entry.done = true;
            const absorbed = jfox.titles.absorb(list(page.json.items), 1);
            let added = 0;
            for (const titleId of absorbed) {
              if (entry.noteLabel) jfox.titles.noteEditions(titleId, [entry.noteLabel]);
              if (state.seen.has(titleId)) continue;
              const row = jfox.titles.resolve(titleId);
              if (!row || row.kind !== kind) continue;
              state.seen.add(titleId);
              collected.push(jfox.titles.summary(row));
              added++;
            }
            if (added > 0) break;
          }
        }
      }
      if (collected.length === 0 && outcomes.length > 0) {
        state.expiresAt = jfox.now() + CURSOR_TTL_MS;
        throw nothingSucceeded(outcomes);
      }
      const hasMore = (state.buffered?.length ?? 0) > 0 || state.sources.some((entry) => !entry.done);
      if (hasMore) {
        state.expiresAt = jfox.now() + CURSOR_TTL_MS;
        return { latest: collected, chart: [], nextCursor: rawCursor };
      }
      jfox.homeCursors.delete(rawCursor);
      return { latest: collected, chart: [] };
    }

    const feeds = availableHomeFeeds(jfox, kind);

    if (rawCategory !== undefined) {
      const reqLang = localeKey(request.headers['x-jfox-locale']);
      const liveCategories = (await until(loadLiveCategories(jfox, call, session, reqLang), jfox.now() + 12_000, jfox.now)) ?? [];
      const matched = liveCategories.filter((item) => item.label === rawCategory);
      const seen = new Set<string>();
      const collected: ReturnType<typeof jfox.titles.summary>[] = [];
      const sourcesWithNext: HomeCursorSource[] = [];
      if (matched.length > 0) {
        for (const target of matched) {
          const sourceInfo = jfox.sources().get(target.source);
          if (!sourceInfo || !sourceInfo.enabled) continue;
          const filters = { [target.filterKey]: target.value };
          const qs = new URLSearchParams({
            source: target.source,
            feed: target.feed,
            filters: JSON.stringify(filters),
            limit: String(HOME_LIMIT),
          });
          const page = await sourceCall(jfox, sourceInfo, call('GET', '/api/v1/works?' + qs.toString()), session);
          if (!page.ok) continue;
          for (const titleId of jfox.titles.absorb(list(page.json.items), 1)) {
            if (seen.has(titleId)) continue;
            jfox.titles.noteEditions(titleId, [rawCategory]);
            const row = jfox.titles.resolve(titleId);
            if (!row || row.kind !== kind) continue;
            seen.add(titleId);
            if (collected.length < HOME_LIMIT) collected.push(jfox.titles.summary(row));
          }
          const nextUp = record(page.json.page).nextCursor;
          if (typeof nextUp === 'string' && nextUp) {
            sourcesWithNext.push({
              source: target.source,
              feed: target.feed,
              filters,
              upstreamCursor: nextUp,
              done: false,
            });
          }
        }
      } else {
        for (const row of jfox.titles.pool(kind)) {
          if (jfox.titles.features(row).genres.includes(rawCategory)) {
            collected.push(jfox.titles.summary(row));
            if (collected.length >= HOME_LIMIT) break;
          }
        }
      }
      const nextCursor =
        sourcesWithNext.length > 0
          ? jfox.rememberHomeCursor({ kind, seen, sources: sourcesWithNext, expiresAt: jfox.now() + CURSOR_TTL_MS })
          : undefined;
      return {
        latest: collected,
        chart: [],
        ...(nextCursor ? { nextCursor } : {}),
        ...(feeds.length > 1 ? { feeds } : {}),
      };
    }

    if (rawFeed !== undefined) {
      const seen = new Set<string>();
      const collected: ReturnType<typeof jfox.titles.summary>[] = [];
      const sourcesWithNext: HomeCursorSource[] = [];
      for (const sourceInfo of jfox.sources().values()) {
        if (!sourceInfo.enabled || sourceInfo.role !== 'video') continue;
        if (kind === 'live-action' && !sourceInfo.liveAction) continue;
        if (!jfox.capabilities.browserSources && sourceInfo.browserMode) continue;
        if (!sourceInfo.feeds.includes(rawFeed)) continue;
        const qs = new URLSearchParams({ source: sourceInfo.key, feed: rawFeed, limit: String(HOME_LIMIT) });
        const page = await sourceCall(jfox, sourceInfo, call('GET', '/api/v1/works?' + qs.toString()), session);
        if (!page.ok) continue;
        const absorbed = jfox.titles.absorb(list(page.json.items), 1);
        if (rawFeed === 'hot' || rawFeed === 'today-hot' || rawFeed === 'monthly-hot') {
          jfox.recordHotFeed(sourceInfo.key, rawFeed, absorbed);
        }
        for (const titleId of absorbed) {
          if (seen.has(titleId)) continue;
          const row = jfox.titles.resolve(titleId);
          if (!row || row.kind !== kind) continue;
          seen.add(titleId);
          if (collected.length < HOME_LIMIT) collected.push(jfox.titles.summary(row));
        }
        const nextUp = record(page.json.page).nextCursor;
        if (typeof nextUp === 'string' && nextUp) {
          sourcesWithNext.push({ source: sourceInfo.key, feed: rawFeed, upstreamCursor: nextUp, done: false });
        }
      }
      const nextCursor =
        sourcesWithNext.length > 0
          ? jfox.rememberHomeCursor({ kind, seen, sources: sourcesWithNext, expiresAt: jfox.now() + CURSOR_TTL_MS })
          : undefined;
      return {
        latest: collected,
        chart: [],
        ...(nextCursor ? { nextCursor } : {}),
        ...(feeds.length > 1 ? { feeds } : {}),
      };
    }

    const answer = await call('GET', '/api/v1/discovery?limit=' + HOME_LIMIT);
    if (answer.status !== 200) {
      feedsFailed(jfox, answer);
      return { latest: [], chart: [] };
    }
    const shelves = list(record(answer.json).shelves);
    const items = shelves.flatMap((shelf) => list(record(shelf).items));
    const latest = jfox.titles
      .absorb(items, 1)
      .map((id) => jfox.titles.resolve(id))
      .filter((row): row is Row => row !== undefined && row.kind === kind)
      .slice(0, HOME_LIMIT)
      .map((row) => jfox.titles.summary(row));
    const installed = jfox.sources();
    const sourcesWithNext: HomeCursorSource[] = [];
    const trackedSources = new Set<string>();
    for (const rawShelf of shelves) {
      const shelf = record(rawShelf);
      if (shelf.hasNext !== true || typeof shelf.source !== 'string' || trackedSources.has(shelf.source)) continue;
      const info = installed.get(shelf.source);
      if (!info || !info.enabled || (kind === 'live-action' && !info.liveAction)) continue;
      trackedSources.add(shelf.source);
      sourcesWithNext.push({
        source: shelf.source,
        feed: typeof shelf.feedKey === 'string' && shelf.feedKey ? shelf.feedKey : undefined,
        upstreamCursor: undefined,
        done: false,
      });
    }
    if (latest.length > 0 && sourcesWithNext.length > 0) {
      const nextCursor = jfox.rememberHomeCursor({
        kind,
        seen: new Set(latest.map((item) => item.id)),
        sources: sourcesWithNext,
        expiresAt: jfox.now() + CURSOR_TTL_MS,
      });
      return { latest, chart: [], nextCursor, ...(feeds.length > 1 ? { feeds } : {}) };
    }
    return { latest, chart: [], ...(feeds.length > 1 && latest.length > 0 ? { feeds } : {}) };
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

    const allEligible = [...jfox.sources().values()].filter(
      (source) =>
        source.enabled &&
        source.role === 'video' &&
        (kind !== 'live-action' || source.liveAction) &&
        (jfox.capabilities.browserSources || !source.browserMode),
    );
    const eligible = rawSource ? allEligible.filter((source) => source.key === rawSource) : allEligible;
    if (!eligible.length) return { todayHot: [], shelves: [], studios: [] };

    const cacheKey = kind + ':' + (rawSource ?? 'all') + ':' + reqLang;
    const fp = fingerprint(eligible);
    const cached = jfox.homeShelvesCache.get(cacheKey);
    if (cached && cached.fingerprint === fp && jfox.now() - cached.at < WORD_TTL_MS) {
      return materializeHomeShelves(jfox, kind, cached, popularStudios(jfox, kind, eligible, 10));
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
      const cursorSources: HomeCursorSource[] = [];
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
              cursorSources.push({
                source: source.key,
                feed: feedKey,
                ...(noteLabel ? { noteLabel } : {}),
                upstreamCursor: nextUp,
                done: false,
              });
            }
          } catch {
            // One failing source never blocks merged shelves.
          }
        }),
      );
      const merged = interleaveTitleLists(perSource, HOME_LIMIT);
      if (!merged.length) return null;
      return {
        id: laneId,
        title: laneTitle,
        kind: 'feed',
        key: laneKey,
        titles: merged,
        ...(noteLabel ? { noteLabel } : {}),
        sources: cursorSources,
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
    const coveredLabels = new Set<string>();
    if (activeFeedSpecs.some((spec) => spec.feedKey === 'chinese')) {
      for (const label of ['中文字幕', 'chinese subtitle', 'chinese subtitles']) coveredLabels.add(label.toLowerCase());
    }
    if (activeFeedSpecs.some((spec) => spec.feedKey === 'uncensored')) {
      for (const label of ['无码', '無碼', '無碼解放', 'uncensored', 'uncensored leak', 'モザイク破壊', '無修正']) {
        coveredLabels.add(label.toLowerCase());
      }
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
    const seenLabels = new Set<string>();
    for (const item of rawCatList) {
      if (!eligibleKeys.has(item.source)) continue;
      const lowered = item.label.trim().toLowerCase();
      if (coveredLabels.has(lowered) || seenLabels.has(lowered)) continue;
      seenLabels.add(lowered);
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
              title: target.label,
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
    return materializeHomeShelves(jfox, kind, entry, popularStudios(jfox, kind, eligible, 10));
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
    const call = hooks.inner(app, request, reply, { budget: 16 });
    const session = hooks.sessionOf(request, reply);
    const deadline = jfox.now() + 15_000;

    let state: SimilarCursorEntry | undefined = rawCursor ? jfox.similarCursors.get(rawCursor) : undefined;
    if (!state || state.titleId !== titleId || state.expiresAt <= jfox.now()) {
      if (rawCursor && state) jfox.similarCursors.delete(rawCursor);
      const features = jfox.titles.features(row);
      const tasks: SimilarTask[] = [];
      for (const actor of features.cast.slice(0, 2)) {
        tasks.push({ kind: 'sameCast', name: actor, done: false });
      }
      if (features.genres.length > 0) {
        const reqLang = localeKey(request.headers['x-jfox-locale']);
        const liveCats = (await until(loadLiveCategories(jfox, call, session, reqLang), deadline, jfox.now)) ?? [];
        const genericLabels = new Set(['中文字幕', '無碼', '无码', '無碼流出', '无码流出', '英文字幕']);
        const matchedCats = liveCats
          .filter((cat) => features.genres.includes(cat.label))
          .sort((a, b) => Number(genericLabels.has(a.label)) - Number(genericLabels.has(b.label)));
        const seenLabels = new Set<string>();
        for (const cat of matchedCats) {
          if (seenLabels.has(cat.label)) continue;
          seenLabels.add(cat.label);
          tasks.push({ kind: 'sameGenres', genre: cat.label, target: cat, done: false });
          if (seenLabels.size >= 3) break;
        }
      }
      if (features.studio) {
        for (const prefix of (studioSearchPrefixes(features.studio) ?? []).slice(0, 2)) {
          tasks.push({ kind: 'sameStudio', name: features.studio, prefix, done: false });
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

    const relatedIds = absorbStoredRelated(jfox, titleId, session);
    const collected: SimilarWireItem[] = [];
    for (const relId of relatedIds) {
      if (collected.length >= limit) break;
      if (state.seen.has(relId)) continue;
      const relRow = jfox.titles.resolve(relId);
      if (!relRow || relRow.kind !== kind) continue;
      state.seen.add(relId);
      collected.push({ title: jfox.titles.summary(relRow), match: { kind: 'related' } });
    }

    const outcomes: Outcome[] = [];
    let iterations = 0;
    while (collected.length < limit && jfox.now() < deadline && iterations++ < 10) {
      const task = state.tasks.find((entry) => !entry.done);
      if (!task) break;
      if (task.kind === 'sameCast' || task.kind === 'sameStudio') {
        const entityTargets = task.kind === 'sameCast' ? jfox.entities.resolveTargets('person', task.name, searchScopes(jfox).all) : [];
        const result = await until(
          entityTargets.length > 0
            ? liveEntitySearch(jfox, call, entityTargets, 24, outcomes, session, task.cursors, 'popular')
            : liveSearch(jfox, call, task.kind === 'sameCast' ? task.name : task.prefix, 24, outcomes, session, task.cursors),
          deadline,
          jfox.now,
        );
        if (!result || result.failed) {
          (task as { done: boolean }).done = true;
          continue;
        }
        (task as { cursors?: ScopeCursors }).cursors = result.cursors;
        if (!hasMoreCursors(result.cursors)) {
          (task as { done: boolean }).done = true;
        }
        const match: SimilarMatchHint =
          task.kind === 'sameCast' ? { kind: 'sameCast', name: task.name } : { kind: 'sameStudio', name: task.name };
        for (const hitId of result.hits) {
          if (state.seen.has(hitId)) continue;
          const hitRow = jfox.titles.resolve(hitId);
          if (!hitRow || hitRow.kind !== kind) continue;
          state.seen.add(hitId);
          collected.push({ title: jfox.titles.summary(hitRow), match });
          if (collected.length >= limit) break;
        }
      } else {
        const sourceInfo = jfox.sources().get(task.target.source);
        if (!sourceInfo || !sourceInfo.enabled) {
          (task as { done: boolean }).done = true;
          continue;
        }
        const qs = new URLSearchParams({
          source: task.target.source,
          feed: task.target.feed,
          filters: JSON.stringify({ [task.target.filterKey]: task.target.value }),
          limit: String(HOME_LIMIT),
        });
        if (task.cursor) qs.set('cursor', task.cursor);
        const answer = await until(call('GET', '/api/v1/works?' + qs.toString()), deadline, jfox.now);
        if (answer && cursorLost(task.cursor, answer)) {
          (task as { cursor?: string }).cursor = undefined;
          continue;
        }
        const page = answer && (await sourceCall(jfox, sourceInfo, Promise.resolve(answer), session));
        if (!page || !page.ok) {
          (task as { done: boolean }).done = true;
          continue;
        }
        const nextUp = record(page.json.page).nextCursor;
        const nextStr = typeof nextUp === 'string' && nextUp ? nextUp : undefined;
        (task as { cursor?: string }).cursor = nextStr;
        if (!nextStr) (task as { done: boolean }).done = true;
        const match: SimilarMatchHint = { kind: 'sameGenres', genre: task.genre };
        for (const hitId of jfox.titles.absorb(list(page.json.items), 1)) {
          jfox.titles.noteEditions(hitId, [task.genre]);
          if (state.seen.has(hitId)) continue;
          const hitRow = jfox.titles.resolve(hitId);
          if (!hitRow || hitRow.kind !== kind) continue;
          state.seen.add(hitId);
          collected.push({ title: jfox.titles.summary(hitRow), match });
          if (collected.length >= limit) break;
        }
      }
    }

    const hasMore = relatedIds.some((relId) => !state.seen.has(relId)) || state.tasks.some((t) => !t.done);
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
    const call = hooks.inner(app, request, reply, { budget: 24 });
    const session = hooks.sessionOf(request, reply);
    noStore(reply);
    const scopes = searchScopes(jfox);
    const usesUpstreamSort = scopes.all.some((source) => resolveSearchSort(source, search.sort).filter !== undefined);
    const sortTag = usesUpstreamSort && (search.sort === 'popular' || search.sort === 'newest') ? search.sort : 'default';
    const prints = { all: fingerprint(scopes.all), metadata: fingerprint(scopes.metadata) };
    const cacheKey = (word: string) =>
      [scopes.all.length ? 'all' : '', scopes.metadata.length ? 'metadata' : ''].join('+') +
      '\n' +
      [prints.all, prints.metadata].filter(Boolean).join(',') +
      '\n' +
      word +
      (sortTag === 'default' ? '' : '\n' + sortTag);
    const limit = search.limit ?? 50;
    const offset = search.offset ?? 0;
    const targetCount = Math.min(Math.max(limit + offset, SEARCH_LIVE_LIMIT), MAX_LIVE_TARGET);

    const wantedGenres = [
      ...new Set(
        search.tokens
          .filter((token): token is Extract<typeof token, { type: 'genre' }> => token.type === 'genre' && !token.negated)
          .map((token) => token.value),
      ),
    ];
    if (wantedGenres.length && !jfox.categoryCache && scopes.all.length) {
      await until(loadLiveCategories(jfox, call, session, localeKey(request.headers['x-jfox-locale'])), deadline, jfox.now);
    }
    const categoryTargets = new Map<string, LiveCategoryTarget[]>();
    if (wantedGenres.length && jfox.categoryCache) {
      for (const genre of wantedGenres) {
        const matched = jfox.categoryCache.items.filter((item) => item.label === genre);
        if (matched.length) categoryTargets.set(genre, matched);
      }
    }
    const catCacheKey = (target: LiveCategoryTarget) => {
      const sourceInfo = jfox.sources().get(target.source);
      return 'cat:' + target.source + ':' + target.value + '\n' + (sourceInfo ? sourceInfo.key + '@' + sourceInfo.version : target.source);
    };

    const nonCategoryTokens = search.tokens.filter(
      (token) => !(token.type === 'genre' && !token.negated && categoryTargets.has(token.value)),
    );
    const outcomes: Outcome[] = [];
    const taxonomyCapable = isTaxonomyCapable(scopes.all);
    const entityTargets = new Map<string, { kind: EntityKind; value: string; targets: Array<{ source: SourceInfo; category: string }> }>();
    const strictFallback = new Set<string>();
    const entitySortTag = usesUpstreamSort && (search.sort === 'popular' || search.sort === 'newest') ? search.sort : 'default';
    const entityCacheKey = (kind: EntityKind, value: string, targets: readonly { source: SourceInfo }[]) =>
      'ent:' +
      kind +
      ':' +
      foldEntityName(value) +
      '\n' +
      fingerprint(targets.map((target) => target.source)) +
      (entitySortTag === 'default' ? '' : '\n' + entitySortTag);

    if (taxonomyCapable) {
      const wantedEntities = nonCategoryTokens.filter(
        (token): token is Extract<typeof token, { type: EntityKind }> => !token.negated && ENTITY_TYPES.has(token.type),
      );
      const seenEntityKeys = new Set<string>();
      for (const token of wantedEntities) {
        const ekey = token.type + '\0' + token.value;
        if (seenEntityKeys.has(ekey)) continue;
        seenEntityKeys.add(ekey);
        let targets = jfox.entities.resolveTargets(token.type, token.value, scopes.all);
        if (targets.length === 0) {
          targets = await bootstrapEntityTargets(jfox, call, token.type, token.value, scopes, outcomes, session, deadline);
        }
        if (targets.length > 0) {
          entityTargets.set(ekey, { kind: token.type, value: token.value, targets });
        } else if (token.type === 'person') {
          strictFallback.add(ekey);
        }
      }
    }

    const fuzzyTokens = nonCategoryTokens.filter(
      (token) => !(!token.negated && ENTITY_TYPES.has(token.type) && entityTargets.has(token.type + '\0' + (token as { value: string }).value)),
    );
    const words = scopes.all.length || scopes.metadata.length ? liveWords(fuzzyTokens, (code) => jfox.titles.keyOf(code)) : [];
    const wantedWordList = liveWords(
      fuzzyTokens.filter((token) => !token.negated),
      (code) => jfox.titles.keyOf(code),
    );
    const wantedStudios = new Set(
      fuzzyTokens
        .filter((token): token is Extract<typeof token, { type: 'studio' }> => token.type === 'studio' && !token.negated)
        .map((token) => token.value),
    );

    const hits = new Map<string, Set<string>>();
    const categoryHits = new Map<string, Set<string>>();
    const entityHits = new Map<string, Set<string>>();
    const live: Array<{ word: string; nextCursors?: ScopeCursors }> = [];
    for (const word of words) {
      const key = cacheKey(word);
      const cached = jfox.words.get(key);
      if (cached && jfox.now() - cached.at < WORD_TTL_MS) {
        hits.set(word, new Set(cached.hits));
        if (limit > 0 && cached.hits.length < targetCount && hasMoreCursors(cached.cursors)) {
          live.push({ word, nextCursors: cached.cursors });
        }
      } else {
        live.push({ word });
      }
    }

    const entityLive: Array<{ ekey: string; kind: EntityKind; value: string; targets: Array<{ source: SourceInfo; category: string }>; nextCursors?: ScopeCursors }> = [];
    for (const [ekey, spec] of entityTargets) {
      const key = entityCacheKey(spec.kind, spec.value, spec.targets);
      const cached = jfox.words.get(key);
      if (cached && jfox.now() - cached.at < WORD_TTL_MS) {
        entityHits.set(ekey, new Set(cached.hits));
        if (limit > 0 && cached.hits.length < targetCount && hasMoreCursors(cached.cursors)) {
          entityLive.push({ ekey, ...spec, nextCursors: cached.cursors });
        }
      } else {
        entityLive.push({ ekey, ...spec });
      }
    }

    const catLive: Array<{ genre: string; target: LiveCategoryTarget; nextCursor?: string }> = [];
    for (const [genre, targets] of categoryTargets) {
      const set = new Set<string>();
      categoryHits.set(genre, set);
      for (const target of targets) {
        const key = catCacheKey(target);
        const cached = jfox.words.get(key);
        if (cached && jfox.now() - cached.at < WORD_TTL_MS) {
          for (const id of cached.hits) set.add(id);
          if (limit > 0 && cached.hits.length < targetCount && cached.cursors?.all) {
            catLive.push({ genre, target, nextCursor: cached.cursors.all });
          }
        } else {
          catLive.push({ genre, target });
        }
      }
    }

    // Warm hot feeds when browsing popular titles without words, genres or exact entities.
    if (search.sort === 'popular' && words.length === 0 && wantedGenres.length === 0 && entityTargets.size === 0 && scopes.all.length > 0) {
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

    let failedWords = 0;
    // What happened to the asked sources' caches meanwhile (see Jfox.stamp).
    const stamps = () => [...scopes.all, ...scopes.metadata].map((source) => JSON.stringify(jfox.stamp(source.key))).join(',');
    // Words not back by the deadline stay uncached; what they find is still absorbed.
    let late = false;
    const searchedWords = inBatches(live, 2, async ({ word, nextCursors }) => {
      const before = stamps();
      const merged = new Set(hits.get(word) ?? []);
      let cursors = nextCursors;
      let wordFailed = false;
      const maxRounds = cursors ? 3 : 1;
      const studioPrefixes = wantedStudios.has(word) ? studioSearchPrefixes(word) : undefined;
      if (studioPrefixes && studioPrefixes.length > 1 && !cursors) {
        const results = await Promise.all(
          studioPrefixes.slice(0, 3).map((prefix) => liveSearch(jfox, call, prefix, SEARCH_LIVE_LIMIT, outcomes, session, undefined, search.sort)),
        );
        for (const result of results) {
          if (!result.failed) {
            for (const id of result.hits) merged.add(id);
          }
        }
        cursors = results[0]?.cursors;
        if (results.every((r) => r.failed)) {
          wordFailed = merged.size === 0;
        }
        hits.set(word, merged);
      } else {
        const queryWord = studioPrefixes?.[0] ?? word;
        for (let round = 0; round < maxRounds; round++) {
          if (round > 0 && (late || jfox.now() >= deadline)) break;
          const result = await liveSearch(jfox, call, queryWord, SEARCH_LIVE_LIMIT, outcomes, session, cursors, search.sort);
          if (result.failed) {
            wordFailed = round === 0 && merged.size === 0;
            cursors = undefined;
            break;
          }
          for (const id of result.hits) merged.add(id);
          cursors = result.cursors;
          hits.set(word, merged);
          if (merged.size >= targetCount || !hasMoreCursors(cursors)) break;
        }
      }
      if (late) return;
      if (wordFailed) failedWords++;
      else if (stamps() === before) jfox.rememberWord(cacheKey(word), { at: jfox.now(), hits: [...merged], cursors });
      hits.set(word, merged);
    });

    const searchedCategories = inBatches(catLive, 2, async ({ genre, target, nextCursor }) => {
      const sourceInfo = jfox.sources().get(target.source);
      if (!sourceInfo || !sourceInfo.enabled) return;
      const before = JSON.stringify(jfox.stamp(sourceInfo.key));
      const key = catCacheKey(target);
      const merged = new Set(jfox.words.get(key)?.hits ?? []);
      const genreSet = categoryHits.get(genre) ?? new Set<string>();
      categoryHits.set(genre, genreSet);
      let cursor: string | null = nextCursor ?? null;
      let catFailed = false;
      const maxRounds = nextCursor ? 3 : 1;
      for (let round = 0; round < maxRounds; round++) {
        if (round > 0 && (late || jfox.now() >= deadline)) break;
        const qs = new URLSearchParams({
          source: target.source,
          feed: target.feed,
          filters: JSON.stringify({ [target.filterKey]: target.value }),
          limit: String(SEARCH_LIVE_LIMIT),
        });
        if (cursor) qs.set('cursor', cursor);
        const page = await sourceCall(jfox, sourceInfo, call('GET', '/api/v1/works?' + qs.toString()), session);
        if (!page.ok) {
          outcomes.push(page.outcome);
          catFailed = round === 0 && merged.size === 0;
          cursor = null;
          break;
        }
        for (const id of jfox.titles.absorb(list(page.json.items), 1)) {
          jfox.titles.noteEditions(id, [genre]);
          merged.add(id);
          genreSet.add(id);
        }
        const nextUp = record(page.json.page).nextCursor;
        cursor = typeof nextUp === 'string' && nextUp ? nextUp : null;
        if (merged.size >= targetCount || !cursor) break;
      }
      if (late) return;
      if (catFailed) failedWords++;
      else if (JSON.stringify(jfox.stamp(sourceInfo.key)) === before) {
        jfox.rememberWord(key, { at: jfox.now(), hits: [...merged], cursors: { all: cursor, metadata: null } });
      }
    });

    const searchedEntities = inBatches(entityLive, 2, async ({ ekey, kind, value, targets, nextCursors }) => {
      const before = targets.map((target) => JSON.stringify(jfox.stamp(target.source.key))).join(',');
      const key = entityCacheKey(kind, value, targets);
      const merged = new Set(entityHits.get(ekey) ?? []);
      let cursors = nextCursors;
      let entityFailed = false;
      const maxRounds = cursors ? 3 : 1;
      for (let round = 0; round < maxRounds; round++) {
        if (round > 0 && (late || jfox.now() >= deadline)) break;
        const result = await liveEntitySearch(jfox, call, targets, SEARCH_LIVE_LIMIT, outcomes, session, cursors, search.sort);
        if (result.failed) {
          entityFailed = round === 0 && merged.size === 0;
          cursors = undefined;
          break;
        }
        for (const id of result.hits) merged.add(id);
        cursors = result.cursors;
        entityHits.set(ekey, merged);
        if (merged.size >= targetCount || !hasMoreCursors(cursors)) break;
      }
      if (late) return;
      if (entityFailed) failedWords++;
      else if (targets.map((target) => JSON.stringify(jfox.stamp(target.source.key))).join(',') === before) {
        jfox.rememberWord(key, { at: jfox.now(), hits: [...merged], cursors });
      }
      entityHits.set(ekey, merged);
    });

    if ((await until(Promise.all([searchedWords, searchedCategories, searchedEntities]), deadline, jfox.now)) === undefined) late = true;
    const unfinished =
      live.filter(({ word }) => !hits.has(word)).length +
      catLive.filter(({ target }) => !jfox.words.has(catCacheKey(target))).length +
      entityLive.filter(({ ekey }) => !entityHits.has(ekey)).length;
    const totalLive = live.length + catLive.length + entityLive.length;
    const rankLists = [
      ...wantedWordList.map((word) => [...(hits.get(word) ?? [])]),
      ...[...entityHits.values()].map((set) => [...set]),
      ...[...categoryHits.values()].map((set) => [...set]),
    ].filter((ids) => ids.length > 0);
    const liveRank = new Map<string, number>();
    if (rankLists.length > 0) {
      fuseIdLists(rankLists, search.sort === 'popular' ? 'consensus' : 'interleave').forEach((id, index) => {
        liveRank.set(id, index);
      });
    }
    const ranking: SearchRanking = {
      ...(liveRank.size > 0 ? { liveRank } : {}),
      liveSortedNewest:
        search.sort === 'newest' &&
        (wantedWordList.length > 0 || entityTargets.size > 0) &&
        scopes.all.some((source) => resolveSearchSort(source, 'newest').nativeSorted),
      entity: {
        ...(entityHits.size > 0 ? { entityHits } : {}),
        ...(strictFallback.size > 0 ? { strictFallback } : {}),
        aliasesOf: (kind, value) => jfox.entities.aliasesOf(kind, value),
      },
    };
    const result = searchIndex(
      indexed(jfox, jfox.titles.pool('live-action').concat(jfox.titles.pool('animation'))),
      search,
      hits,
      (code) => jfox.titles.keyOf(code),
      categoryHits,
      ranking,
    );
    if (totalLive && failedWords + unfinished === totalLive && result.total === 0) throw nothingSucceeded(outcomes);
    const hasMoreWords = words.some((word) => {
      const entry = jfox.words.get(cacheKey(word));
      return Boolean(entry && entry.hits.length < MAX_LIVE_TARGET && hasMoreCursors(entry.cursors));
    });
    const hasMoreCats = [...categoryTargets.values()].some((targets) =>
      targets.some((target) => {
        const entry = jfox.words.get(catCacheKey(target));
        return Boolean(entry && entry.hits.length < MAX_LIVE_TARGET && entry.cursors?.all);
      }),
    );
    const hasMoreEntities = [...entityTargets.values()].some((spec) => {
      const entry = jfox.words.get(entityCacheKey(spec.kind, spec.value, spec.targets));
      return Boolean(entry && entry.hits.length < MAX_LIVE_TARGET && hasMoreCursors(entry.cursors));
    });
    const hasMore = limit > 0 && (hasMoreWords || hasMoreCats || hasMoreEntities);
    return { ...result, ...(hasMore ? { hasMore: true } : {}) };
  }, any);
}

