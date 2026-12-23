import { SMALL_NUM, parseChineseYear, parseNumber } from '../numbers';
import { eat, insideLatinWord, sticky, type Env, type Found, type Rule } from './shared';

/*
 * Release year: 2024 年以后, 2023 年, 2020 到 2023 年, 去年, 近两年, 十年前,
 * 90 年代, after 2024, the last 3 years, a partir de 2024, 2024 o posterior,
 * el año pasado, los 90.
 *
 * Chinese 以后, 之后, 以前, 之前 include the year they name, as the approved
 * prototype reads "2024 年以后". English "before" and "after" do not ("after
 * 2024" starts in 2025), nor do Spanish "antes de" and "después de"; "since",
 * "from", "until", "or later", "desde", "hasta", "o posterior" do.
 * 近 N 年 is this calendar year and the N - 1 before it.
 */

const FIRST_YEAR = 1900;
const LAST_YEAR = 2099;
/** A number with no 年 beside it is only a year from here on. */
const FIRST_BARE_YEAR = 1950;

interface YearTerm {
  readonly end: number;
  readonly year: number;
  /** Said as a year (年, 去年, el año 2024), not just four digits. */
  readonly marked: boolean;
}

const YEAR_DIGITS = sticky(String.raw`(?:el )?(ano )?(\d{4})(?!\d)( ?年(?!代))?`);
const YEAR_CHINESE = sticky(String.raw`([一二][零〇九0][零〇一二三四五六七八九]{2}) ?年(?!代)`);
const YEAR_RELATIVE = sticky(
  String.raw`(今年|本年度?|(?:this year|este ano)(?![a-z]))|(去年|(?:last year|previous year|(?:el )?(?:ano pasado|pasado ano))(?![a-z]))|(前年)|(明年|(?:next year|(?:el )?(?:proximo ano|ano que viene))(?![a-z]))`,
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
    const year = Number(m[2]);
    return valid(year) ? { end: p + m[0].length, year, marked: (m[1] ?? m[3]) !== undefined } : null;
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

const DECADE_FULL = sticky(
  String.raw`(\d{4}) ?年代|(?:the )?(\d{4})'?s(?![a-z0-9])|(?:la )?decada de(?: los)? (\d{4})(?![a-z0-9])`,
);
const DECADE_SHORT = sticky(
  String.raw`(\d0) ?年代|([零〇一二三四五六七八九])[十零〇] ?年代|(?:the |los )?'?(\d0)'?s(?![a-z0-9])|(?:(?:la )?decada de(?: los)?(?: anos)?|(?:los )?anos) (\d0)(?![a-z0-9])`,
);
/** A decade on its own (drama de los 90); los 90 minutos and Los 90 días are not. */
const THE_NINETIES = sticky(String.raw`los (\d0)(?![a-z0-9]) ?`);
const CHINESE_TENS = '零一二三四五六七八九';

function decadeAt(env: Env, p: number): Found | null {
  let m = eat(DECADE_FULL, env.text, p);
  if (m) {
    const start = Number(m[1] ?? m[2] ?? m[3]);
    return start % 10 === 0 ? found(p + m[0].length, start, start + 9) : null;
  }
  m = eat(DECADE_SHORT, env.text, p);
  if (!m) {
    m = eat(THE_NINETIES, env.text, p);
    if (!m || !env.peek(p + m[0].length)) return null;
  }
  const tens =
    m[2] !== undefined
      ? Math.max(0, CHINESE_TENS.indexOf(m[2] === '〇' ? '零' : m[2])) * 10
      : Number(m[1] ?? m[3] ?? m[4]);
  const start = (tens >= 30 ? 1900 : 2000) + tens;
  return found(p + m[0].trimEnd().length, start, start + 9);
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
const RECENT_YEARS_ES = sticky(
  `(?:(?:en|durante) )?(?:(?:los )?(?:ultimos|pasados) (${SMALL_NUM}) anos|(?:el )?(ultimo) ano)(?![a-z])`,
);
const YEARS_AGO_EN = sticky(
  `(?:(?:more than|over|at least) )?(${SMALL_NUM}) years? (?:ago|old)(?![a-z])|older than (${SMALL_NUM}) years?(?![a-z])`,
);
const YEARS_AGO_ES = sticky(`hace (?:mas de |al menos )?(${SMALL_NUM}) anos?(?![a-z])`);

function count(text: string | undefined): number | null {
  const n = text === undefined ? null : parseNumber(text);
  return n !== null && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

function relativeAt(env: Env, p: number, boundary: boolean): Found | null {
  if (env.year === null) return null;
  const text = env.text;
  let m = boundary ? eat(RECENT_YEARS, text, p) : null;
  if (!m) m = eat(WITHIN_YEARS, text, p);
  if (!m) m = eat(RECENT_YEARS_EN, text, p) ?? eat(RECENT_YEARS_ES, text, p);
  if (m) {
    const n = m[2] ? 1 : count(m[1]);
    return n === null ? null : found(p + m[0].length, env.year - n + 1, null);
  }
  m = eat(YEARS_AGO, text, p) ?? eat(YEARS_AGO_EN, text, p) ?? eat(YEARS_AGO_ES, text, p);
  if (m) {
    const n = count(m[1] ?? m[2]);
    return n === null ? null : found(p + m[0].length, null, env.year - n);
  }
  return null;
}

// ---- from one year to another ---------------------------------------------

const RANGE_OPEN = sticky(String.raw`(?:从|自|在|介于|between |from |entre |desde |del? )`);
const RANGE_JOIN = sticky(String.raw` ?(?:到|至|-|–|—|~|(?:to|and|through|until|al?|y|hasta)(?![a-z])) ?`);
const NOW = sticky(String.raw`现在|今天|目前|如今|今(?!年)|(?:now|today|present|hoy|ahora)(?![a-z])`);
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

const EARLIER_THAN = sticky(
  String.raw`(?:早于|先于|before|prior to|earlier than|older than|antes del?|anterior(?:es)? al?) ?`,
);
const LATER_THAN = sticky(
  String.raw`(?:晚于|after|later than|newer than|despues del?|posterior(?:es)? al?|mas (?:recientes?|nuev[oa]s?) que) ?`,
);
const FROM = sticky(
  String.raw`(?:不早于|自从|从|自|since|starting from|starting in|starting|from|as of|desde|a partir del?) ?`,
);
const UNTIL = sticky(String.raw`(?:不晚于|截至|截止到?|直到|到|until|till|through|up to|up until|by|hasta) ?`);
const IN = sticky(String.raw`(?:in|of|during|year|en|durante) ?`);

const AND_LATER = sticky(
  String.raw` ?(?:以后|之后|以来|以降|往后|及以后|及之后|或以后|或之后|或更新|或更晚|至今|到现在|到今天|到目前|开始|后(?!期|面|半|来|者|续)|起(?!来|床)|or later(?![a-z])|or newer(?![a-z])|or after(?![a-z])|onwards?(?![a-z])|and later(?![a-z])|and after(?![a-z])|and newer(?![a-z])|and up(?![a-z])|(?:[oy] posterior(?:es)?|o despues|o mas (?:recientes?|nuev[oa]s?)|en adelante)(?![a-z])|\+)`,
);
const AND_EARLIER = sticky(
  String.raw` ?(?:以前|之前|为止|及以前|及之前|或以前|或之前|或更早|或更旧|前(?!后|期|半|面|者)|or earlier(?![a-z])|or older(?![a-z])|or before(?![a-z])|and earlier(?![a-z])|and before(?![a-z])|and older(?![a-z])|(?:[oy] anterior(?:es)?|o antes|o mas (?:antigu[oa]s?|viej[oa]s?))(?![a-z]))`,
);
const OR_SO = sticky(String.raw` ?(?:前后|左右)`);

/** The words after a year that say which side of it is meant, whatever stands before it: from 2024 or earlier. */
function sideAt(env: Env, { end, year }: YearTerm): Found | null {
  const later = eat(AND_LATER, env.text, end);
  if (later) return found(end + later[0].length, year, null);
  const earlier = eat(AND_EARLIER, env.text, end);
  return earlier ? found(end + earlier[0].length, null, year) : null;
}

function comparedAt(env: Env, p: number): Found | null {
  const text = env.text;
  const forms: ReadonlyArray<readonly [RegExp, (term: YearTerm) => Found | null]> = [
    [EARLIER_THAN, (y) => found(y.end, null, y.year - 1)],
    [LATER_THAN, (y) => found(y.end, y.year + 1, null)],
    [FROM, (y) => sideAt(env, y) ?? found(y.end, y.year, null)],
    [UNTIL, (y) => sideAt(env, y) ?? found(y.end, null, y.year)],
    [IN, (y) => sideAt(env, y) ?? found(y.end, y.year, y.year)],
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
  const side = sideAt(env, term);
  if (side) return side;
  const about = eat(OR_SO, text, term.end);
  if (about) return found(term.end + about[0].length, term.year, term.year);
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
