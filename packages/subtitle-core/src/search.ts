import type { Cue, LanguageCode } from './types';

/** Half-open range `[start, end)` in UTF-16 code units of the original text. */
export type TextRange = readonly [start: number, end: number];

export interface CueMatch {
  /** Position of the cue in the searched list. */
  readonly index: number;
  readonly cue: Cue;
  /** Hit ranges per language. Only languages with at least one hit are present. */
  readonly ranges: Readonly<Record<LanguageCode, readonly TextRange[]>>;
}

export interface SearchOptions {
  /** Languages to search. Default: every language present on a cue. */
  readonly languages?: readonly LanguageCode[];
  /** Stop after this many matching cues. */
  readonly limit?: number;
}

/** The most lines one search across a subtitle library answers with: asking for more is refused. */
export const MAX_LINE_HITS = 500;

/** Katakana ァ..ヶ and the iteration marks ヽヾ sit exactly 0x60 above their hiragana. */
const KATAKANA = /[\u30a1-\u30f6\u30fd\u30fe]/g;

/**
 * Folds text for comparison: Unicode NFKC (full-width and half-width forms,
 * ligatures, composed accents), lower case, katakana read as hiragana, `ß`
 * as `ss`, a dotted capital `İ` as `i`, and a single form of sigma.
 */
export function foldText(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(KATAKANA, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60))
    .replace(/ß/g, 'ss')
    .replace(/i\u0307/g, 'i')
    .replace(/ς/g, 'σ');
}

/** Offsets where a new code point starts, plus the end of the string. */
function codePointBoundaries(text: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < text.length;) {
    out.push(i);
    i += text.codePointAt(i)! > 0xffff ? 2 : 1;
  }
  out.push(text.length);
  return out;
}

/**
 * Every non-overlapping occurrence of an already folded query in `text`,
 * as ranges in the original (unfolded) string. A range always covers whole
 * original characters, so a hit inside a ligature selects the ligature.
 */
export function findRanges(text: string, foldedQuery: string): TextRange[] {
  if (foldedQuery === '' || text === '') return [];
  const folded = foldText(text);
  const hits: Array<[number, number]> = [];
  for (let from = 0; ;) {
    const i = folded.indexOf(foldedQuery, from);
    if (i === -1) break;
    hits.push([i, i + foldedQuery.length]);
    from = i + foldedQuery.length;
  }
  if (hits.length === 0) return [];

  // Folding kept every character in place (case and kana only): offsets are identical.
  if (folded.length === text.length && text.normalize('NFKC') === text && !/[ßİ]/.test(text)) return hits;

  // Otherwise map folded offsets back through the folded length of each prefix.
  const bounds = codePointBoundaries(text);
  const offsets: number[] = [];
  let highest = 0;
  for (const b of bounds) {
    highest = Math.max(highest, foldText(text.slice(0, b)).length);
    offsets.push(highest);
  }
  /** Last boundary whose folded offset is <= `target`. */
  const lastAtOrBefore = (target: number): number => {
    let lo = 0;
    let hi = offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (offsets[mid]! <= target) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  /** First boundary whose folded offset is >= `target`. */
  const firstAtOrAfter = (target: number): number => {
    let lo = 0;
    let hi = offsets.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (offsets[mid]! >= target) hi = mid;
      else lo = mid + 1;
    }
    return lo;
  };

  const ranges: Array<[number, number]> = [];
  for (const [s, e] of hits) {
    const start = bounds[lastAtOrBefore(s)]!;
    const end = bounds[Math.max(lastAtOrBefore(e), firstAtOrAfter(e))]!;
    const previous = ranges[ranges.length - 1];
    if (previous && start < previous[1]) previous[1] = Math.max(previous[1], end);
    else ranges.push([start, end]);
  }
  return ranges;
}

/**
 * Searches cue text. Case-insensitive and Unicode-normalised; the query is
 * matched as one phrase after trimming. Returns matching cues in list order.
 */
export function searchCues(cues: readonly Cue[], query: string, options: SearchOptions = {}): CueMatch[] {
  const folded = foldText(query.trim());
  if (folded === '') return [];
  const limit = options.limit ?? Infinity;
  const out: CueMatch[] = [];
  for (let index = 0; index < cues.length && out.length < limit; index++) {
    const cue = cues[index]!;
    const languages = options.languages ?? Object.keys(cue.text);
    let ranges: Record<LanguageCode, readonly TextRange[]> | undefined;
    for (const language of languages) {
      const text = cue.text[language];
      if (!text) continue;
      const found = findRanges(text, folded);
      if (found.length > 0) (ranges ??= {})[language] = found;
    }
    if (ranges) out.push({ index, cue, ranges });
  }
  return out;
}

/**
 * The hits of several films as one list of at most `limit`. Where they do
 * not all fit, every film gives its first ones: a film full of a common word
 * does not push the others out.
 */
export function shareHits<T>(films: ReadonlyArray<readonly T[]>, limit: number): T[] {
  const taken = films.map(() => 0);
  let left = limit;
  for (let round = 0; left > 0 && films.some((hits) => hits.length > round); round++) {
    films.forEach((hits, film) => {
      if (left === 0 || hits.length <= round) return;
      taken[film]!++;
      left--;
    });
  }
  return films.flatMap((hits, film) => hits.slice(0, taken[film]));
}

/** Splits text into plain and highlighted pieces for rendering a hit. */
export function splitByRanges(
  text: string,
  ranges: readonly TextRange[] | undefined,
): Array<{ text: string; hit: boolean }> {
  if (!ranges || ranges.length === 0) return text === '' ? [] : [{ text, hit: false }];
  const out: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) out.push({ text: text.slice(cursor, start), hit: false });
    if (end > start) out.push({ text: text.slice(start, end), hit: true });
    cursor = Math.max(cursor, end);
  }
  if (cursor < text.length) out.push({ text: text.slice(cursor), hit: false });
  return out;
}
