import { NUM, parseNumber } from '../numbers';
import { eat, insideLatinWord, sticky, type Found, type Rule } from './shared';

/*
 * Runtime: 两小时以内, 90 分钟以上, 一个半小时左右, 90 到 120 分钟, under 2 hours,
 * menos de 2 horas, una hora y media, entre 90 y 120 minutos.
 *
 * Every bound is inclusive, also after 不到 and "under": to the minute the
 * difference shows on no screen. A length said without a comparison (两小时,
 * 90 分钟左右) is read as that length give or take ABOUT_MINUTES, marked
 * `assumed: 'range'`.
 */

/** A bare length means this many minutes either way. */
export const ABOUT_MINUTES = 15;

const MAX_MINUTES = 24 * 60;

interface Duration {
  readonly end: number;
  readonly minutes: number;
  /** The unit the number was said in: a range such as "1 到 2 小时" lends it to its first number. */
  readonly unit: 'h' | 'm';
}

const N_AND_HALF_HOURS = sticky(`(${NUM}) ?个?半 ?(?:个 ?)?(?:小时|钟头)|(${NUM}) and a half hours?(?![a-z])`);
const HALF_HOUR = sticky(String.raw`半 ?个? ?(?:小时|钟头)|(?:half an hour|media hora)(?![a-z])`);
const HOUR_AND_HALF = sticky(String.raw`hora y media(?![a-z])`);
/** Spanish writes 1,5 horas. */
const HOURS = sticky(
  `(${NUM}|\\d,\\d(?= ?horas?(?![a-z]))) ?(?:(?:个 ?)?(?:小时|钟头)|hours?(?![a-z])|hrs?(?![a-z])|horas?(?![a-z])|(h)(?![a-z]))`,
);
const THEN_HALF = sticky(String.raw`半(?!个)| (?:and a half|y media)(?![a-z])`);
const THEN_MINUTES = sticky(
  `(?: ?(?:and|y) | ?零| ?又| )?(${NUM}) ?(?:分钟|分(?!之)|(?:minutes?|minutos?|mins?)(?![a-z])|m(?![a-z0-9]))`,
);
const THEN_DIGITS = sticky(String.raw`(\d{1,2})(?![a-z0-9.])`);
const MINUTES = sticky(`(${NUM}) ?(?:分钟|minutes?(?![a-z])|mins?(?![a-z])|minutos?(?![a-z]))|(\\d+)m(?![a-z0-9])`);

function whole(minutes: number | null): number | null {
  if (minutes === null || !Number.isFinite(minutes)) return null;
  const rounded = Math.round(minutes);
  return rounded >= 1 && rounded <= MAX_MINUTES ? rounded : null;
}

function durationAt(text: string, p: number): Duration | null {
  let m = eat(N_AND_HALF_HOURS, text, p);
  if (m) {
    const n = parseNumber(m[1] ?? m[2] ?? '');
    const minutes = whole(n === null ? null : n * 60 + 30);
    return minutes === null ? null : { end: p + m[0].length, minutes, unit: 'h' };
  }
  m = eat(HALF_HOUR, text, p);
  if (m) return { end: p + m[0].length, minutes: 30, unit: 'h' };
  m = eat(HOUR_AND_HALF, text, p);
  if (m) return { end: p + m[0].length, minutes: 90, unit: 'h' };

  m = eat(HOURS, text, p);
  if (m) {
    const hours = parseNumber(m[1]!.replace(',', '.'));
    if (hours === null) return null;
    let end = p + m[0].length;
    let minutes = hours * 60;
    const half = eat(THEN_HALF, text, end);
    const more = half ? null : eat(THEN_MINUTES, text, end);
    const compact = half || more || m[2] === undefined ? null : eat(THEN_DIGITS, text, end);
    if (half) {
      minutes += 30;
      end += half[0].length;
    } else if (more) {
      const extra = parseNumber(more[1]!);
      // "两小时 90 分钟以上" is two lengths, not one of three and a half hours.
      if (extra !== null && extra < 60) {
        minutes += extra;
        end += more[0].length;
      }
    } else if (compact && Number(compact[1]) < 60) {
      minutes += Number(compact[1]);
      end += compact[0].length;
    }
    const total = whole(minutes);
    return total === null ? null : { end, minutes: total, unit: 'h' };
  }

  m = eat(MINUTES, text, p);
  if (m) {
    const minutes = whole(parseNumber(m[1] ?? m[2] ?? ''));
    return minutes === null ? null : { end: p + m[0].length, minutes, unit: 'm' };
  }
  return null;
}

