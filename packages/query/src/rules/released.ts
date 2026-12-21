import { SMALL_NUM, parseChineseYear, parseNumber } from '../numbers';
import { eat, insideLatinWord, sticky, type Env, type Found, type Rule } from './shared';

/*
 * Release year: 2024 年以后, 2023 年, 2020 到 2023 年, 去年, 近两年, 十年前,
 * 90 年代, after 2024, the last 3 years.
 *
 * Chinese 以后, 之后, 以前, 之前 include the year they name, as the approved
 * prototype reads "2024 年以后". English "before" and "after" do not ("after
 * 2024" starts in 2025); "since", "from", "until", "or later" do.
 * 近 N 年 is this calendar year and the N - 1 before it.
 */

const FIRST_YEAR = 1900;
const LAST_YEAR = 2099;
/** A number with no 年 beside it is only a year from here on. */
const FIRST_BARE_YEAR = 1950;

interface YearTerm {
  readonly end: number;
  readonly year: number;
  /** Said as a year (年, 去年), not just four digits. */
  readonly marked: boolean;
}

const YEAR_DIGITS = sticky(String.raw`(\d{4})(?!\d)( ?年(?!代))?`);
const YEAR_CHINESE = sticky(String.raw`([一二][零〇九0][零〇一二三四五六七八九]{2}) ?年(?!代)`);
const YEAR_RELATIVE = sticky(
  String.raw`(今年|本年度?|this year(?![a-z]))|(去年|last year(?![a-z])|previous year(?![a-z]))|(前年)|(明年|next year(?![a-z]))`,
);

const valid = (year: number) => Number.isInteger(year) && year >= FIRST_YEAR && year <= LAST_YEAR;

function yearAt(env: Env, p: number): YearTerm | null {
  const text = env.text;
  let m = eat(YEAR_CHINESE, text, p);
  if (m) {
    const year = parseChineseYear(m[1]!);
    return year !== null && valid(year) ? { end: p + m[0].length, year, marked: true } : null;
  }
  m = eat(YEAR_DIGITS, text, p);
  if (m) {
    const year = Number(m[1]);
    return valid(year) ? { end: p + m[0].length, year, marked: m[2] !== undefined } : null;
  }
  m = eat(YEAR_RELATIVE, text, p);
  if (m && env.year !== null) {
    const year = env.year + (m[1] ? 0 : m[2] ? -1 : m[3] ? -2 : 1);
    return valid(year) ? { end: p + m[0].length, year, marked: true } : null;
  }
  return null;
}

function found(end: number, from: number | null, to: number | null): Found | null {
  if (from !== null && !valid(from)) return null;
  if (to !== null && !valid(to)) return null;
  if (from !== null && to !== null && from > to) return { end, filters: [{ type: 'released', from: to, to: from }] };
  return { end, filters: [{ type: 'released', from, to }] };
}

// ---- decades ---------------------------------------------------------------

const DECADE_FULL = sticky(String.raw`(\d{4}) ?年代|(?:the )?(\d{4})'?s(?![a-z0-9])`);
const DECADE_SHORT = sticky(
  String.raw`(\d0) ?年代|([零〇一二三四五六七八九])[十零〇] ?年代|(?:the )?'?(\d0)'?s(?![a-z0-9])`,
);
const CHINESE_TENS = '零一二三四五六七八九';

function decadeAt(env: Env, p: number): Found | null {
  let m = eat(DECADE_FULL, env.text, p);
  if (m) {
    const start = Number(m[1] ?? m[2]);
    return start % 10 === 0 ? found(p + m[0].length, start, start + 9) : null;
  }
  m = eat(DECADE_SHORT, env.text, p);
  if (m) {
    const tens =
      m[2] !== undefined ? Math.max(0, CHINESE_TENS.indexOf(m[2] === '〇' ? '零' : m[2])) * 10 : Number(m[1] ?? m[3]);
    const start = (tens >= 30 ? 1900 : 2000) + tens;
    return found(p + m[0].length, start, start + 9);
  }
  return null;
}

// ---- counted from today ----------------------------------------------------

const RECENT_YEARS = sticky(
  `(?:最近的?这?|近这?|这|过去的?) ?(${SMALL_NUM}) ?年(?!代|前|以前|之前|级|纪)(?: ?(?:之内|以内|以来|内|里|来|间))?`,
);
const WITHIN_YEARS = sticky(`(${SMALL_NUM}) ?年 ?(?:之内|以内|以来|内(?!容))`);
const YEARS_AGO = sticky(`(${SMALL_NUM}) ?年 ?(?:以前|之前|前(?!后|期|面))`);
const RECENT_YEARS_EN = sticky(
  `(?:(?:in|within|over|from|during) )?(?:the )?(?:(?:last|past|previous) (${SMALL_NUM}) years|(past) year)(?![a-z])`,
);
const YEARS_AGO_EN = sticky(
  `(?:(?:more than|over|at least) )?(${SMALL_NUM}) years? (?:ago|old)(?![a-z])|older than (${SMALL_NUM}) years?(?![a-z])`,
);

