import { fold, isAsciiAlnum } from '../fold';
import type { ContentKind } from '../types';
import { startsName } from './entity';
import { releasedAt } from './released';
import { runtimeAt } from './runtime';
import { eat, latinStart, sticky, wordEnds, type Env, type Rule } from './shared';

/*
 * The small words: a catalogue code, a content kind, and the three kinds of
 * marker that are not conditions themselves but act on their neighbours:
 * "like" (和 … 类似), "not" (不要), and scaffolding (我想看, 的片子, 和).
 * Markers are only proposed here; whether one really plays its part is
 * decided when the whole clause is known (resolve.ts).
 */

// ---- catalogue code ---------------------------------------------------------

const CODE = sticky(String.raw`(?:(番号|编号|代码)(?: ?(?:是|为|:))? ?)?([a-z]{2,6})(-| )?(\d{2,5})(?![a-z0-9])`);

/** English and Spanish words that are followed by numbers in a request and are not the letters of a code. */
const NOT_A_PREFIX = new Set(
  (
    'after before since from until till in of year years under over above below top last past than to and or no not ' +
    'like about around within least most by at on up the an is are with without except min mins max code id film ' +
    'films movie movies title titles part vol ep season disc cd dvd mp hd uhd bd page age aged best only just for ' +
    'exactly roughly approx circa between through during minus plus sans sub subs hour hours hr hrs minute minutes ' +
    'en sin con de del el la los las un unos unas entre hasta desde hace casi nuevos nuevas'
  ).split(' '),
);

export const codeAt: Rule = (env, p) => {
  const text = env.text;
  if (!latinStart(text, p) && text.charAt(p) <= 'z') return null;
  const m = eat(CODE, text, p);
  if (!m) return null;
  const [, label, letters, separator, digits] = m as unknown as [
    string,
    string | undefined,
    string,
    string | undefined,
    string,
  ];
  if (label === undefined && !env.lexicon.codePrefixes.has(letters)) {
    if (NOT_A_PREFIX.has(letters)) return null;
    // "abc 2024" is a word and a year unless the catalogue knows the letters.
    const year = digits.length === 4 ? Number(digits) : 0;
    if (separator === ' ' && year >= 1900 && year <= 2099) return null;
    // "night 119–195 min" is a word and a length: the number starts a longer phrase of its own.
    if (separator === ' ') {
      const q = p + m[0].length - digits.length;
      const other = runtimeAt(env, q, true) ?? releasedAt(env, q, true);
      if (other && other.end > q + digits.length) return null;
    }
  }
  return {
    end: p + m[0].length,
    filters: [{ type: 'code', value: `${letters.toUpperCase()}-${digits}` }],
    ref: 'code',
  };
};

// ---- content kind -------------------------------------------------------------

const KINDS: ReadonlyArray<readonly [ContentKind, RegExp]> = [
  [
    'animation',
    sticky(String.raw`动画片|动画|动漫|番剧|新番|(?:anime|animation|animated|animacion|animad[oa]s?)(?![a-z])`),
  ],
  ['live-action', sticky(String.raw`真人版|真人片|真人|实拍|(?:live[- ]action|accion real)(?![a-z])`)],
];

/** Read only when the catalogue offers more than one kind: version 1 offers one, and 动漫 stays a keyword. */
export const kindAt: Rule = (env, p, boundary) => {
  if (env.lexicon.kinds.size === 0 || !boundary) return null;
  const text = env.text;
  if (!latinStart(text, p)) return null;
  for (const [kind, pattern] of KINDS) {
    if (!env.lexicon.kinds.has(kind)) continue;
    const m = eat(pattern, text, p);
    if (!m) continue;
    const end = p + m[0].length;
    return wordEnds(text, end) || env.peek(end) ? { end, filters: [{ type: 'kind', value: kind }] } : null;
  }
  return null;
};

// ---- "like" -------------------------------------------------------------------

export interface SimilarMark {
  readonly end: number;
  /** May stand before its X: 类似 X, like X. */
  readonly before: boolean;
  /** May stand after its X: X 类似, 和 X 一样. */
  readonly after: boolean;
  /** Standing before, takes unread text as X; otherwise only a name, a code or quoted text. */
  readonly open: boolean;
}

