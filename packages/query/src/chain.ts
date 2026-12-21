import { assemble, type Draft } from './assemble';
import { charAtPoint, fold, foldKey, isWordChar } from './fold';
import { compileLexicon, type EntityType, type Lexicon } from './lexicon';
import { isScaffolding } from './rules/words';
import type { Assumption, Filter, Interpretation, Interpreter, Span, Vocabulary } from './types';

/*
 * Two interpreters in a row: the first reads the request, and only what it
 * could not read (its `remainder`) is shown to the second. With the rules
 * first, a model sees "温柔一点的故事" and never the year, the names or the
 * code that the rules already understood.
 *
 * The second interpreter is not trusted: what it returns is checked piece by
 * piece, and whatever it leaves uncovered stays a keyword. It cannot name a
 * person, a series or a genre the catalogue does not have, a code nobody
 * typed, or a content kind the catalogue does not offer, and it cannot have
 * anything but scaffolding ignored.
 */

export interface ChainOptions {
  /** Name of the combined interpreter. Default `first+second`. Tokens keep the name of whoever read them. */
  readonly name?: string;
  /** Called when the second interpreter throws or rejects. The first reading is returned as it is. */
  readonly onError?: (error: unknown) => void;
  /**
   * The names that exist. The second interpreter's names are checked against
   * it, and an alias becomes the name the catalogue writes. Default: the
   * vocabulary of `first` when it is a rule interpreter. With neither, no
   * name from the second interpreter is taken (its words stay keywords).
   */
  readonly vocabulary?: Vocabulary;
}

const KINDS = new Set(['live-action', 'animation']);
const REFS = new Set(['code', 'person', 'series', 'director', 'studio', 'text']);
const SORT_KEYS = new Set(['date', 'dialogue', 'runtime']);

const text = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';
const bound = (value: unknown, low: number, high: number): value is number | null =>
  value === null || (typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high);

/**
 * A filter rebuilt from a value of unknown origin (a model's answer, a URL),
 * with nothing but the fields a filter has. Null when the value is not one.
 */
export function toFilter(value: unknown): Filter | null {
  if (value === null || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  switch (v.type) {
    case 'keyword':
    case 'code':
    case 'person':
    case 'series':
    case 'director':
    case 'studio':
    case 'genre':
    case 'subtitleLanguage':
      return text(v.value) ? { type: v.type, value: v.value } : null;
    case 'kind':
      return typeof v.value === 'string' && KINDS.has(v.value)
        ? { type: 'kind', value: v.value as 'live-action' | 'animation' }
        : null;
    case 'released': {
      const { from, to } = v;
      if (!bound(from, 1900, 2099) || !bound(to, 1900, 2099) || (from === null && to === null)) return null;
      return from !== null && to !== null && from > to ? null : { type: 'released', from, to };
    }
    case 'runtime': {
      const { min, max } = v;
      if (!bound(min, 1, 1440) || !bound(max, 1, 1440) || (min === null && max === null)) return null;
      return min !== null && max !== null && min > max ? null : { type: 'runtime', min, max };
    }
    case 'hasSubtitles':
      return { type: 'hasSubtitles' };
    case 'dialogue':
      return v.level === 'high' || v.level === 'low' ? { type: 'dialogue', level: v.level } : null;
    case 'similarTo':
      return text(v.value) && typeof v.ref === 'string' && REFS.has(v.ref)
        ? { type: 'similarTo', value: v.value, ref: v.ref as Extract<Filter, { type: 'similarTo' }>['ref'] }
        : null;
    case 'sort':
      return typeof v.by === 'string' && SORT_KEYS.has(v.by) && (v.order === 'asc' || v.order === 'desc')
        ? { type: 'sort', by: v.by as 'date' | 'dialogue' | 'runtime', order: v.order }
        : null;
    default:
      return null;
  }
}

function toSpan(value: unknown, length: number): Span | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [start, end] = value as unknown[];
  if (typeof start !== 'number' || typeof end !== 'number') return null;
  return Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= length
    ? [start, end]
    : null;
}

