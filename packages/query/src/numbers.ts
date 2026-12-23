/*
 * Numbers as people type them in a request: digits (already half width after
 * folding), Chinese numerals up to the hundreds, and the English and Spanish
 * words for small counts.
 */

const CN_DIGITS: Readonly<Record<string, number>> = {
  零: 0,
  〇: 0,
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};

const WORDS: Readonly<Record<string, number>> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  un: 1,
  una: 1,
  dos: 2,
  tres: 3,
  cuatro: 4,
  cinco: 5,
  seis: 6,
  siete: 7,
  ocho: 8,
  nueve: 9,
  diez: 10,
};
const COUNTS = 'one|two|three|four|five|six|seven|eight|nine|ten|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez';

/** Regex source for a count: `90`, `1.5`, `两`, `十五`, `一百二十`, `two`. */
export const NUM = String.raw`(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百]+|${COUNTS}|an?(?![a-z])|una?(?![a-z]))`;

/** Regex source for a whole count that is not a year: at most three digits, or Chinese numerals, or a word. */
export const SMALL_NUM = String.raw`(?:\d{1,3}(?!\d)|[零〇一二两三四五六七八九十百]+|${COUNTS}|un(?![a-z]))`;

/** `一百二十` is 120, `十五` is 15, `一百二` is 120 (as it is said), `一百零二` is 102. */
function parseChinese(text: string): number | null {
  let total = 0;
  let current: number | null = null;
  let lastUnit = 1;
  let sawZero = false;
  let any = false;
  for (const ch of text) {
    if (ch === '十' || ch === '百') {
      const unit = ch === '十' ? 10 : 100;
      total += (current ?? 1) * unit;
      current = null;
      lastUnit = unit;
      sawZero = false;
      any = true;
      continue;
    }
    const digit = CN_DIGITS[ch];
    if (digit === undefined) return null;
    if (digit === 0 && current === null) {
      sawZero = true;
      any = true;
      continue;
    }
    // Two digits in a row without a unit ("二三") are not a number said this way.
    if (current !== null) return null;
    current = digit;
    any = true;
  }
  if (!any) return null;
  if (current !== null) total += lastUnit === 100 && !sawZero ? current * 10 : current;
  return total;
}

/** Reads what `NUM` matched. Null for anything else. */
export function parseNumber(text: string): number | null {
  if (text === '') return null;
  if (/^\d+(?:\.\d+)?$/.test(text)) {
    const value = Number(text);
    return Number.isFinite(value) ? value : null;
  }
  const word = WORDS[text];
  if (word !== undefined) return word;
  return parseChinese(text);
}

/** A year written digit by digit: `二〇二四`, `二零二四`, `一九九九`. */
export function parseChineseYear(text: string): number | null {
  if (text.length !== 4) return null;
  let year = 0;
  for (const ch of text) {
    const digit = ch === '0' ? 0 : CN_DIGITS[ch];
    if (digit === undefined) return null;
    year = year * 10 + digit;
  }
  return year;
}