const LEAD = sticky(
  String.raw`(?:总时长|播放时长|时长|片长|长度|全长|总长|running time|runtime|length|duration|duracion)(?: ?(?:大概在|大约在|在|是|为|要|得|of|is|de|:))? ?`,
);
const RANGE_OPEN = sticky(String.raw`(?:从|在|介于|between |from |entre |desde |de )`);
const RANGE_JOIN = sticky(String.raw` ?(?:到|至|-|–|—|~|(?:to|and|a|y|hasta)(?![a-z])) ?`);
const RANGE_CLOSE = sticky(String.raw` ?(?:之间|以内|之内|范围内?|间(?!隔))`);
const NUMBER_MAYBE_HALF = sticky(`(${NUM})( ?个?半)?`);

const MAX_BEFORE = sticky(
  String.raw`(?:不要超过|不能超过|不可超过|别超过|不超过|不超出|不长于|不多于|不大于|不高于|不到|不足|不满|少于|短于|小于|低于|最多|最长|至多|顶多|控制在|限制在|under|below|less than|shorter than|at most|up to|within|no more than|no longer than|not over|not more than|not longer than|max(?:imum)?(?: of)?(?![a-z])|menos de|no mas de|hasta|maxim[oa](?: de)?|como maximo|mas cort[oa]s? (?:de|que)) ?`,
);
const MIN_BEFORE = sticky(
  String.raw`(?:不能少于|不少于|不低于|不短于|不小于|超过|超出|多于|长于|大于|高于|至少|最少|最短|起码|over|above|more than|longer than|at least|no less than|no shorter than|not under|not less than|min(?:imum)?(?: of)?(?![a-z])|mas de|no menos de|al menos|por lo menos|a partir de|minim[oa](?: de)?|como minimo|mas larg[oa]s? (?:de|que)) ?`,
);
const ABOUT_BEFORE = sticky(
  String.raw`(?:大约|大概|约莫|约|差不多|接近|将近|around|about|roughly|approximately|approx\.?|circa|un[oa]s|alrededor de|cerca de|casi|aproximadamente|~) ?`,
);
const EXACT_BEFORE = sticky(String.raw`(?:正好|刚好|恰好|整整|exactly|precisely|exactamente) ?`);

const MAX_AFTER = sticky(
  String.raw` ?(?:以内|之内|以下|之下|以里|内(?!容|部|心|在)|or less(?![a-z])|or shorter(?![a-z])|or under(?![a-z])|or below(?![a-z])|or fewer(?![a-z])|at most(?![a-z])|max(?![a-z])|tops(?![a-z])|(?:o menos|como maximo|maximo)(?![a-z]))`,
);
const MIN_AFTER = sticky(
  String.raw` ?(?:以上|之上|起步|开外|往上|起(?!来|床)|or more(?![a-z])|or longer(?![a-z])|or over(?![a-z])|or above(?![a-z])|at least(?![a-z])|plus(?![a-z])|min(?![a-z])|(?:o mas|como minimo|minimo|al menos|por lo menos|en adelante)(?![a-z])|\+)`,
);
const ABOUT_AFTER = sticky(String.raw` ?(?:左右|上下|前后|(?:or so|mas o menos|aproximadamente)(?![a-z]))`);
const EXACT_AFTER = sticky(String.raw` ?(?:整|exactly(?![a-z])|sharp(?![a-z]))`);