/** One stretch the first interpreter could not read. */
interface Piece {
  /** In the request. */
  readonly start: number;
  readonly end: number;
  /** Where it starts in the text shown to the second interpreter. */
  readonly at: number;
  /** The first interpreter's keyword tokens for it. */
  readonly owners: number[];
  /** It stands under a "不要" the first interpreter understood. */
  readonly negated: boolean;
}

function piecesOf(base: Interpretation): Piece[] {
  const request = base.text;
  const pieces: Piece[] = [];
  let at = 0;
  const spans = (Array.isArray(base.remainder) ? base.remainder : [])
    .map((span) => toSpan(span, request.length))
    .filter((span): span is Span => span !== null)
    .sort((a, b) => a[0] - b[0]);

  for (const [start, end] of spans) {
    const owners: number[] = [];
    base.tokens.forEach((token, i) => {
      if (token.type === 'keyword' && token.span[0] <= start && end <= token.span[1]) owners.push(i);
    });
    const negated = owners.some((i) => base.tokens[i]!.negated);
    const last = pieces[pieces.length - 1];
    if (last && start < last.end) continue;
    // "night visitor": words the first reader split at a space are shown together.
    if (last && !last.negated && !negated && /^[ \t\u3000]*$/.test(request.slice(last.end, start))) {
      pieces[pieces.length - 1] = { ...last, end, owners: [...last.owners, ...owners] };
      continue;
    }
    if (last) at += last.end - last.start + 1;
    pieces.push({ start, end, at, owners, negated });
  }
  return pieces;
}

interface Read {
  readonly filter: Filter;
  readonly negated: boolean;
  /** In the request. */
  readonly span: Span;
  readonly understood: boolean;
  readonly assumed?: Assumption;
}

type Check = (filter: Filter, said: string) => Filter | null;

/** Letters and digits only, upper case: JFX-204, jfx 204 and ＪＦＸ２０４ are one code. */
const codeKey = (text: string): string =>
  fold(text)
    .text.replace(/[^a-z0-9]/g, '')
    .toUpperCase();

/**
 * What the second interpreter may say about the words `said`: its filter,
 * corrected to the catalogue's spelling, or null when it cannot be true.
 */
function checker(lexicon: Lexicon | null): Check {
  const named = (type: EntityType, value: string): string | null =>
    lexicon?.entries.get(foldKey(value))?.find((entity) => entity.type === type)?.name ?? null;
  const typed = (value: string, said: string): boolean => {
    const key = codeKey(value);
    return key !== '' && codeKey(said).includes(key);
  };
  return (filter, said) => {
    switch (filter.type) {
      case 'person':
      case 'series':
      case 'director':
      case 'studio':
      case 'genre': {
        const name = named(filter.type, filter.value);
        return name === null ? null : { type: filter.type, value: name };
      }
      case 'similarTo': {
        if (filter.ref === 'code') return typed(filter.value, said) ? filter : null;
        if (filter.ref === 'text') return foldKey(said).includes(foldKey(filter.value)) ? filter : null;
        const name = named(filter.ref, filter.value);
        return name === null ? null : { ...filter, value: name };
      }
      case 'code':
        return typed(filter.value, said) ? filter : null;
      case 'kind':
        return lexicon !== null && lexicon.kinds.has(filter.value) ? filter : null;
      case 'keyword': {
        // A keyword is the words as typed: the second interpreter cannot put others in their place.
        const value = said.trim();
        return value === '' ? null : { type: 'keyword', value };
      }
      default:
        return filter;
    }
  };
}

const ASSUMPTIONS = new Set<unknown>(['order', 'range']);

