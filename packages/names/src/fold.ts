import { foldText } from '@jfox/subtitle-core';
import { isPerson, type NameKind } from './types';
import { readAs } from './variants';

const SEPARATORS = /[\s·・･　]+/g;
const NOT_IN_A_BRAND = /[^\p{L}\p{N}]+/gu;
const BETWEEN_WORDS = /[\s·・･　\-_/&,，、.]+/g;
const REPEATS = '々〻ゝゞ';
const VOICE_MARK = '\u3099';

/** Repeat marks written out as the character before them: 佐々木 is 佐佐木, みすゞ is みすず. */
function writeOut(text: string): string {
  let out = '';
  let previous = '';
  for (const character of text) {
    if (!previous || !REPEATS.includes(character)) previous = character;
    else if (character === 'ゞ') previous = [...(previous + VOICE_MARK).normalize('NFC')][0]!;
    out += previous;
  }
  return out;
}

/**
 * The form in which names of one kind are compared: 瀨戶 花子, 瀬戸花子 and
 * 濑户花子 are one. Width, case and kana are made alike and each character is
 * read as its base form, for people with the exceptions of `variants.ts`. A
 * studio is a brand, often written with marks (`Name!`, `NA-ME`), so only its
 * letters and digits count; words of a genre may be joined in several ways
 * (`big-hats`, `Big Hats`).
 *
 * Folding a folded name changes nothing. Empty when there is nothing to compare.
 */
export function foldName(kind: NameKind, name: string): string {
  const read = Array.from(foldText(name), (character) => readAs(character, isPerson(kind))).join('');
  const separators = kind === 'studio' ? NOT_IN_A_BRAND : kind === 'genre' ? BETWEEN_WORDS : SEPARATORS;
  // Without the space between them a letter and its voice mark are one character.
  return writeOut(read.replace(separators, '')).normalize('NFC');
}

/**
 * The form of what somebody typed and of the names it is looked for in: that of
 * `foldName`, but 山田怜 is found as 山田憐 too. Who types Simplified Chinese
 * has one character for both.
 */
export const foldTyped = (kind: NameKind, text: string): string => foldName(isPerson(kind) ? 'series' : kind, text);

/** A name as a source gives it, ready to show: usual widths, single spaces, no reading in angle brackets (`Baltan<ﾊﾞﾙﾀﾝ>`). */
export function cleanName(raw: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/<[\u3040-\u30ff\s]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim();
}