const SIMILAR_WORDS: Readonly<Record<string, readonly [before: boolean, after: boolean, open: boolean]>> = {
  类似于: [true, false, true],
  相似于: [true, false, true],
  近似于: [true, false, true],
  如同: [true, false, true],
  类似: [true, true, true],
  相似: [true, true, true],
  近似: [true, true, true],
  像: [true, false, false],
  相像: [false, true, false],
  相近: [false, true, false],
  相仿: [false, true, false],
  差不多: [false, true, false],
  一样: [false, true, false],
  同类型: [false, true, false],
  同类: [false, true, false],
  同款: [false, true, false],
  同风格: [false, true, false],
  那样: [false, true, false],
  似的: [false, true, false],
  'similar to': [true, false, true],
  'similar a': [true, false, true],
  'similares a': [true, false, true],
  'parecido a': [true, false, true],
  'parecida a': [true, false, true],
  'parecidos a': [true, false, true],
  'parecidas a': [true, false, true],
  'del estilo de': [true, false, true],
  'al estilo de': [true, false, true],
  'more like': [true, false, true],
  'akin to': [true, false, true],
  'such as': [true, false, true],
  like: [true, false, true],
  alike: [false, true, false],
  similar: [false, true, false],
  como: [true, false, false],
};

function alternation(words: Iterable<string>): string {
  return [...words]
    .sort((a, b) => b.length - a.length)
    .map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('|');
}

const SIMILAR = sticky(alternation(Object.keys(SIMILAR_WORDS)));

function latinWordAt(text: string, p: number, m: RegExpExecArray): boolean {
  const word = m[0];
  if (isAsciiAlnum(word.charAt(0)) && !latinStart(text, p)) return false;
  return !(isAsciiAlnum(word.charAt(word.length - 1)) && isAsciiAlnum(text.charAt(p + word.length)));
}

export function similarAt(env: Env, p: number): SimilarMark | null {
  const m = eat(SIMILAR, env.text, p);
  if (!m || !latinWordAt(env.text, p, m)) return null;
  const [before, after, open] = SIMILAR_WORDS[m[0]]!;
  return { end: p + m[0].length, before, after, open };
}

// ---- "not" ----------------------------------------------------------------------

export interface NotMark {
  readonly end: number;
  /** One character (非, 无, 不): only counts directly before a recognised condition. */
  readonly weak: boolean;
  /** May also close a clause and exclude what came before it: 剧情片不要. */
  readonly after: boolean;
}

const NOT_WORDS =
  '不要有 不要 不想要 不想看 不看 不考虑 不喜欢 不爱看 讨厌 别要 别给我 别来 别是 不含 不带 不包括 不包含 不是 不能有 不能是 ' +
  '不得有 排除掉 排除 除了 除去 除开 去掉 去除 过滤掉 过滤 屏蔽掉 屏蔽 剔除 略过 跳过 没有 不选 拒绝';
const NOT_WORDS_EN = [
  'but not',
  'not',
  'no',
  'without',
  'except for',
  'except',
  'excluding',
  'exclude',
  'minus',
  'sans',
];
const NOT_WORDS_ES = ['sin', 'nada de', 'que no sea', 'que no sean', 'excepto', 'salvo', 'excluyendo'];
const NOT = sticky(alternation([...NOT_WORDS.split(' '), ...NOT_WORDS_EN, ...NOT_WORDS_ES]));
const NOT_WEAK = sticky('[非无没不别]');
/** The negations that may come last: 剧情片不要, 演员甲的不看. */
const NOT_AFTER = new Set(['不要', '不看', '不想看', '不想要', '不考虑', '不喜欢']);
/** `-剧情`, as search boxes have it: at the start of a word, directly before it. */
const MINUS = sticky(String.raw`-(?=[\p{L}\p{N}"“「『《])`);

export function notAt(env: Env, p: number, boundary: boolean): NotMark | null {
  const text = env.text;
  const m = eat(NOT, text, p);
  if (m && latinWordAt(text, p, m)) return { end: p + m[0].length, weak: false, after: NOT_AFTER.has(m[0]) };
  if (!boundary) return null;
  if (eat(MINUS, text, p)) return { end: p + 1, weak: false, after: false };
  // 不过 is a word of its own, not 不 before 过.
  if (!eat(NOT_WEAK, text, p) || fillerAt(env, p, boundary)) return null;
  return { end: p + 1, weak: true, after: false };
}

// ---- scaffolding ---------------------------------------------------------------

export interface FillerMark {
  readonly end: number;
  /** A request word that is scaffolding wherever it opens a stretch: 我想看, 有没有. */
  readonly strong: boolean;
  /** Scaffolding when a condition follows: 找, 要, 有. */
  readonly lead: boolean;
  /** Scaffolding when a condition comes before: 的, 的片子, 一点. */
  readonly trail: boolean;
  /** 和, 跟, 与, 同: also opens "和 X 类似". */
  readonly pair: boolean;
  /**
   * 或, 还是, or: joins the things one "不要" excludes, and two years or lengths into
   * one range; anywhere else it is not understood (except 还是 opening a clause).
   */
  readonly either: boolean;
  /** 和, 以及, and: after an excluded condition, the next one is excluded too. */
  readonly joins: boolean;
  /** 以外, 之外, 除外: right after a condition, excludes it (演员甲以外的), unless a 除了 already did. */
  readonly excludes: boolean;
}

