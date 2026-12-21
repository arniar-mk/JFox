import { CLOSING, isScaffolding } from './rules/words';
import type { Item } from './scan';
import type { Filter, SimilarRef } from './types';

/*
 * What the scanner proposed is settled here, one clause at a time (a clause
 * ends at a comma, a 、 or a line break).
 *
 * The rule throughout: a marker that finds no part to play goes back to being
 * unread text, together with what stands next to it. 不一样的烟火 has a "not"
 * and a "like" in it and comes out as one keyword. Nothing is let go of
 * otherwise: every word ends up in a token or, if it is scaffolding, ignored.
 *
 *   1. like:   和 X 类似, 类似 X, X 那样的            → one similarTo token
 *   2. not:    非/无/不 directly before a condition   → kept, otherwise unread
 *   3. filler: scaffolding next to a condition        → ignored, otherwise unread
 *   4. unread stretches that touch are joined
 *   5. not:    applies to what follows it, and on through 和 / 或;
 *              不要 at the end and 以外 apply to what comes before them
 *   6. or:     two years or two lengths joined by 或   → one range
 *   7. what is still unread becomes keywords
 */

/** Text of the original request for a folded range. */
export type Raw = (start: number, end: number) => string;

const isAnchor = (item: Item | undefined): boolean =>
  item !== undefined && (item.kind === 'token' || item.kind === 'quoted');
const isRef = (item: Item | undefined): boolean =>
  item !== undefined && (item.kind === 'quoted' || (item.kind === 'token' && item.ref !== undefined));

function demote(item: Item): void {
  item.kind = 'text';
  item.filters = undefined;
  item.filler = undefined;
  item.not = undefined;
  item.similar = undefined;
}

// ---- 1. like ------------------------------------------------------------------

interface X {
  readonly value: string;
  readonly ref: SimilarRef;
  /** The name is listed under other headings too: those readings of it. */
  readonly others?: readonly SimilarRef[];
}

/** X of a "like": what it names, or null when the items cannot be an X. */
function readX(items: readonly Item[], raw: Raw): X | null {
  // Scaffolding after the X is not part of it (和夜话系列的类似); before it, it is (跟和风物语类似).
  let from = 0;
  let to = items.length;
  while (from < to && items[from]!.kind === 'space') from++;
  while (to > from && (items[to - 1]!.kind === 'space' || items[to - 1]!.kind === 'filler')) to--;
  if (from === to) return null;
  const inner = items.slice(from, to);
  if (inner.length === 1) {
    const only = inner[0]!;
    if (only.kind === 'quoted') {
      const value = raw(only.innerStart!, only.innerEnd!).trim();
      return value === '' ? null : { value, ref: 'text' };
    }
    if (only.kind === 'token' && only.ref !== undefined) {
      const filter = only.filters![0] as Extract<Filter, { value: string }>;
      const others = (only.alternatives ?? [])
        .map((f) => f.type)
        .filter((type): type is 'person' | 'series' | 'director' | 'studio' => type !== 'genre' && type !== only.ref);
      return { value: filter.value, ref: only.ref, ...(others.length > 0 ? { others } : {}) };
    }
  }
  // Several pieces, or unread text: the words themselves are the X.
  for (const item of inner) {
    // A "like" word inside the X is part of a name there (影像), as is scaffolding (的).
    const fine = item.kind === 'text' || item.kind === 'space' || item.kind === 'filler' || item.kind === 'similar';
    if (!fine && !isRef(item)) return null;
  }
  const value = raw(inner[0]!.start, inner[inner.length - 1]!.end).trim();
  return value === '' ? null : { value, ref: 'text' };
}

function similarToken(start: number, end: number, x: X): Item {
  return {
    kind: 'token',
    start,
    end,
    filters: [{ type: 'similarTo', value: x.value, ref: x.ref }],
    negated: false,
    ...(x.others ? { alternatives: x.others.map((ref) => ({ type: 'similarTo' as const, value: x.value, ref })) } : {}),
  };
}

/** At most this many pieces stand between 和 and 类似 (和 the night visitor 类似 is seven). */
const NEAR = 24;

const opensPair = (item: Item): boolean =>
  (item.kind === 'filler' && item.filler!.pair) || (item.kind === 'similar' && item.similar!.before);