/** Bound words that are also orders on their own: 最长两小时 is a bound, 最长 alone is an order. */
const ORDERS = /^(?:最长|最短)/u;

type Bound = 'max' | 'min' | 'about' | 'exact';

function found(end: number, min: number | null, max: number | null): Found {
  return { end, filters: [{ type: 'runtime', min, max }] };
}

function bounded(end: number, minutes: number, bound: Bound): Found {
  switch (bound) {
    case 'max':
      return found(end, null, minutes);
    case 'min':
      return found(end, minutes, null);
    case 'exact':
      return found(end, minutes, minutes);
    case 'about':
      return { ...found(end, Math.max(1, minutes - ABOUT_MINUTES), minutes + ABOUT_MINUTES), assumed: 'range' };
  }
}

function rangeAt(text: string, p: number): Found | null {
  const open = eat(RANGE_OPEN, text, p);
  const start = open ? p + open[0].length : p;

  // "一个半到两小时", "90-120 分钟": the first number borrows the unit of the second.
  let low: number | null = null;
  let unitless = false;
  let q = start;
  const first = durationAt(text, start);
  if (first) {
    low = first.minutes;
    q = first.end;
  } else {
    const n = eat(NUMBER_MAYBE_HALF, text, start);
    if (!n) return null;
    const value = parseNumber(n[1]!);
    if (value === null) return null;
    low = value + (n[2] ? 0.5 : 0);
    unitless = true;
    q = start + n[0].length;
  }
  const join = eat(RANGE_JOIN, text, q);
  if (!join) return null;
  const second = durationAt(text, q + join[0].length);
  if (!second) return null;
  const from = whole(unitless && second.unit === 'h' ? low * 60 : low);
  if (from === null) return null;
  const close = eat(RANGE_CLOSE, text, second.end);
  return found(
    close ? second.end + close[0].length : second.end,
    Math.min(from, second.minutes),
    Math.max(from, second.minutes),
  );
}

export const runtimeAt: Rule = (env, p) => {
  const text = env.text;
  if (insideLatinWord(text, p) || text.charAt(p - 1) === '.' || text.charAt(p - 1) === '第') return null;

  const lead = eat(LEAD, text, p);
  const q = lead ? p + lead[0].length : p;

  const range = rangeAt(text, q);
  if (range) return range;

  const before: ReadonlyArray<readonly [RegExp, Bound]> = [
    [MAX_BEFORE, 'max'],
    [MIN_BEFORE, 'min'],
    [ABOUT_BEFORE, 'about'],
    [EXACT_BEFORE, 'exact'],
  ];
  const after: ReadonlyArray<readonly [RegExp, Bound]> = [
    [MAX_AFTER, 'max'],
    [MIN_AFTER, 'min'],
    [ABOUT_AFTER, 'about'],
    [EXACT_AFTER, 'exact'],
  ];

  for (const [pattern, bound] of before) {
    const m = eat(pattern, text, q);
    if (!m) continue;
    const length = durationAt(text, q + m[0].length);
    if (!length) continue;
    // "控制在两小时左右", "不超过两小时以内": what follows the length is part of the phrase.
    for (const [tail, said] of after) {
      const t = eat(tail, text, length.end);
      if (!t) continue;
      // "最短 两小时以内": the length has a bound of its own, so 最短 is the order (shortest first).
      if (!lead && ORDERS.test(m[0])) return null;
      return bounded(length.end + t[0].length, length.minutes, bound === 'max' && said === 'about' ? said : bound);
    }
    return bounded(length.end, length.minutes, bound);
  }

  const length = durationAt(text, q);
  if (!length) return null;
  for (const [tail, bound] of after) {
    const t = eat(tail, text, length.end);
    if (t) return bounded(length.end + t[0].length, length.minutes, bound);
  }
  return bounded(length.end, length.minutes, 'about');
};