function count(text: string | undefined): number | null {
  const n = text === undefined ? null : parseNumber(text);
  return n !== null && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

function relativeAt(env: Env, p: number, boundary: boolean): Found | null {
  if (env.year === null) return null;
  const text = env.text;
  let m = boundary ? eat(RECENT_YEARS, text, p) : null;
  if (!m) m = eat(WITHIN_YEARS, text, p);
  if (!m) m = eat(RECENT_YEARS_EN, text, p);
  if (m) {
    const n = m[2] ? 1 : count(m[1]);
    return n === null ? null : found(p + m[0].length, env.year - n + 1, null);
  }
  m = eat(YEARS_AGO, text, p) ?? eat(YEARS_AGO_EN, text, p);
  if (m) {
    const n = count(m[1] ?? m[2]);
    return n === null ? null : found(p + m[0].length, null, env.year - n);
  }
  return null;
}

// ---- from one year to another ---------------------------------------------

const RANGE_OPEN = sticky(String.raw`(?:从|自|在|介于|between |from )`);
const RANGE_JOIN = sticky(String.raw` ?(?:到|至|-|–|—|~|to(?![a-z])|and(?![a-z])|through(?![a-z])|until(?![a-z])) ?`);
const NOW = sticky(String.raw`现在|今天|目前|如今|今(?!年)|now(?![a-z])|today(?![a-z])|present(?![a-z])`);
const RANGE_CLOSE = sticky(String.raw` ?(?:之间|年间|期间|间(?!隔))`);

function rangeAt(env: Env, p: number): Found | null {
  const text = env.text;
  const open = eat(RANGE_OPEN, text, p);
  const first = yearAt(env, open ? p + open[0].length : p);
  if (!first) return null;
  const join = eat(RANGE_JOIN, text, first.end);
  if (!join) return null;
  const q = first.end + join[0].length;
  const now = eat(NOW, text, q);
  if (now) return found(q + now[0].length, first.year, null);
  const second = yearAt(env, q);
  if (!second) return null;
  const close = eat(RANGE_CLOSE, text, second.end);
  return found(close ? second.end + close[0].length : second.end, first.year, second.year);
}

// ---- compared with one year ------------------------------------------------

const EARLIER_THAN = sticky(String.raw`(?:早于|先于|before|prior to|earlier than|older than) ?`);
const LATER_THAN = sticky(String.raw`(?:晚于|after|later than|newer than) ?`);
const FROM = sticky(String.raw`(?:不早于|自从|从|自|since|starting from|starting in|starting|from|as of|desde) ?`);
const UNTIL = sticky(String.raw`(?:不晚于|截至|截止到?|直到|到|until|till|through|up to|up until|by|hasta) ?`);
const IN = sticky(String.raw`(?:in|of|during|year|en) ?`);

const AND_LATER = sticky(
  String.raw` ?(?:以后|之后|以来|以降|往后|及以后|及之后|或以后|或之后|或更新|或更晚|至今|到现在|到今天|到目前|开始|后(?!期|面|半|来|者|续)|起(?!来|床)|or later(?![a-z])|or newer(?![a-z])|or after(?![a-z])|onwards?(?![a-z])|and later(?![a-z])|and after(?![a-z])|and newer(?![a-z])|and up(?![a-z])|\+)`,
);
const AND_EARLIER = sticky(
  String.raw` ?(?:以前|之前|为止|及以前|及之前|或以前|或之前|或更早|或更旧|前(?!后|期|半|面|者)|or earlier(?![a-z])|or older(?![a-z])|or before(?![a-z])|and earlier(?![a-z])|and before(?![a-z])|and older(?![a-z]))`,
);
const OR_SO = sticky(String.raw` ?(?:前后|左右)`);

function comparedAt(env: Env, p: number): Found | null {
  const text = env.text;
  const forms: ReadonlyArray<readonly [RegExp, (term: YearTerm) => Found | null]> = [
    [EARLIER_THAN, (y) => found(y.end, null, y.year - 1)],
    [LATER_THAN, (y) => found(y.end, y.year + 1, null)],
    [
      FROM,
      (y) => {
        const tail = eat(AND_LATER, text, y.end);
        return found(tail ? y.end + tail[0].length : y.end, y.year, null);
      },
    ],
    [
      UNTIL,
      (y) => {
        const tail = eat(AND_EARLIER, text, y.end);
        return found(tail ? y.end + tail[0].length : y.end, null, y.year);
      },
    ],
    [IN, (y) => found(y.end, y.year, y.year)],
  ];
  for (const [pattern, build] of forms) {
    const m = eat(pattern, text, p);
    if (!m) continue;
    const term = yearAt(env, p + m[0].length);
    if (term) return build(term);
  }
  return null;
}

function plainAt(env: Env, p: number, boundary: boolean): Found | null {
  const text = env.text;
  const term = yearAt(env, p);
  if (!term) return null;
  let tail = eat(AND_LATER, text, term.end);
  if (tail) return found(term.end + tail[0].length, term.year, null);
  tail = eat(AND_EARLIER, text, term.end);
  if (tail) return found(term.end + tail[0].length, null, term.year);
  tail = eat(OR_SO, text, term.end);
  if (tail) return found(term.end + tail[0].length, term.year, term.year);
  if (term.marked) return found(term.end, term.year, term.year);

  // Four digits and nothing else: a year only when they stand alone (2024, 2024 剧情, 2024剧情片) and could be one.
  const alone = boundary && env.peek(term.end);
  const latest = (env.year ?? LAST_YEAR - 1) + 1;
  return alone && term.year >= FIRST_BARE_YEAR && term.year <= latest ? found(term.end, term.year, term.year) : null;
}

export const releasedAt: Rule = (env, p, boundary) => {
  const text = env.text;
  if (insideLatinWord(text, p) || text.charAt(p - 1) === '.' || text.charAt(p - 1) === '第') return null;
  return (
    decadeAt(env, p) ??
    relativeAt(env, p, boundary) ??
    rangeAt(env, p) ??
    comparedAt(env, p) ??
    plainAt(env, p, boundary)
  );
};