const isSimilarTo = (item: Item | undefined): boolean =>
  item !== undefined && item.kind === 'token' && item.filters![0]!.type === 'similarTo';

/** `和 X 类似`, `X 类似`: the marker at `i` closes a phrase. Returns the index of the new token, or -1. */
function closeSimilar(clause: Item[], i: number, raw: Raw): number {
  const mark = clause[i]!;
  const before = clause[i - 1];

  // 像 X 那样: the X was already read with the first word.
  if (isSimilarTo(before) && before!.end === mark.start) {
    before!.end = mark.end;
    clause.splice(i, 1);
    return i - 1;
  }

  // The nearest opener whose X is one name wins; failing that, the nearest opener at all.
  // Only openers close by: an X is a few pieces, and looking further makes long input slow.
  let chosen = -1;
  let fallback = -1;
  for (let j = i - 1; j >= 0 && i - j <= NEAR; j--) {
    const item = clause[j]!;
    if (isSimilarTo(item)) break;
    if (!opensPair(item)) continue;
    // 像 in the middle of a word (影像) opens nothing.
    const inWord = item.kind === 'similar' && clause[j - 1]?.kind === 'text' && clause[j - 1]!.end === item.start;
    if (inWord) continue;
    const between = clause.slice(j + 1, i).filter((x) => x.kind !== 'space');
    if (between.length === 1 && isRef(between[0])) {
      chosen = j;
      break;
    }
    if (fallback < 0 && readX(clause.slice(j + 1, i), raw)) {
      // 跟和风物语类似: the first of two openers in a row is the opener, the second belongs to the name.
      fallback = j;
      while (
        fallback > 0 &&
        i - fallback < NEAR &&
        opensPair(clause[fallback - 1]!) &&
        clause[fallback - 1]!.end === clause[fallback]!.start
      ) {
        fallback--;
      }
    }
  }
  const open = chosen >= 0 ? chosen : fallback;
  if (open >= 0) {
    const x = readX(clause.slice(open + 1, i), raw);
    if (x) {
      clause.splice(open, i - open + 1, similarToken(clause[open]!.start, mark.end, x));
      return open;
    }
  }

  // No opener: a name directly before the marker (夜话系列那样的).
  if (isRef(before) && before!.end === mark.start) {
    const x = readX([before!], raw);
    if (x) {
      clause.splice(i - 1, 2, similarToken(before!.start, mark.end, x));
      return i - 1;
    }
  }
  return -1;
}

/** `类似 X`, `like X`: the marker at `i` opens a phrase. */
function openSimilar(clause: Item[], i: number, text: string, raw: Raw): boolean {
  const mark = clause[i]!;
  let first = i + 1;
  if (clause[first]?.kind === 'space') first++;
  const head = clause[first];
  if (!head) return false;

  let last = first;
  if (!isRef(head)) {
    if (!mark.similar!.open) return false;
    // A title in Latin letters is several words, small ones included: like the night visitor.
    const word = (item: Item | undefined) =>
      item !== undefined && (item.kind === 'text' || (item.kind === 'filler' && !item.filler!.strong));
    const latin = (item: Item | undefined) => word(item) && text.charAt(item!.start) <= 'z';
    if (!word(head)) return false;
    while (latin(clause[last]) && clause[last + 1]?.kind === 'space' && latin(clause[last + 2])) last += 2;
    while (last > first && clause[last]!.kind !== 'text') last--;
    if (clause[last]!.kind !== 'text') return false;
  }
  const tail = clause[last]!;
  let end = tail.end;
  let closing: Item | null = null;
  if (tail.kind === 'text') {
    const m = CLOSING.exec(text.slice(tail.start, tail.end));
    if (m && m.index > 0) {
      end = tail.start + m.index;
      closing = { kind: 'ignored', start: end, end: tail.end };
    }
  }
  const pieces = clause.slice(first, last + 1);
  if (closing) pieces[pieces.length - 1] = { ...tail, end };
  const x = readX(pieces, raw);
  if (!x) return false;
  const made = [similarToken(mark.start, end, x)];
  if (closing) made.push(closing);
  clause.splice(i, last - i + 1, ...made);
  return true;
}