const STRONG =
  '我想要看 我想看看 我想看 我想找找 我想找 我想要 我要看 我要找 我想 想看看 想看 想找找 想找 想要 帮我找找 帮我找 帮我搜搜 ' +
  '帮我搜 帮我推荐 帮忙找 给我找 给我来点 给我来个 给我来部 给我来一部 给我来 给我推荐 给我看 给我 来一点 来点 来一部 来部 来个 ' +
  '来些 来几部 找一下 找找看 找找 搜一下 搜索 ' +
  '查找 查一下 推荐一下 推荐几部 推荐一些 推荐点 推荐 有没有 有什么 有哪些 有无 请问 请帮我 麻烦 求推荐 看看有没有 ' +
  '要不要 是不是 能不能 会不会 可不可以';
const STRONG_EN = [
  'i want to watch',
  'i want to see',
  'i want to find',
  'i want',
  'i would like',
  "i'd like",
  'show me',
  'find me',
  'give me',
  'looking for',
  'search for',
  'look for',
];
const STRONG_ES = [
  'quiero ver',
  'quisiera ver',
  'me gustaria ver',
  'busco',
  'buscar',
  'estoy buscando',
  'muestrame',
  'recomiendame',
  'por favor',
];
const LEAD =
  '找 搜 看 要 有 是 请 来 求 只看 只要 只有 只限 仅看 仅限 仅 只 必须是 必须有 必须 需要 要求 最好是 最好有 最好 希望是 希望 ' +
  '得是 得有 应该是 应该 还要 另外 然后 再 也要 也 又 都 就 在 由 属于 关于 发行于 上映于 发行在 出品于 发行时间 上映时间 ' +
  '发行年份 我 其中 当中 里面有 里有 一部 几部 一些 一个 几个 那种 这种 还是';
const TRAIL =
  '的片子 的电影 的作品 的影片 的那种 的那些 的片 那种 那些 这种 之类的 之类 什么的 片 一点 一些 点 些 的话 优先 为主 即可 ' +
  '就行 就好 就可以 都行 都可以 也行 吧 呢 吗 啊 呀 哦 嘛 谢谢 发行的 上映的 出的 出品的 拍的 系列 风格 类型 感觉 以外 之外 除外 ' +
  '里面 里 中 当中 之中 演的 主演的 出演的 导的 执导的';
const JOINS = '和 与 及 以及 跟 同 还有 并且 而且 且 同时 加上 外加 and & plus also';
const JOINS_ES = ['y', 'e', 'ni', 'ni de', 'ni con', 'ademas', 'tambien'];
/** Words that join two conditions and carry neither: unlike 和, they do not carry a 不要 over. */
const BUT = '但 但是 不过 可是 然而 只不过 一起 一同 共同 合作 合演 同台 however';
const BOTH = `${JOINS} ${BUT} 的 电影 片子 作品 影片 发行 上映 出品 年份 时长 片长`;
const BOTH_EN =
  'i want to watch see find me show search for looking give something anything movie movies film ' +
  'films title titles video videos one ones with starring featuring by from directed that which has have is are ' +
  'the a an please in of some only just released made runtime length duration sorted sort ordered order first it ' +
  'should be must but';
const BOTH_ES =
  'quiero ver hay algo pelicula peliculas peli pelis titulo titulos el la los las lo un una unos unas algun alguna ' +
  'algunos algunas de del con por en que es tiene tienen tenga tengan dure duren duracion ordenar primero ' +
  'solamente pero';
const PARTICIPLES_ES = 'estrenad dirigid protagonizad producid hech ordenad'
  .split(' ')
  .flatMap((stem) => ['o', 'a', 'os', 'as'].map((ending) => stem + ending));
/** "solo", "sea" and "Sean" are also words or names elsewhere: they are read in a phrase that is Spanish. */
const PHRASES_ES = [
  'que sea',
  'que sean',
  'solo con',
  'solo de',
  'solo en',
  'solo el',
  'solo la',
  'solo los',
  'solo las',
  'solo peliculas',
];
const PAIR = new Set(['和', '跟', '与', '同']);
const JOINING = new Set([...JOINS.split(' '), ...JOINS_ES]);
const EITHER = new Set(['或者', '或', '还是', 'or', 'o', 'u']);
const EXCLUDING = new Set(['以外', '之外', '除外']);

