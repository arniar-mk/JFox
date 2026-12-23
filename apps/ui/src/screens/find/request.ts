import { decodeTokens, encodeTokens } from '../../data/filters';
import { nameKey, nameOf, namesOf, sameName } from '../../data/names';
import type {
  ContentKind,
  FilterToken,
  FollowKind,
  FollowTarget,
  TitleQuery,
  TitleSearchResult,
} from '../../data/types';
import { t, tKind, type PlainMessageKey } from '../../i18n';
import { followLabel } from '../../i18n/content';
import { formatCount, languageName, similarKind } from '../../i18n/format';
import { buildHref } from '../../lib/routes';

/*
 * What Find is showing lives in the address, so that Back, a reload and a
 * link opened on the phone all restore it:
 *
 *   #/find?q=<the request as typed>&f=<tokens>&tab=lines&sort=newest
 *
 * `q` without `f` is a request that has not been read yet: the screen asks
 * the interpreter and writes the answer back as `f`. From then on the tokens
 * are the truth. Editing them rewrites `f` and `q` together (`q` becomes
 * `phraseFor` the tokens that are left), so the search field, which shows
 * `q`, never says more than the tokens do, and sending it again asks for the
 * same. This file is the pure half of that: reading, writing and editing.
 */

export type FindTab = 'titles' | 'lines';
export type FindSort = NonNullable<TitleQuery['sort']>;

export const FIND_SORTS: readonly FindSort[] = ['relevance', 'popular', 'newest', 'longest', 'shortest', 'dialogue'];

export interface FindRequest {
  /** The request as typed. Empty when the tokens came from somewhere else (a follow in the sidebar). */
  readonly text: string;
  /** `null`: `text` is waiting to be interpreted. */
  readonly tokens: readonly FilterToken[] | null;
  /** `null`: not chosen by the user; the results decide. */
  readonly tab: FindTab | null;
  /** `null`: not chosen by the user. */
  readonly sort: FindSort | null;
}

const isSort = (value: string | undefined): value is FindSort =>
  value !== undefined && (FIND_SORTS as readonly string[]).includes(value);

/** Reads the query of `#/find`. Anything it cannot read counts as not given. */
export function readRequest(query: Readonly<Record<string, string | undefined>>): FindRequest {
  const text = (query.q ?? '').trim();
  const tokens = decodeTokens(query.f);
  return {
    text,
    tokens: text !== '' && query.f === undefined ? null : tokens,
    tab: query.tab === 'titles' || query.tab === 'lines' ? query.tab : null,
    sort: isSort(query.sort) ? query.sort : null,
  };
}

/**
 * The address of a request. `tokens: null` keeps it unread (the sentence
 * alone). Without any token there is nothing left of a request, so its text
 * goes too: otherwise the sentence would be read again and the tokens just
 * removed would come back.
 */
export function requestHref(request: {
  text: string;
  tokens: readonly FilterToken[] | null;
  tab?: FindTab | null;
  sort?: FindSort | null;
}): string {
  const keepText = request.tokens === null || request.tokens.length > 0;
  return buildHref(
    'find',
    {},
    {
      q: keepText ? request.text : '',
      f: request.tokens === null ? undefined : encodeTokens(request.tokens),
      tab: request.tab,
      sort: request.sort,
    },
  );
}

/** Words to look for (a keyword wanted, not excluded): the only thing a title can be more or less relevant to. */
const hasWords = (tokens: readonly FilterToken[]): boolean =>
  tokens.some((token) => token.type === 'keyword' && !token.negated);

/** The request wants talkative titles: 对白多一点, or 不要对白少. */
const wantsDialogue = (tokens: readonly FilterToken[]): boolean =>
  tokens.some((token) => token.type === 'dialogue' && (token.level === 'high') !== (token.negated === true));

/** Whether the user is explicitly filtering or sorting by subtitle/dialogue criteria. */
const showsDialogueSort = (tokens: readonly FilterToken[]): boolean =>
  wantsDialogue(tokens) || tokens.some((token) => SUBTITLE_CONDITIONS.has(token.type) && !token.negated);

/**
 * The order results come in when the user has not chosen one. A request for
 * more dialogue puts the most talkative first; words to look for, the titles
 * they name best; anything else, the most popular.
 */
export function defaultSort(tokens: readonly FilterToken[]): FindSort {
  if (wantsDialogue(tokens)) return 'dialogue';
  return hasWords(tokens) ? 'relevance' : 'popular';
}