function settleSimilar(clause: Item[], text: string, raw: Raw): void {
  for (let i = 0; i < clause.length; i++) {
    if (clause[i]!.kind !== 'similar' || !clause[i]!.similar!.after) continue;
    const at = closeSimilar(clause, i, raw);
    if (at >= 0) i = at;
  }
  for (let i = 0; i < clause.length; i++) {
    const item = clause[i]!;
    if (item.kind !== 'similar') continue;
    if (!(item.similar!.before && openSimilar(clause, i, text, raw))) demote(item);
  }
}

// ---- 2. and 3. weak negations and scaffolding ------------------------------------

function settleWeakNots(clause: Item[]): void {
  for (let i = 0; i < clause.length; i++) {
    const item = clause[i]!;
    if (item.kind !== 'not' || !item.not!.weak) continue;
    const next = clause[i + 1];
    if (!(next && next.kind === 'token' && !next.fixed && next.start === item.end)) demote(item);
  }
}

function settleFillers(clause: Item[]): void {
  const n = clause.length;
  const leads = new Array<boolean>(n).fill(false);
  const trails = new Array<boolean>(n).fill(false);

  let next = -1;
  for (let i = n - 1; i >= 0; i--) {
    const item = clause[i]!;
    if (item.kind === 'space') continue;
    if (item.kind === 'filler' && item.filler!.lead) {
      const after = next >= 0 ? clause[next]! : undefined;
      leads[i] =
        item.filler!.strong || isAnchor(after) || after?.kind === 'not' || (after?.kind === 'filler' && leads[next]!);
    }
    next = i;
  }
  let previous = -1;
  for (let i = 0; i < n; i++) {
    const item = clause[i]!;
    if (item.kind === 'space') continue;
    if (item.kind === 'filler' && item.filler!.trail) {
      const before = previous >= 0 ? clause[previous]! : undefined;
      // 剧情片不要的: the 的 belongs to the 不要 as it would to a condition.
      trails[i] =
        isAnchor(before) ||
        (before?.kind === 'filler' && trails[previous]!) ||
        (before?.kind === 'not' && before.not!.after);
    }
    previous = i;
  }
  for (let i = 0; i < n; i++) {
    const item = clause[i]!;
    if (item.kind !== 'filler' || item.filler!.either) continue;
    if (leads[i] || trails[i]) item.kind = 'ignored';
    else demote(item);
  }
}

// ---- 4. joining ---------------------------------------------------------------------

function joinText(clause: Item[]): void {
  for (let i = clause.length - 1; i > 0; i--) {
    const item = clause[i]!;
    const before = clause[i - 1]!;
    if (item.kind === 'text' && before.kind === 'text' && before.end === item.start) {
      before.end = item.end;
      if (item.valueEnd !== undefined) before.valueEnd = item.valueEnd;
      before.flip = Boolean(before.flip) || Boolean(item.flip);
      if (before.spanStart === undefined) before.spanStart = item.spanStart;
      clause.splice(i, 1);
    }
  }
}

// ---- 5. negation ----------------------------------------------------------------------

/** Text that stands only for itself: not a closing word (的片子) and not scaffolding alone (和). */
function hasWords(item: Item, text: string): boolean {
  const body = text.slice(item.start, item.end);
  const closing = CLOSING.exec(body);
  return !(closing && closing.index === 0) && !isScaffolding(body);
}

const canBeExcluded = (item: Item | undefined, text: string): boolean =>
  item !== undefined &&
  ((item.kind === 'text' && hasWords(item, text)) || item.kind === 'quoted' || (item.kind === 'token' && !item.fixed));

function skip(clause: readonly Item[], from: number, ignored: boolean): number {
  let i = from;
  while (i < clause.length && (clause[i]!.kind === 'space' || (ignored && clause[i]!.kind === 'ignored'))) i++;
  return i;
}

function skipBack(clause: readonly Item[], from: number): number {
  let i = from;
  while (i >= 0 && (clause[i]!.kind === 'space' || clause[i]!.kind === 'ignored')) i--;
  return i;
}

/** Items `from`..`to` become one stretch of unread text: an order and the 不要 that cannot exclude it. */
function unreadTogether(clause: Item[], from: number, to: number): void {
  clause.splice(from, to - from + 1, { kind: 'text', start: clause[from]!.start, end: clause[to]!.end });
}

