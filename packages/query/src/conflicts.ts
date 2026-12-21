import type { Conflict, ConflictReason, Filter } from './types';

/** At most this many conflicts are reported for one request. */
export const MAX_CONFLICTS = 32;
/** Per kind of range, only this many tokens are compared with each other. */
const MAX_COMPARED = 48;

/** A string that is equal for equal filters, whatever else a token carries. */
export function filterKey(filter: Filter): string {
  switch (filter.type) {
    case 'released':
      return `released:${filter.from ?? ''}..${filter.to ?? ''}`;
    case 'runtime':
      return `runtime:${filter.min ?? ''}..${filter.max ?? ''}`;
    case 'hasSubtitles':
      return 'hasSubtitles';
    case 'dialogue':
      return `dialogue:${filter.level}`;
    case 'similarTo':
      return `similarTo:${filter.ref}:${filter.value}`;
    case 'sort':
      return `sort:${filter.by}:${filter.order}`;
    default:
      return `${filter.type}:${filter.value}`;
  }
}

export function sameFilter(a: Filter, b: Filter): boolean {
  return filterKey(a) === filterKey(b);
}

type Negatable = Filter & { readonly negated?: boolean };

function apart(aLow: number | null, aHigh: number | null, bLow: number | null, bHigh: number | null): boolean {
  return (aLow !== null && bHigh !== null && aLow > bHigh) || (bLow !== null && aHigh !== null && bLow > aHigh);
}

/** Every value of `inner` is inside `outer`. */
function within(
  inner: readonly [number | null, number | null],
  outer: readonly [number | null, number | null],
): boolean {
  const [low, high] = inner;
  const [from, to] = outer;
  return (from === null || (low !== null && low >= from)) && (to === null || (high !== null && high <= to));
}

const bounds = (filter: Filter): [number | null, number | null] | null =>
  filter.type === 'released' ? [filter.from, filter.to] : filter.type === 'runtime' ? [filter.min, filter.max] : null;

/**
 * Pairs of tokens that cannot both hold, each pair once. Pure, and cheap
 * enough to call again after the user removes a token. Only what two tokens
 * show by themselves is found: 有字幕、没有中文字幕、没有英文字幕 leaves no
 * language the catalogue has, but no two of the three contradict each other.
 */
export function findConflicts(tokens: readonly Negatable[]): Conflict[] {
  const out: Conflict[] = [];
  const add = (reason: ConflictReason, a: number, b: number) => {
    if (out.length < MAX_CONFLICTS) out.push({ reason, tokens: a < b ? [a, b] : [b, a] });
  };

  // The same filter, wanted and excluded.
  const wanted = new Map<string, number>();
  const excluded = new Map<string, number>();
  const told = new Set<string>();
  tokens.forEach((token, i) => {
    const key = filterKey(token);
    const mine = token.negated ? excluded : wanted;
    const other = token.negated ? wanted : excluded;
    if (!mine.has(key)) mine.set(key, i);
    const j = other.get(key);
    if (j !== undefined && !told.has(key)) {
      told.add(key);
      add('opposite', j, mine.get(key)!);
    }
  });

  const positive = <T extends Filter['type']>(type: T): Array<readonly [Extract<Filter, { type: T }>, number]> => {
    const list: Array<readonly [Extract<Filter, { type: T }>, number]> = [];
    tokens.forEach((token, i) => {
      if (token.type === type && !token.negated && list.length < MAX_COMPARED) {
        list.push([token as Extract<Filter, { type: T }>, i]);
      }
    });
    return list;
  };
  const pairs = <T>(
    list: ReadonlyArray<readonly [T, number]>,
    clash: (a: T, b: T) => boolean,
    reason: ConflictReason,
  ) => {
    for (let a = 0; a < list.length; a++) {
      for (let b = a + 1; b < list.length; b++) {
        if (out.length >= MAX_CONFLICTS) return;
        if (clash(list[a]![0], list[b]![0])) add(reason, list[a]![1], list[b]![1]);
      }
    }
  };

  pairs(positive('released'), (a, b) => apart(a.from, a.to, b.from, b.to), 'range');
  pairs(positive('runtime'), (a, b) => apart(a.min, a.max, b.min, b.max), 'range');
  pairs(positive('dialogue'), (a, b) => a.level !== b.level, 'exclusive');
  pairs(positive('code'), (a, b) => a.value !== b.value, 'exclusive');
  pairs(positive('kind'), (a, b) => a.value !== b.value, 'exclusive');
  pairs(positive('sort'), (a, b) => a.by !== b.by || a.order !== b.order, 'sort');

  // A range wanted inside a range excluded: 不要 2020 年以后、2024 年.
  for (const type of ['released', 'runtime'] as const) {
    const excluded: Array<readonly [Filter, number]> = [];
    tokens.forEach((token, i) => {
      if (token.type === type && token.negated && excluded.length < MAX_COMPARED) excluded.push([token, i]);
    });
    for (const [out, i] of excluded) {
      for (const [wanted, j] of positive(type)) {
        if (filterKey(out) !== filterKey(wanted) && within(bounds(wanted)!, bounds(out)!)) add('range', i, j);
      }
    }
  }

  // No subtitles at all, and subtitles in some language.
  const none = tokens.findIndex((token) => token.type === 'hasSubtitles' && token.negated);
  if (none >= 0) for (const [, i] of positive('subtitleLanguage')) add('exclusive', none, i);

  return out.sort((a, b) => a.tokens[0] - b.tokens[0] || a.tokens[1] - b.tokens[1]);
}