/**
 * The orders on offer. "Most relevant" needs words to be relevant to; "most
 * dialogue" is shown only when the subtitle library is present and the query
 * explicitly involves subtitles or dialogue.
 */
export function sortsFor(tokens: readonly FilterToken[], subtitles: boolean): FindSort[] {
  return FIND_SORTS.filter(
    (sort) =>
      (sort !== 'relevance' || hasWords(tokens)) &&
      (sort !== 'dialogue' || (subtitles && showsDialogueSort(tokens))),
  );
}

/** The order in effect: the chosen one where it is on offer, else the default. */
export function sortInEffect(chosen: FindSort | null, tokens: readonly FilterToken[], subtitles: boolean): FindSort {
  return chosen !== null && sortsFor(tokens, subtitles).includes(chosen) ? chosen : defaultSort(tokens);
}

/**
 * The result tooltip adds the dialogue share, release date, or runtime when
 * relevant to the active sort or filters.
 */
export function resultFact(sort: FindSort, tokens: readonly FilterToken[]): 'dialogue' | 'released' | 'runtime' | null {
  if (sort === 'dialogue') return 'dialogue';
  if (sort === 'newest') return 'released';
  if (sort === 'longest' || sort === 'shortest') return 'runtime';
  if (tokens.some((token) => token.type === 'dialogue')) return 'dialogue';
  if (tokens.some((token) => token.type === 'releasedFrom' || token.type === 'releasedUntil')) return 'released';
  if (tokens.some((token) => token.type === 'minRuntime' || token.type === 'maxRuntime')) return 'runtime';
  return null;
}

export function withoutToken(tokens: readonly FilterToken[], index: number): FilterToken[] {
  return tokens.filter((_, i) => i !== index);
}

/** The editor emits adjacent, inclusive bounds. Show and remove them together, keeping the query unchanged. */
export function filterChips(tokens: readonly FilterToken[]) {
  const chips: Array<{ token: FilterToken; index: number; range?: string }> = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    const next = tokens[index + 1];
    let range: string | undefined;
    if (next && !token.negated && !next.negated) {
      if (token.type === 'releasedFrom' && next.type === 'releasedUntil' && token.year <= next.year) {
        const year = token.year === next.year ? String(token.year) : `${token.year}–${next.year}`;
        range = t('find.filter.releaseRange', { year });
      } else if (token.type === 'minRuntime' && next.type === 'maxRuntime' && token.minutes <= next.minutes) {
        range = t('find.filter.minuteRange', { min: token.minutes, max: next.minutes });
      }
    }
    chips.push({ token, index, range });
    if (range) index++;
  }
  return chips;
}

/**
 * Takes away the person (series, studio, director, genre) of that name,
 * whichever of their names a token has, or adds them.
 */
export function toggleValueToken(tokens: readonly FilterToken[], type: FollowKind, value: string): FilterToken[] {
  const trimmed = value.trim();
  if (!trimmed) return [...tokens];
  const named = (token: FilterToken) => token.type === type && sameName(type, token.value, trimmed);
  const exists = tokens.some((token) => !token.negated && named(token));
  const rest = tokens.filter((token) => !named(token));
  return exists ? rest : [...rest, { type, value: trimmed }];
}

export function setYearRange(tokens: readonly FilterToken[], from: number | null, to: number | null): FilterToken[] {
  const kept = tokens.filter(
    (token) => token.negated || (token.type !== 'releasedFrom' && token.type !== 'releasedUntil'),
  );
  if (from !== null) kept.push({ type: 'releasedFrom', year: from });
  if (to !== null) kept.push({ type: 'releasedUntil', year: to });
  return kept;
}

export function setDurationRange(
  tokens: readonly FilterToken[],
  min: number | null,
  max: number | null,
): FilterToken[] {
  const kept = tokens.filter((token) => token.negated || (token.type !== 'minRuntime' && token.type !== 'maxRuntime'));
  if (min !== null) kept.push({ type: 'minRuntime', minutes: min });
  if (max !== null) kept.push({ type: 'maxRuntime', minutes: max });
  return kept;
}

export function toggleTokenNegated(tokens: readonly FilterToken[], index: number): FilterToken[] {
  return tokens.map((token, current) => {
    if (current !== index) return token;
    if (token.negated) {
      const wanted = { ...token } as Record<string, unknown>;
      delete wanted.negated;
      return wanted as unknown as FilterToken;
    }
    return { ...token, negated: true };
  });
}

/**
 * Whether the request already says something about subtitles (字幕：中文,
 * 有字幕, 没有英文字幕). Then that token is the one place to change it, and
 * "只看有字幕" is not offered beside it.
 */
