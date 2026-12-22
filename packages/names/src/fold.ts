import { foldText } from '@jfox/subtitle-core';
import type { NameKind } from './types';
import { readAs } from './variants';

const SEPARATORS = /[\s·・･　]+/g;
const NOT_IN_A_BRAND = /[^\p{L}\p{N}]+/gu;
const BETWEEN_WORDS = /[\s·・･　\-_/&,，、.]+/g;
const BETWEEN_NAMES = /[、,/;]/;
const ONLY_A_NUMBER = /^[\d\s./:-]+$/;

/** Width, case and kana made alike, `々` written out, and each character read as its base form. */
function foldCharacters(text: string): string {
  let out = '';
  let previous = '';
  for (const character of foldText(text)) {
    previous = character === '々' && previous ? previous : readAs(character);
    out += previous;
  }
  return out;
}

/**
 * The form in which names of one kind are compared: 瀨戶 花子, 瀬戸花子 and
 * 濑户花子 are one. A studio is a brand, often written with marks (`Name!`,
 * `NA-ME`), so only its letters and digits count; words of a genre may be
 * joined in several ways (`big-hats`, `Big Hats`).
 *
 * Folding a folded name changes nothing. Empty when there is nothing to compare.
 */
export function foldName(kind: NameKind, name: string): string {
  const folded = foldCharacters(name);
  if (kind === 'studio') return folded.replace(NOT_IN_A_BRAND, '');
  return folded.replace(kind === 'genre' ? BETWEEN_WORDS : SEPARATORS, '');
}

/** A name as a source gives it, ready to show: usual widths, single spaces, no reading in angle brackets (`Baltan<ﾊﾞﾙﾀﾝ>`). */
export function cleanName(raw: string): string {
  const cleaned = raw
    .normalize('NFKC')
    .replace(/\s*<[^>]*>\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim();
}

/**
 * The names in one label. Of a person, what stands in brackets are other
 * names (`山田花子 (山田はな、花)`), the main one first; a number there is not.
 * For everything else brackets are part of the name (`続き (特別編)`).
 */
export function nameParts(kind: NameKind, label: string): string[] {
  const whole = cleanName(label);
  if (!whole) return [];
  if (kind !== 'person' && kind !== 'director') return [whole];
  const parts: string[] = [];
  const add = (value: string) => {
    const part = value.trim().replace(/\s+/g, ' ');
    if (part && !ONLY_A_NUMBER.test(part) && !parts.includes(part)) parts.push(part);
  };
  let main = '';
  let others = '';
  let depth = 0;
  for (const character of whole) {
    if (character === '(' || character === ')') {
      depth = Math.max(0, depth + (character === '(' ? 1 : -1));
      main += ' ';
      others += ',';
    } else if (depth) others += character;
    else main += character;
  }
  [main, ...others.split(BETWEEN_NAMES)].forEach(add);
  return parts.length ? parts : [whole];
}