function merge(
  base: Interpretation,
  pieces: readonly Piece[],
  reading: unknown,
  first: string,
  second: string,
  check: Check,
) {
  const request = base.text;
  const answer = (reading !== null && typeof reading === 'object' ? reading : {}) as Partial<Interpretation>;
  const shown = pieces.reduce((n, piece) => Math.max(n, piece.at + piece.end - piece.start), 0);
  const pieceOf = (span: Span) => pieces.find((p) => p.at <= span[0] && span[1] <= p.at + (p.end - p.start));
  const back = (piece: Piece, span: Span): Span => [piece.start + span[0] - piece.at, piece.start + span[1] - piece.at];

  const unread = (Array.isArray(answer.remainder) ? answer.remainder : [])
    .map((span) => toSpan(span, shown))
    .filter((span): span is Span => span !== null);

  const tokensOf = new Map<Piece, Read[]>();
  const ignoredOf = new Map<Piece, Span[]>();
  for (const token of Array.isArray(answer.tokens) ? answer.tokens : []) {
    const said = toFilter(token);
    const span = toSpan((token as { span?: unknown } | null)?.span, shown);
    const piece = span && pieceOf(span);
    if (!said || !span || !piece) continue;
    const where = back(piece, span);
    const filter = check(said, request.slice(where[0], where[1]));
    if (!filter) continue;
    const assumed = (token as { assumed?: unknown }).assumed;
    const list = tokensOf.get(piece) ?? [];
    list.push({
      filter,
      negated: (token as { negated?: unknown }).negated === true && filter.type !== 'sort',
      span: where,
      understood: !(filter.type === 'keyword' && unread.some(([s, e]) => s <= span[0] && span[1] <= e)),
      ...(ASSUMPTIONS.has(assumed) ? { assumed: assumed as Assumption } : {}),
    });
    tokensOf.set(piece, list);
  }
  for (const value of Array.isArray(answer.ignored) ? answer.ignored : []) {
    const span = toSpan(value, shown);
    const piece = span && pieceOf(span);
    if (!span || !piece) continue;
    const where = back(piece, span);
    // Only scaffolding may be let go of: anything else the second reader ignored stays a keyword.
    if (isScaffolding(request.slice(where[0], where[1]))) {
      ignoredOf.set(piece, [...(ignoredOf.get(piece) ?? []), where]);
    }
  }

  const replaced = new Set<number>();
  const drafts: Draft[] = [];
  const ignored: Span[] = [...base.ignored];

  for (const piece of pieces) {
    const read = (tokensOf.get(piece) ?? []).sort((a, b) => a.span[0] - b.span[0] || a.span[1] - b.span[1]);
    if (read.length === 0) continue;

    if (piece.negated) {
      // Under a "不要": taken only as one reading of the whole stretch, which the exclusion then applies to.
      const owner = base.tokens[piece.owners[0]!]!;
      const whole = read.every(
        (t) =>
          t.filter.type !== 'sort' &&
          request.slice(piece.start, t.span[0]).trim() === '' &&
          request.slice(t.span[1], piece.end).trim() === '',
      );
      if (!whole || piece.owners.length !== 1) continue;
      replaced.add(piece.owners[0]!);
      for (const t of read) {
        drafts.push({
          filter: t.filter,
          negated: !t.negated,
          span: owner.span,
          source: second,
          assumed: t.assumed,
          rest: t.understood ? undefined : [piece.start, piece.end],
        });
      }
      continue;
    }

    // Tokens of one phrase share a span; any other overlap is a mistake. Of two readings that
    // overlap, a condition wins over a keyword, then the longer over the shorter.
    const accepted: Read[] = [];
    const length = (t: Read) => t.span[1] - t.span[0];
    const ranked = [...read].sort(
      (a, b) =>
        Number(a.filter.type === 'keyword') - Number(b.filter.type === 'keyword') ||
        length(b) - length(a) ||
        a.span[0] - b.span[0],
    );
    for (const t of ranked) {
      const clash = accepted.some(
        (a) => a.span[0] < t.span[1] && t.span[0] < a.span[1] && !(a.span[0] === t.span[0] && a.span[1] === t.span[1]),
      );
      if (!clash) accepted.push(t);
    }
    accepted.sort((a, b) => a.span[0] - b.span[0] || a.span[1] - b.span[1]);
    const covered = new Uint8Array(piece.end - piece.start);
    for (const t of accepted) covered.fill(1, t.span[0] - piece.start, t.span[1] - piece.start);
    for (const span of ignoredOf.get(piece) ?? []) {
      if (covered.subarray(span[0] - piece.start, span[1] - piece.start).some((c) => c === 1)) continue;
      covered.fill(2, span[0] - piece.start, span[1] - piece.start);
      ignored.push(span);
    }

    for (const i of piece.owners) replaced.add(i);
    for (const t of accepted) {
      drafts.push({
        filter: t.filter,
        negated: t.negated,
        span: t.span,
        source: second,
        assumed: t.assumed,
        rest: t.understood ? undefined : t.span,
      });
    }
    // What the second reader passed over in silence stays a keyword: nothing is dropped.
    for (let p = piece.start; p < piece.end;) {
      const ch = charAtPoint(request, p);
      if (covered[p - piece.start] !== 0 || !isWordChar(ch)) {
        p += Math.max(1, ch.length);
        continue;
      }
      let q = p;
      while (q < piece.end && covered[q - piece.start] === 0 && isWordChar(charAtPoint(request, q))) {
        q += charAtPoint(request, q).length;
      }
      drafts.push({
        filter: { type: 'keyword', value: request.slice(p, q) },
        negated: false,
        span: [p, q],
        source: first,
        rest: [p, q],
      });
      p = q;
    }
  }

  base.tokens.forEach((token, i) => {
    if (replaced.has(i)) return;
    const filter = toFilter(token);
    if (!filter) return;
    const rest = pieces.find((p) => p.owners.includes(i));
    drafts.push({
      filter,
      negated: token.negated === true,
      span: token.span,
      source: token.source,
      alternatives: token.alternatives,
      assumed: token.assumed,
      rest: rest ? [Math.max(rest.start, token.span[0]), Math.min(rest.end, token.span[1])] : undefined,
    });
  });

  return assemble(request, drafts, ignored);
}