export const mentionsSubtitles = (tokens: readonly FilterToken[]): boolean =>
  tokens.some((token) => token.type === 'hasSubtitles' || token.type === 'subtitleLanguage');

/** "只看有字幕": the `hasSubtitles` token, added at the end, unless the request says something about subtitles already. */
export function withOnlySubtitled(tokens: readonly FilterToken[]): FilterToken[] {
  return mentionsSubtitles(tokens) ? [...tokens] : [...tokens, { type: 'hasSubtitles' }];
}

/** The interpreter's word for a subtitle language. Others are written as the interface names them. */
const PHRASE_LANGUAGES: Readonly<Partial<Record<string, PlainMessageKey>>> = {
  zh: 'find.phrase.language.zh',
  ja: 'find.phrase.language.ja',
  en: 'find.phrase.language.en',
  es: 'find.phrase.language.es',
  ko: 'find.phrase.language.ko',
};

/** Letters glued to a code that the interpreter reads back as its variant (`JFX-204-C`). Other variants are left out. */
const VARIANT_SUFFIXES: Readonly<Record<string, string>> = { sub: '-C', uncut: '-U', 'uncut+sub': '-UC' };

/**
 * The words a request uses for one token, chosen so that the interpreter
 * reads them back as that token: `2024 年以后`, `演员甲`, `有中文字幕`,
 * `和夜话系列类似`, `不要演员甲`. A word is in quotes (`“最早”`), so that it
 * stays a word.
 */
export function phraseOf(token: FilterToken): string {
  if (token.negated) {
    const wanted = { ...token, negated: undefined };
    switch (token.type) {
      // An excluded open range is the range that is left.
      case 'releasedFrom':
        return phraseOf({ type: 'releasedUntil', year: token.year - 1 });
      case 'releasedUntil':
        return phraseOf({ type: 'releasedFrom', year: token.year + 1 });
      case 'maxRuntime':
        return phraseOf({ type: 'minRuntime', minutes: token.minutes + 1 });
      case 'minRuntime':
        return phraseOf({ type: 'maxRuntime', minutes: token.minutes - 1 });
      case 'hasSubtitles':
        return t('find.phrase.noSubtitles');
      case 'subtitleLanguage': {
        const key = PHRASE_LANGUAGES[token.value];
        return t('find.phrase.noSubtitleLanguage', { language: key ? t(key) : languageName(token.value) });
      }
      default:
        return t('find.phrase.not', { phrase: phraseOf(wanted) });
    }
  }
  switch (token.type) {
    case 'keyword':
      return t('find.phrase.keyword', { value: token.value });
    case 'code':
      return `${token.value}${(token.variant && VARIANT_SUFFIXES[token.variant]) ?? ''}`;
    case 'person':
    case 'series':
    case 'director':
    case 'studio':
    case 'genre':
      return nameOf(token.type, token.value);
    case 'kind':
      return tKind('find.phrase.kind', token.value);
    case 'releasedFrom':
      return t('find.phrase.releasedFrom', { year: token.year });
    case 'releasedUntil':
      return t('find.phrase.releasedUntil', { year: token.year });
    case 'maxRuntime':
      return t('find.phrase.maxRuntime', { n: token.minutes });
    case 'minRuntime':
      return t('find.phrase.minRuntime', { n: token.minutes });
    case 'subtitleLanguage': {
      const key = PHRASE_LANGUAGES[token.value];
      return t('find.phrase.subtitleLanguage', { language: key ? t(key) : languageName(token.value) });
    }
    case 'hasSubtitles':
      return t('find.phrase.hasSubtitles');
    case 'dialogue':
      return t(token.level === 'high' ? 'find.phrase.dialogue.high' : 'find.phrase.dialogue.low');
    case 'similarTo': {
      const kind = similarKind(token.value);
      return t('find.phrase.similarTo', { value: kind ? nameOf(kind, token.value) : token.value });
    }
  }
}

/**
 * A request that says exactly these tokens, in their order: what the search
 * field shows once tokens have been edited. A year asked for on its own
 * (`2025 年`, read as from and until that year) is written that way again.
 */
export function phraseFor(tokens: readonly FilterToken[]): string {
  const parts: string[] = [];
  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index]!;
    const next = tokens[index + 1];
    if (
      token.type === 'releasedFrom' &&
      next?.type === 'releasedUntil' &&
      next.year === token.year &&
      !token.negated &&
      !next.negated
    ) {
      parts.push(t('find.phrase.releasedIn', { year: token.year }));
      index++;
      continue;
    }
    parts.push(phraseOf(token));
  }
  return parts.filter((part) => part !== '').join(t('find.phrase.and'));
}

