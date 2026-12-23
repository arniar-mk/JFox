import { isAsciiAlnum } from '../fold';
import type { Entity, EntityType } from '../lexicon';
import type { Filter } from '../types';
import { eat, latinStart, sticky, wordEnds, type Env, type Found, type Rule } from './shared';

/*
 * Names from the vocabulary: people, series, directors, studios, genres, by
 * name or by alias. The longest name that starts at a position wins.
 *
 * A name of three characters or more is recognised anywhere, also in the
 * middle of unread text. A name of one or two characters could be part of
 * any word, so it must stand on its own: 夜晚 in "夜晚的" is the genre, in
 * "夜晚电车" it is not. Latin names need word boundaries.
 *
 * A word for the role next to a name is part of the phrase (演员甲主演,
 * 导演 导演乙, 剧情片, 剧情向) and decides between headings when one name is
 * listed under several.
 */

const ROLE_BEFORE = sticky(
  String.raw`(主演|出演|演员|导演|监督|系列|片商|厂牌|类型|题材|标签|分类|actor|actress|cast|directora|director|series|studio|genre|tag|actriz|reparto|serie|estudio|productora|genero)(?: ?(?:是|为|叫|:))? ?`,
);
const ROLE_OF: Readonly<Record<string, EntityType>> = {
  主演: 'person',
  出演: 'person',
  演员: 'person',
  actor: 'person',
  actress: 'person',
  cast: 'person',
  actriz: 'person',
  reparto: 'person',
  导演: 'director',
  监督: 'director',
  director: 'director',
  directora: 'director',
  系列: 'series',
  series: 'series',
  serie: 'series',
  片商: 'studio',
  厂牌: 'studio',
  studio: 'studio',
  estudio: 'studio',
  productora: 'studio',
  类型: 'genre',
  题材: 'genre',
  标签: 'genre',
  分类: 'genre',
  genre: 'genre',
  tag: 'genre',
  genero: 'genre',
};
const ROLE_AFTER: Readonly<Record<EntityType, RegExp>> = {
  person: sticky(String.raw` ?(?:主演|出演|参演|领衔|演(?=的|过))`),
  director: sticky(String.raw` ?(?:执导|导演|监督|导(?=的|过))`),
  series: sticky(String.raw` ?系列`),
  studio: sticky(String.raw` ?(?:出品|制作|发行)`),
  genre: sticky(
    String.raw` ?(?:类型|题材|元素|主题|风格|为主|丰富|居多|向|类(?!似)|系(?!列)|片(?!子|段|名|单|长|商)|风|多(?!少))`,
  ),
};

interface Hit {
  readonly end: number;
  readonly key: string;
  readonly entities: readonly Entity[];
}

/** Every name that starts at `p`, longest first. */
function* namesAt(env: Env, p: number): Generator<Hit> {
  const { text, lexicon } = env;
  if (!lexicon.firsts.has(text.charAt(p))) return;
  for (const length of lexicon.lengths) {
    if (p + length > text.length) continue;
    const key = text.slice(p, p + length);
    const entities = lexicon.entries.get(key);
    if (!entities) continue;
    if (isAsciiAlnum(key.charAt(0)) && !latinStart(text, p)) continue;
    if (isAsciiAlnum(key.charAt(length - 1)) && isAsciiAlnum(text.charAt(p + length))) continue;
    yield { end: p + length, key, entities };
  }
}

export function startsName(env: Env, p: number): boolean {
  return !namesAt(env, p).next().done;
}

/** A name this short has to stand alone. Latin names are covered by their word boundaries. */
function isShort(key: string): boolean {
  return !isAsciiAlnum(key.charAt(0)) && [...key].length <= 2;
}

function toFilter(entity: Entity): Filter {
  return { type: entity.type, value: entity.name };
}

function build(hit: Hit, end: number, chosen: Entity): Found {
  const others = hit.entities.filter((e) => e !== chosen).map(toFilter);
  return {
    end,
    filters: [toFilter(chosen)],
    ...(chosen.type === 'genre' ? {} : { ref: chosen.type }),
    ...(others.length > 0 ? { alternatives: others } : {}),
  };
}

/** The role word after the name, if it fits one of the name's headings and is not the start of the next name. */
function roleAfter(env: Env, hit: Hit, only?: EntityType): { end: number; entity: Entity } | null {
  for (const entity of hit.entities) {
    if (only && entity.type !== only) continue;
    const m = eat(ROLE_AFTER[entity.type], env.text, hit.end);
    if (!m) continue;
    const word = hit.end + (m[0].startsWith(' ') ? 1 : 0);
    if (startsName(env, word)) continue;
    return { end: hit.end + m[0].length, entity };
  }
  return null;
}

/** What many a Japanese given name ends in. */
const NAME_ENDING = sticky('[子美奈香恵惠江代菜乃穂衣音花華华央]');

/** 佐藤桜子 where only 佐藤桜 is known: the name of somebody else, not 佐藤桜 and a 子. */
function goesOn(env: Env, { end, key, entities }: Hit): boolean {
  if (isAsciiAlnum(key.charAt(0)) || !eat(NAME_ENDING, env.text, end) || startsName(env, end)) return false;
  return (
    entities.every(({ type }) => type === 'person' || type === 'director') &&
    (wordEnds(env.text, end + 1) || eat(ROLE_AFTER.person, env.text, end + 1) !== null || env.peek(end + 1))
  );
}

export const entityAt: Rule = (env, p, boundary) => {
  const text = env.text;

  for (const hit of namesAt(env, p)) {
    if (goesOn(env, hit)) continue;
    const role = roleAfter(env, hit);
    if (isShort(hit.key) && !(boundary && (role || wordEnds(text, hit.end) || env.peek(hit.end)))) continue;
    return role ? build(hit, role.end, role.entity) : build(hit, hit.end, hit.entities[0]!);
  }

  // 导演 导演乙, 类型：剧情, director 导演乙
  const m = eat(ROLE_BEFORE, text, p);
  if (!m) return null;
  if (text.charAt(p) <= 'z' ? !latinStart(text, p) : !boundary) return null;
  const type = ROLE_OF[m[1]!]!;
  for (const hit of namesAt(env, p + m[0].length)) {
    const entity = hit.entities.find((e) => e.type === type);
    if (!entity || goesOn(env, hit)) continue;
    const role = roleAfter(env, hit, type);
    if (isShort(hit.key) && !(role || wordEnds(text, hit.end) || env.peek(hit.end))) continue;
    return build(hit, role ? role.end : hit.end, entity);
  }
  return null;
};