/** `target` is excluded by words that end at `end`, after it: it takes them into its span. */
function excludeBefore(target: Item, end: number): void {
  target.flip = !target.flip;
  if (target.kind === 'text') target.valueEnd ??= target.end;
  target.end = end;
}

function settleNots(clause: Item[], text: string): void {
  for (let i = 0; i < clause.length; i++) {
    const mark = clause[i]!;
    if (mark.kind !== 'not') continue;
    const at = skip(clause, i + 1, true);
    const target = clause[at];
    if (!canBeExcluded(target, text)) {
      // 剧情片不要: nothing follows, and a negation that may come last excludes what came before.
      const back = skipBack(clause, i - 1);
      const before = clause[back];
      if (at === clause.length && mark.not!.after && before) {
        if (canBeExcluded(before, text) && !before.flip) {
          excludeBefore(before, mark.end);
          clause.splice(back + 1, i - back);
          i = back;
          continue;
        }
        if (before.kind === 'token' && before.fixed) {
          unreadTogether(clause, back, i);
          i = back;
          continue;
        }
      }
      // 不要最新: an order cannot be excluded. Both words go back to unread, as one stretch, rather than keep half a meaning.
      if (target && target.kind === 'token' && target.fixed) {
        unreadTogether(clause, i, at);
        continue;
      }
      // A lone "-" is punctuation, not a word.
      if (text.charAt(mark.start) === '-') mark.kind = 'space';
      else demote(mark);
      continue;
    }
    target!.flip = !target!.flip;
    target!.spanStart = mark.start;
    // The scaffolding between the two (不要有…) is part of the phrase now.
    clause.splice(i, at - i);

    // 不要 A 和 B, 不要 A 或 B: the exclusion carries over the conjunction.
    let last = i;
    for (;;) {
      const join = skip(clause, last + 1, false);
      const word = clause[join];
      const joins =
        word && ((word.kind === 'ignored' && word.filler?.joins) || (word.kind === 'filler' && word.filler!.either));
      if (!joins) break;
      const then = skip(clause, join + 1, false);
      if (!canBeExcluded(clause[then], text)) break;
      word.kind = 'ignored';
      clause[then]!.flip = !clause[then]!.flip;
      last = then;
    }
  }

  // 演员甲以外的: 以外 right after a condition excludes it, unless a 除了 already did.
  for (let i = 1; i < clause.length; i++) {
    const word = clause[i]!;
    if (word.kind !== 'ignored' || !word.filler?.excludes) continue;
    const before = clause[i - 1]!;
    if (before.kind !== 'token' && before.kind !== 'quoted') continue;
    if (before.flip || before.negated || before.fixed) continue;
    excludeBefore(before, word.end);
    clause.splice(i, 1);
    i--;
  }
}

// ---- 6. or ----------------------------------------------------------------------------------

type Range = Extract<Filter, { type: 'released' }> | Extract<Filter, { type: 'runtime' }>;

function rangeOf(item: Item | undefined): Range | null {
  if (!item || item.kind !== 'token' || item.flip || item.negated || item.filters?.length !== 1) return null;
  const filter = item.filters[0]!;
  return filter.type === 'released' || filter.type === 'runtime' ? filter : null;
}

const ends = (r: Range): [number | null, number | null] => (r.type === 'released' ? [r.from, r.to] : [r.min, r.max]);

/** One range for "a or b": the span of both, and whether values between them were let in. */
function union(a: Range, b: Range): { filter: Range; gap: boolean } | null {
  if (a.type !== b.type) return null;
  const [aLow, aHigh] = ends(a);
  const [bLow, bHigh] = ends(b);
  const low = aLow === null || bLow === null ? null : Math.min(aLow, bLow);
  const high = aHigh === null || bHigh === null ? null : Math.max(aHigh, bHigh);
  if (low === null && high === null) return null;
  const gap =
    (aHigh !== null && bLow !== null && bLow > aHigh + 1) || (bHigh !== null && aLow !== null && aLow > bHigh + 1);
  const filter: Range =
    a.type === 'released' ? { type: 'released', from: low, to: high } : { type: 'runtime', min: low, max: high };
  return { filter, gap };
}