/**
 * The request's text once its tokens have been edited: the phrase of what
 * is left. A request that came without words (a follow opened from the
 * sidebar) stays without.
 */
export function textAfterEdit(text: string, tokens: readonly FilterToken[]): string {
  return text === '' ? '' : phraseFor(tokens);
}

/** A token that names somebody or something, who may have other names. */
type NameToken = Extract<FilterToken, { type: FollowKind }>;

const NAME_TYPES: ReadonlySet<FilterToken['type']> = new Set<FollowKind>([
  'person',
  'series',
  'studio',
  'director',
  'genre',
]);

export const isNameToken = (token: FilterToken): token is NameToken => NAME_TYPES.has(token.type);

/** The same for two tokens that ask for the same thing, though they name it differently. */
export const tokenKey = (token: FilterToken): string =>
  encodeTokens([isNameToken(token) ? { ...token, value: nameKey(token.type, token.value) } : token]);

/** Every known way to write the names in a request. With more of them the same request finds more. */
export const namesIn = (tokens: readonly FilterToken[]): (readonly string[])[] =>
  tokens.flatMap((token) => {
    if (isNameToken(token)) return [namesOf(token.type, token.value)];
    if (token.type !== 'similarTo') return [];
    const kind = similarKind(token.value);
    return kind ? [namesOf(kind, token.value)] : [];
  });

/** Conditions only the subtitle library can answer: which subtitles a title has, how much is said in it. */
const SUBTITLE_CONDITIONS: ReadonlySet<FilterToken['type']> = new Set(['hasSubtitles', 'subtitleLanguage', 'dialogue']);

/** Whether a request says anything only the subtitle library can answer (有中文字幕, 对白多一点, 没有字幕). */
export const mentionsSubtitleConditions = (tokens: readonly FilterToken[]): boolean =>
  tokens.some((token) => SUBTITLE_CONDITIONS.has(token.type));

/**
 * The tokens of a request as this installation can search by them. A request
 * may name a content kind in words: one that is not on offer is not a filter
 * here, it stays in the request as the word that was typed, so nothing of a
 * kind that is not on offer shows up as one. Without the subtitle library
 * (`subtitles` false) no title has subtitles to look at, so a condition on
 * them could never be met: it is left out. Somebody named twice, by two of
 * their names, is asked for once.
 */
export function offeredTokens(
  tokens: readonly FilterToken[],
  kinds: readonly ContentKind[],
  word: (kind: ContentKind) => string,
  subtitles: boolean,
): FilterToken[] {
  const out: FilterToken[] = [];
  const seen = new Set<string>();
  for (const token of tokens) {
    if (!subtitles && SUBTITLE_CONDITIONS.has(token.type)) continue;
    const next: FilterToken =
      token.type === 'kind' && !kinds.includes(token.value) ? { type: 'keyword', value: word(token.value) } : token;
    const key = tokenKey(next);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(next);
    }
  }
  return out;
}

/** The content kind the tokens are about: one named in the request wins over the one selected. */
export function kindInEffect(tokens: readonly FilterToken[], selected: ContentKind): ContentKind {
  for (const token of tokens) if (token.type === 'kind') return token.value;
  return selected;
}

/** The words of the request that are not filters: what a search inside subtitles looks for. */
export function keywordsOf(tokens: readonly FilterToken[]): string[] {
  return tokens.flatMap((token) => (token.type === 'keyword' ? [token.value] : []));
}

/** Everything but the words: which titles a search inside subtitles is limited to. */
export function scopeOf(tokens: readonly FilterToken[]): FilterToken[] {
  return tokens.filter((token) => token.type !== 'keyword');
}

/** How many titles a search found so far, and whether the sources have more. */
export type Found = Pick<TitleSearchResult, 'total' | 'hasMore'>;

/** The number of titles as it is shown: `258`, or `66+` while the sources have more than has been read. */
export const foundText = ({ total, hasMore }: Found): string =>
  total > 0 && hasMore ? `${formatCount(total)}+` : formatCount(total);

/**
 * What a request of one token looked for, where that is a word, a code or a
 * name: nothing found is then said of it. `null`: a condition (a year, a
 * length, anything excluded), which finds nothing by itself.
 */