type Flags = Omit<FillerMark, 'end'>;
const FILLERS = new Map<string, Flags>();
function add(words: Iterable<string>, strong: boolean, lead: boolean, trail: boolean): void {
  for (const word of words) {
    if (word === '') continue;
    const known = FILLERS.get(word);
    FILLERS.set(word, {
      strong: strong || (known?.strong ?? false),
      lead: lead || (known?.lead ?? false),
      trail: trail || (known?.trail ?? false),
      pair: PAIR.has(word),
      either: EITHER.has(word),
      joins: JOINING.has(word),
      excludes: EXCLUDING.has(word),
    });
  }
}
add(STRONG.split(' '), true, true, false);
add(STRONG_EN, true, true, false);
add(STRONG_ES, true, true, false);
add(LEAD.split(' '), false, true, false);
add(TRAIL.split(' '), false, false, true);
add(BOTH.split(' '), false, true, true);
add(BOTH_EN.split(' '), false, true, true);
add([...BOTH_ES.split(' '), ...PARTICIPLES_ES, ...JOINS_ES, ...PHRASES_ES], false, true, true);
add(EITHER, false, false, false);

/** Spanish "y" is "e" before an i (Hanako e Ichika). Any other e is a letter (E cup). */
const FILLER = sticky(`${alternation([...FILLERS.keys()].filter((word) => word !== 'e'))}|e(?= h?i)`);

/** The words a stretch of unread text may end in when nothing recognised follows: 雨夜的电影 is about 雨夜. */
export const CLOSING = new RegExp(`(?:的片子|的电影|的作品|的影片|的片|的那种|之类的?|什么的|有吗|有没有|吗|呢)$`, 'u');

export function fillerAt(env: Env, p: number, boundary: boolean): FillerMark | null {
  const text = env.text;
  const m = eat(FILLER, text, p);
  if (!m) return null;
  const latin = isAsciiAlnum(m[0].charAt(0)) || m[0] === '&';
  if (latin ? !latinWordAt(text, p, m) : !boundary) return null;
  // 剧情的片山花子: what follows the 的 may be a name rather than 片.
  const word = m[0].startsWith('的') && startsName(env, p + 1) ? '的' : m[0];
  return { end: p + word.length, ...FILLERS.get(word)! };
}

/** 昭和, 参与, 共同, 埃及: the character ends a word and joins nothing. */
const IN_WORD: Readonly<Record<string, string>> = {
  和: '昭令大平共温柔暖缓调饱亲随祥中总明',
  与: '参给授赠付关',
  同: '共相不合协雷一陪认赞如',
  跟: '高脚后',
  及: '以涉普埃触波追',
  且: '而并尚苟',
  或: '间抑倘',
};

/** 和 or 或 in the middle of unread text: 雨夜和演员甲. Whether it joins depends on what follows. */
export function joinAt(env: Env, p: number): FillerMark | null {
  const filler = fillerAt(env, p, true);
  if (!filler || !(filler.joins || filler.either)) return null;
  const word = env.text.slice(p, filler.end);
  return IN_WORD[word]?.includes(env.text.charAt(p - 1)) ? null : filler;
}

// ---- what may be ignored ---------------------------------------------------------

/** Every word and phrase that is ever reported as ignored, folded. */
const SCAFFOLDING = new Set<string>(FILLERS.keys());
for (const word of CLOSING.source.replace(/[()?:$]/g, '').split('|')) SCAFFOLDING.add(word);
SCAFFOLDING.add('之类的');
const LONGEST_SCAFFOLD = Math.max(...[...SCAFFOLDING].map((w) => w.length));
const BETWEEN = /[^\p{L}\p{N}\p{M}]/u;

/**
 * The text is nothing but scaffolding: words that may be reported as ignored
 * (我想看, 的片子, 和, 但, "i want"), with spaces and punctuation between.
 * `chain` takes a second reader's `ignored` only where this holds, and the
 * tests hold every reading to it.
 */
export function isScaffolding(text: string): boolean {
  const folded = fold(typeof text === 'string' ? text : '').text;
  // Can it be cut into scaffolding? Latin words only at word boundaries.
  const reach = new Uint8Array(folded.length + 1);
  reach[0] = 1;
  for (let i = 0; i < folded.length; i++) {
    if (!reach[i]) continue;
    if (BETWEEN.test(folded.charAt(i))) reach[i + 1] = 1;
    for (let n = 1; n <= LONGEST_SCAFFOLD && i + n <= folded.length; n++) {
      const inWord = isAsciiAlnum(folded.charAt(i + n - 1)) && isAsciiAlnum(folded.charAt(i + n));
      if (!inWord && SCAFFOLDING.has(folded.slice(i, i + n))) reach[i + n] = 1;
    }
  }
  return reach[folded.length] === 1;
}
