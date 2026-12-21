/*
 * Folding of the text before anything is looked for in it. Every character
 * is folded on its own, so each unit of the result knows which character of
 * the input it came from and a finding can be reported in the caller's own
 * offsets.
 */

export interface NormalizedText {
  /**
   * The folded text: full-width forms as ASCII (NFKC), every kind of dash as
   * `-`, CJK brackets as `[` and `]`, every kind of space as one space,
   * invisible characters removed. Case is kept.
   */
  readonly text: string;
  /** For unit `k` of `text`: where the character it came from starts in the input. */
  readonly start: readonly number[];
  /** For unit `k` of `text`: where that character ends in the input. */
  readonly end: readonly number[];
}

/** Hyphens and dashes that people and input methods put between a label and its number. */
const DASHES = new Set([
  0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2043, 0x2212, 0x2500, 0xfe58, 0xfe63, 0xff0d,
]);
/** Zero-width characters and the soft hyphen: they are in the text but not on the screen. */
const INVISIBLE = new Set([0x00ad, 0x200b, 0x200c, 0x200d, 0x2060, 0xfeff]);
const OPENING = '【〔〖〘〚「『《〈';
const CLOSING = '】〕〗〙〛」』》〉';
/** The katakana long-vowel mark: a Japanese input method types it for a hyphen. */
const LONG_VOWEL_MARK = 'ー';

function isAsciiAlnum(code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122);
}

function foldCharacter(char: string, code: number): string {
  if (code < 0x80) return code < 0x20 || code === 0x7f ? ' ' : char;
  if (INVISIBLE.has(code)) return '';
  if (DASHES.has(code)) return '-';
  if (OPENING.includes(char)) return '[';
  if (CLOSING.includes(char)) return ']';
  // Circled numbers would fold to bare digits and run into the number before them.
  if (code >= 0x2460 && code <= 0x2473) return `(${code - 0x245f})`;
  const folded = char.normalize('NFKC');
  if (folded === LONG_VOWEL_MARK) return folded;
  return /^\s+$/u.test(folded) ? ' ' : folded;
}

/** Folds `input` character by character and keeps the way back to it. */
export function normalizeText(input: string): NormalizedText {
  let text = '';
  const start: number[] = [];
  const end: number[] = [];
  for (let i = 0; i < input.length;) {
    const code = input.codePointAt(i)!;
    const length = code > 0xffff ? 2 : 1;
    const folded = foldCharacter(input.slice(i, i + length), code);
    for (let k = 0; k < folded.length; k++) {
      start.push(i);
      end.push(i + length);
    }
    text += folded;
    i += length;
  }
  if (text.includes(LONG_VOWEL_MARK)) {
    // "JFXー204": a hyphen was meant. Between kana it stays what it is.
    let out = '';
    for (let k = 0; k < text.length; k++) {
      const char = text[k]!;
      const hyphen =
        char === LONG_VOWEL_MARK &&
        k > 0 &&
        isAsciiAlnum(text.charCodeAt(k - 1)) &&
        k + 1 < text.length &&
        isAsciiAlnum(text.charCodeAt(k + 1));
      out += hyphen ? '-' : char;
    }
    text = out;
  }
  return { text, start, end };
}

/** The range of the input that units `[from, to)` of the folded text came from. */
export function sourceSpan(normalized: NormalizedText, from: number, to: number): { start: number; end: number } {
  if (to <= from) {
    const at =
      from < normalized.start.length ? normalized.start[from]! : (normalized.end[normalized.end.length - 1] ?? 0);
    return { start: at, end: at };
  }
  return { start: normalized.start[from]!, end: normalized.end[to - 1]! };
}