/** 去年或今年, 2023 or 2024: the search has no "or", but two ranges joined by one are one range. */
function settleEither(clause: Item[]): void {
  for (let i = 0; i < clause.length; i++) {
    const a = rangeOf(clause[i]);
    if (!a) continue;
    const j = skip(clause, i + 1, false);
    const word = clause[j];
    if (!word || word.kind !== 'filler' || !word.filler!.either) continue;
    const k = skip(clause, j + 1, false);
    const b = rangeOf(clause[k]);
    const both = b && union(a, b);
    if (!both) continue;
    const first = clause[i]!;
    const widened = both.gap || first.assumed !== undefined || clause[k]!.assumed !== undefined;
    clause.splice(i, k - i + 1, {
      ...first,
      end: clause[k]!.end,
      filters: [both.filter],
      alternatives: undefined,
      assumed: widened ? 'range' : undefined,
    });
    i--;
  }
  // 或 that joined nothing is not understood. 还是 opening a clause (还是要有字幕) is scaffolding.
  clause.forEach((item, i) => {
    if (item.kind !== 'filler') return;
    const opens = item.filler!.lead && clause.slice(0, i).every((x) => x.kind === 'space' || x.kind === 'ignored');
    if (opens && isAnchor(clause[skip(clause, i + 1, true)])) item.kind = 'ignored';
    else demote(item);
  });
}

// ---- 7. keywords ------------------------------------------------------------------------

/** A keyword token for the words `start`..`valueEnd`, standing for `start`..`end` of the request. */
function keyword(item: Item, start: number, end: number, raw: Raw, unread: boolean, valueEnd = end): Item {
  return {
    kind: 'token',
    start,
    end,
    filters: [{ type: 'keyword', value: raw(start, valueEnd).trim() }],
    negated: false,
    flip: item.flip,
    spanStart: item.spanStart,
    unread,
    valueEnd,
  };
}

const EXCLUDING = /(?:以外|之外|除外)$/u;

function toKeywords(clause: Item[], text: string, raw: Raw): Item[] {
  const out: Item[] = [];
  for (let i = 0; i < clause.length; i++) {
    const item = clause[i]!;
    if (item.kind === 'quoted') {
      const made = keyword(item, item.innerStart!, item.innerEnd!, raw, false);
      // The marks belong to the phrase: the span covers them, the value does not.
      out.push({ ...made, start: item.start, end: item.end, valueEnd: undefined });
      continue;
    }
    if (item.kind !== 'text') {
      out.push(item);
      continue;
    }
    // Excluded by words after it (雨夜不要): everything up to them is one phrase.
    const after = item.valueEnd !== undefined;
    const valueEnd = item.valueEnd ?? item.end;
    const body = text.slice(item.start, valueEnd);
    const next = clause[i + 1];
    let cut = body.length;
    const closing = CLOSING.exec(body);
    if (closing) cut = closing.index;
    else if (
      !after &&
      body.length > 1 &&
      body.endsWith('的') &&
      next &&
      next.start === item.end &&
      next.kind !== 'space'
    )
      cut--;

    // 除了雨夜以外: the 以外 only closes the 除了. (Unread text is not excluded by an 以外 of
    // its own: 意料之外 is an idiom, not "anything but 意料".)
    const excluding = item.flip ? EXCLUDING.exec(body.slice(0, cut)) : null;
    if (excluding && excluding.index > 0) cut = excluding.index;

    if (after) {
      out.push(keyword(item, item.start, item.end, raw, true, item.start + cut));
      continue;
    }
    if (cut > 0) out.push(keyword(item, item.start, item.start + cut, raw, true));
    if (cut < body.length) out.push({ kind: 'ignored', start: item.start + cut, end: item.end });
  }
  return out;
}

/** Settles one clause. The result holds only tokens, ignored stretches and spaces. */
function resolveClause(clause: Item[], text: string, raw: Raw): Item[] {
  settleSimilar(clause, text, raw);
  settleWeakNots(clause);
  settleFillers(clause);
  joinText(clause);
  settleNots(clause, text);
  settleEither(clause);
  joinText(clause);
  return toKeywords(clause, text, raw);
}

export function resolve(items: readonly Item[], text: string, raw: Raw): Item[] {
  const out: Item[] = [];
  let clause: Item[] = [];
  for (const item of items) {
    if (item.kind === 'break') {
      out.push(...resolveClause(clause, text, raw));
      clause = [];
    } else {
      clause.push(item);
    }
  }
  out.push(...resolveClause(clause, text, raw));
  return out;
}
