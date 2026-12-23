import { cleanName } from './fold';
import { isNobody } from './nobody';
import { isPerson, type NameKind } from './types';

const BETWEEN_NAMES = /[、,/;]/;

/** What says that a name follows: `旧名:山田はな`, `aka Hana`. */
const INTRODUCES =
  /^(?:(?:[旧舊][芸藝]?名|[別别]名義?|本名|[芸藝艺]名|改名前?|曾用名|原名|又名|[旧元現][:・])[\s:]*|(?:a\.?k\.?a\.?|also known as|formerly(?: known as)?|real name)(?:\s*:\s*|\s+))/i;

/** What stands in brackets and is no name: a number (24歳, B90), a letter or a size (Gカップ), the surname of before a marriage. */
const NOT_A_NAME = /\d|^[a-z](?:[-\s]?(?:カップ|cup|罩杯))?$|^[旧舊]姓/i;

/**
 * The names in one label. Of a person, what stands in brackets are other
 * names (`山田花子 (山田はな、花)`), the main one first. A remark there
 * (`(24歳)`, `(新人)`) is left out; the main one is a name whatever it says.
 * For everything else brackets are part of the name (`続き (特別編)`).
 */
export function nameParts(kind: NameKind, label: string): string[] {
  const whole = cleanName(label);
  if (!whole) return [];
  if (!isPerson(kind)) return [whole];
  let main = '';
  let others = '';
  let depth = 0;
  for (const character of whole.replace(/<([^<>]*)>/g, '($1)')) {
    if (character === '(' || character === ')') {
      depth = Math.max(0, depth + (character === '(' ? 1 : -1));
      main += ' ';
      others += ',';
    } else if (depth) others += character;
    else main += character;
  }
  const inBrackets = others
    .split(BETWEEN_NAMES)
    .map((other) => other.trim().replace(INTRODUCES, ''))
    .filter((other) => !NOT_A_NAME.test(other) && !isNobody(kind, other));
  const names = [main.trim().replace(/\s+/g, ' '), ...inBrackets].filter(Boolean);
  return names.length ? [...new Set(names)] : [whole];
}