export function soughtName(token: FilterToken): string | null {
  if (token.negated) return null;
  if (token.type === 'keyword' || token.type === 'code') return token.value;
  return isNameToken(token) ? followLabel(token.type, token.value) : null;
}

/*
 * When nothing matches every token, which one to give up. A request is made
 * of things the user is sure of (a code, a person, a series) and things that
 * narrow (a length, a year, how much is said). The narrowing ones go first.
 */
const GIVE_UP_FIRST: ReadonlyArray<FilterToken['type']> = [
  'dialogue',
  'maxRuntime',
  'minRuntime',
  'hasSubtitles',
  'subtitleLanguage',
  'releasedFrom',
  'releasedUntil',
  'genre',
  'similarTo',
  'studio',
  'director',
  'keyword',
  'series',
  'person',
  'kind',
  'code',
];

export interface DropSuggestion {
  /** Position of the token to remove. */
  readonly index: number;
  /** The titles that match the others. */
  readonly found: Found;
}

/**
 * `without[i]` are the titles that match every token except the i-th.
 * Returns the token whose removal brings results back, or `null` when no
 * single removal does (or there is only one token: removing it is not a
 * suggestion, it is starting over).
 */
export function suggestDrop(tokens: readonly FilterToken[], without: readonly Found[]): DropSuggestion | null {
  if (tokens.length < 2) return null;
  let best: DropSuggestion | null = null;
  let bestRank = Infinity;
  for (let index = 0; index < tokens.length; index++) {
    const found = without[index];
    if (!found || found.total <= 0) continue;
    const rank = GIVE_UP_FIRST.indexOf(tokens[index]!.type);
    if (rank < bestRank || (rank === bestRank && best !== null && found.total > best.found.total)) {
      best = { index, found };
      bestRank = rank;
    }
  }
  return best;
}

/** Quotes and spaces: a keyword is written back in quotes (`“最早”`), which its label does not repeat. */
const NOT_WORDS = /[\s“”‘’"'「」『』]/gu;

/**
 * The words of the request a token was read from, when they add something to
 * its label: 剧情片 for 题材：剧情, 两小时以内 for 时长：120 分钟以内. Not
 * when the label says them already, in its own order (有字幕 for 字幕：有,
 * “好久不见” for 关键词：好久不见).
 */
export function sourceBeside(words: string, label: string): string | undefined {
  const bare = [...words.replace(NOT_WORDS, '')];
  if (bare.length === 0) return undefined;
  const said = new Set(label);
  return bare.every((character) => said.has(character)) ? undefined : words.trim();
}

/** A token's label inside a sentence: a long keyword is cut short, so the sentence stays one. */
export function clipLabel(label: string, max = 24): string {
  const characters = [...label];
  return characters.length > max ? `${characters.slice(0, max).join('')}…` : label;
}

/** An example request. One may be built on a name the user follows. */
export type ExampleSource =
  | { readonly kind: 'recent' | 'newest' | 'dialogue' | 'longest' }
  | { readonly kind: 'series' | 'person'; readonly name: string };

/**
 * The three requests offered while nothing is typed: one about the release;
 * one about the dialogue, or while no title has subtitles (`subtitles`
 * false) an order; and one built on a name the user follows (a series
 * first: "similar to" is the less obvious thing to ask for). Each has to
 * find something in any catalogue, so they ask for an order or for what
 * most titles meet, and for no language of subtitles.
 */
export function exampleSources(follows: readonly FollowTarget[], subtitles: boolean): ExampleSource[] {
  const series = follows.find((follow) => follow.kind === 'series');
  const person = follows.find((follow) => follow.kind === 'person');
  return [
    { kind: 'recent' },
    { kind: subtitles ? 'dialogue' : 'newest' },
    series
      ? { kind: 'series', name: series.name }
      : person
        ? { kind: 'person', name: person.name }
        : { kind: 'longest' },
  ];
}

/**
 * An example in the interface's language. `named` writes the name it is
 * built on: `followLabel` to show it, `nameOf` to ask for it, which gives a
 * name the interpreter knows.
 */
export function exampleText(
  source: ExampleSource,
  kind: ContentKind,
  named: (kind: FollowKind, name: string) => string,
): string {
  switch (source.kind) {
    case 'recent':
      return tKind('find.example.recent', kind);
    case 'newest':
      return t('find.example.newest');
    case 'dialogue':
      return t('find.example.dialogue');
    case 'longest':
      return t('find.example.longest');
    case 'series':
      return t('find.example.series', { name: named('series', source.name) });
    case 'person':
      return t('find.example.person', { name: named('person', source.name) });
  }
}
