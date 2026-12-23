import type { SortKey, SortOrder } from '../types';
import { eat, latinStart, sticky, wordEnds, type Found, type Rule } from './shared';

/*
 * Wishes about the order: 最新, 最早, 最长, 最短, 按时间, newest first, más recientes.
 * (对白最多 is read with the other phrases about dialogue.) An order is not a
 * condition: it cannot be negated, and two different ones are a conflict.
 *
 * 按时间排序, "by length" and "por fecha" name a key and no direction: they are
 * read as newest first and longest first, marked `assumed: 'order'`.
 */

const NEWEST = sticky(
  String.raw`(?:按照?) ?(?:发行|上映)?(?:时间|日期|年份)(?:(倒序|降序)|排序|排列|排)?|(?:时间|日期)(?:倒序|降序)|(?:从|由)新到旧|新的(?:在前|优先|排前面?)|越新越好|最新(?:发行|上映)?|新作品|新片|新作`,
);
/** 最近 alone is an order; 最近几年 and 最近三个月 are not, and are left to others. */
const RECENT = sticky(String.raw`最近(?:发行|上映)?`);
const OLDEST = sticky(
  String.raw`(?:时间|日期)(?:正序|升序)|(?:从|由)(?:旧|老)到新|(?:旧|老)的(?:在前|优先|排前面?)|最早(?:发行|上映)?|最旧|最老|老片|旧片|旧作`,
);
const LONGEST = sticky(String.raw`(?:时长|片长)?最长|(?:按照?) ?(?:时长|片长)(?:(降序)|排序|排列|排)?`);
const SHORTEST = sticky(String.raw`(?:时长|片长)?最短`);
const TAIL = sticky(String.raw`(?: ?的)? ?(?:优先|在前面?|排前面?|排在前面|排最前|放前面|排序)`);

const EN_NEWEST = sticky(
  String.raw`(?:newest|latest|most recent)(?: first)?(?![a-z])|recent first(?![a-z])|new releases?(?![a-z])|(?:sort(?:ed)? |order(?:ed)? )?by (?:(newest)|date|release date|release)(?![a-z])`,
);
const EN_OLDEST = sticky(String.raw`(?:oldest|earliest)(?: first)?(?![a-z])`);
const EN_LONGEST = sticky(
  String.raw`longest(?: first)?(?![a-z])|(?:sort(?:ed)? |order(?:ed)? )?by (?:length|runtime|duration)(?![a-z])`,
);
const EN_SHORTEST = sticky(String.raw`shortest(?: first)?(?![a-z])`);

const ES_SORTED = '(?:orden(?:ar|ad[oa]s?) )?por';
const ES_NEWEST = sticky(
  String.raw`(?:mas (?:recientes?|nuev[oa]s?)(?: primero)?|(?:(?:ultimos|nuevos) )?estrenos|novedades|${ES_SORTED} fecha(?: de estreno)?)(?![a-z])`,
);
/** An order beside something that is read (nuevas de drama); Nuevas aventuras and La última noche are names. */
const ES_NEW = sticky(String.raw`(?:nuev[oa]s|recientes?|ultim[oa]s|lo (?:nuevo|ultimo))(?![a-z]) ?`);
const ES_OLDEST = sticky(String.raw`mas (?:antigu[oa]s?|viej[oa]s?)(?: primero)?(?![a-z])`);
const ES_LONGEST = sticky(String.raw`(?:mas larg[oa]s?(?: primero)?|${ES_SORTED} duracion)(?![a-z])`);
const ES_SHORTEST = sticky(String.raw`mas cort[oa]s?(?: primero)?(?![a-z])`);

/** A key was named with 按, "by" or "por", and no direction word came with it (group 1 holds one when it did). */
const undirected = (m: RegExpExecArray): boolean => /^(?:按|sort|order|by|orden|por)/u.test(m[0]) && m[1] === undefined;

function sorted(end: number, by: SortKey, direction: SortOrder, assumed: boolean): Found {
  return {
    end,
    filters: [{ type: 'sort', by, order: direction }],
    fixed: true,
    ...(assumed ? { assumed: 'order' as const } : {}),
  };
}

/** A Chinese order, with what may follow it: 最新优先, 最早的在前. */
function order(text: string, end: number, by: SortKey, direction: SortOrder, assumed = false): Found {
  const tail = eat(TAIL, text, end);
  return sorted(tail ? end + tail[0].length : end, by, direction, assumed);
}

export const sortAt: Rule = (env, p, boundary) => {
  const text = env.text;

  if (text.charAt(p) <= 'z') {
    if (!latinStart(text, p)) return null;
    const forms: ReadonlyArray<readonly [RegExp, SortKey, SortOrder]> = [
      [EN_NEWEST, 'date', 'desc'],
      [EN_OLDEST, 'date', 'asc'],
      [EN_LONGEST, 'runtime', 'desc'],
      [EN_SHORTEST, 'runtime', 'asc'],
      [ES_NEWEST, 'date', 'desc'],
      [ES_OLDEST, 'date', 'asc'],
      [ES_LONGEST, 'runtime', 'desc'],
      [ES_SHORTEST, 'runtime', 'asc'],
    ];
    for (const [pattern, by, direction] of forms) {
      const m = eat(pattern, text, p);
      if (m) return sorted(p + m[0].length, by, direction, undirected(m));
    }
    const m = eat(ES_NEW, text, p);
    return m && env.peek(p + m[0].length) ? sorted(p + m[0].trimEnd().length, 'date', 'desc', false) : null;
  }

  // All of these start with a common character (最, 新, 按): only where a phrase can start.
  if (!boundary) return null;
  let m = eat(NEWEST, text, p);
  if (m) return order(text, p + m[0].length, 'date', 'desc', undirected(m));
  m = eat(RECENT, text, p);
  if (m) {
    const end = p + m[0].length;
    return wordEnds(text, end) || '的出片电作'.includes(text.charAt(end)) ? order(text, end, 'date', 'desc') : null;
  }
  m = eat(OLDEST, text, p);
  if (m) return order(text, p + m[0].length, 'date', 'asc');
  m = eat(LONGEST, text, p);
  if (m) return order(text, p + m[0].length, 'runtime', 'desc', undirected(m));
  m = eat(SHORTEST, text, p);
  if (m) return order(text, p + m[0].length, 'runtime', 'asc');
  return null;
};
