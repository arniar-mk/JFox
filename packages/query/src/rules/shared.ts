import { charAtPoint, isAsciiAlnum, isWordChar } from '../fold';
import type { Lexicon } from '../lexicon';
import type { Assumption, Filter, SimilarRef } from '../types';

/*
 * A rule looks at one position of the folded request and either reads a
 * phrase that starts exactly there or declines. Rules never search ahead for
 * a place to match: the scanner walks the text and asks at every position.
 */

export interface Env {
  /** The folded request. */
  readonly text: string;
  /** The current year, or null when the caller gave none: relative years are then not read. */
  readonly year: number | null;
  readonly lexicon: Lexicon;
  /**
   * Something recognisable starts at `p`, or the text ends there: a short
   * name or a bare year may stand directly before it (2024剧情片).
   */
  readonly peek: (p: number) => boolean;
}

/** A phrase read as one or more filters. */
export interface Found {
  /** Folded offset after the phrase. */
  readonly end: number;
  readonly filters: readonly Filter[];
  /** The phrase itself excludes ("没有字幕"). */
  readonly negated?: boolean;
  /** The phrase can stand as the X of "和 X 类似". */
  readonly ref?: SimilarRef;
  /** A wish about the order: cannot be negated. */
  readonly fixed?: boolean;
  readonly alternatives?: readonly Filter[];
  /** The phrase left something unsaid that the rule filled in (see `TokenMeta.assumed`). */
  readonly assumed?: Assumption;
}

/**
 * `boundary`: no unread text is pending before `p` (start of the request, or
 * right after a space, a separator or another phrase). Short and ambiguous
 * words are only read there.
 */
export type Rule = (env: Env, p: number, boundary: boolean) => Found | null;

/** A regular expression anchored at `lastIndex`, in Unicode mode. */
export function sticky(source: string): RegExp {
  return new RegExp(source, 'uy');
}

/** Tries `re` exactly at `p`. */
export function eat(re: RegExp, text: string, p: number): RegExpExecArray | null {
  re.lastIndex = p;
  return re.exec(text);
}

/** A Latin word or a number may start at `p`: the character before is not part of one. */
export function latinStart(text: string, p: number): boolean {
  return p === 0 || !isAsciiAlnum(text.charAt(p - 1));
}

/** True when `p` starts with a Latin letter or digit that continues a word begun earlier. */
export function insideLatinWord(text: string, p: number): boolean {
  return isAsciiAlnum(text.charAt(p)) && !latinStart(text, p);
}

/** Nothing that could continue a word follows: the end, a space, punctuation. */
export function wordEnds(text: string, p: number): boolean {
  return p >= text.length || !isWordChar(charAtPoint(text, p));
}