/**
 * Runs `first`, then shows `second` only what `first` could not read: the
 * stretches of its `remainder`, one per line. Spans of the second reading are
 * mapped back into the request.
 *
 * - Nothing left over: `second` is not called.
 * - `second` fails: the first reading is returned, and `onError` is told.
 * - `second` understands a stretch: its tokens replace the keywords there
 *   (`source` says who read what); what it leaves uncovered stays a keyword.
 * - `second` returns nothing for a stretch: the keywords stay.
 * - `second` names what the catalogue does not have, or ignores words that
 *   are not scaffolding: those words stay keywords (see `ChainOptions.vocabulary`).
 */
export function chain(first: Interpreter, second: Interpreter, options: ChainOptions = {}): Interpreter {
  const own = (first as { vocabulary?: unknown }).vocabulary;
  const vocabulary = options.vocabulary ?? (own !== null && typeof own === 'object' ? (own as Vocabulary) : null);
  const check = checker(vocabulary ? compileLexicon(vocabulary) : null);
  return {
    name: options.name ?? `${first.name}+${second.name}`,
    async interpret(request, context) {
      const base = await first.interpret(request, context);
      const pieces = piecesOf(base);
      if (pieces.length === 0) return base;
      const rest = pieces.map((piece) => base.text.slice(piece.start, piece.end)).join('\n');
      let reading: unknown;
      try {
        reading = await second.interpret(rest, context);
      } catch (error) {
        options.onError?.(error);
        return base;
      }
      return merge(base, pieces, reading, first.name, second.name, check);
    },
  };
}
