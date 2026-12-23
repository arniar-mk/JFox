import { describe, expect, it } from 'vitest';
import { filterKey, requestOf, type Filter, type Interpretation } from '../src/index';
import {
  NOW,
  code,
  director,
  expectSound,
  genre,
  grouped,
  kind,
  kw,
  lang,
  like,
  little,
  much,
  not,
  person,
  released,
  rules,
  rulesWithKinds,
  runtime,
  series,
  sort,
  studio,
  subs,
  year,
  type Expected,
} from './kit';
import { Random } from './random';

/*
 * Property-style tests on generated requests. Everything random comes from
 * one seeded generator: a failure prints the seed and the request.
 */

// ---- a generator of requests whose reading is known ------------------------

interface Atom {
  /** Atoms of one family are never joined by a bare space ("2 hours 30 分钟" is one length, not two). */
  readonly family: string;
  readonly text: string;
  readonly filters: readonly Expected[];
  /** The phrase can take 不要 in front and then means the same filters, excluded. */
  readonly plain: boolean;
}

const CN = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九'];

function atom(
  r: Random,
  family: string,
  filters: readonly Expected[],
  plain: readonly string[],
  other: readonly string[] = [],
): Atom {
  const all = [...plain, ...other];
  const text = r.pick(all);
  return { family, text, filters, plain: plain.includes(text) };
}

const MAKERS: ReadonlyArray<(r: Random) => Atom> = [
  (r) => {
    const y = r.int(1990, 2026);
    return atom(
      r,
      'year',
      [released(y, null)],
      [`${y} 年以后`, `${y}年以后`, `${y}年之后`, `${y} 年以来`, `${y} or later`],
      [`since ${y}`, `从 ${y} 年起`, `desde ${y}`, `a partir de ${y}`, `${y} o posterior`],
    );
  },
  (r) => {
    const y = r.int(1990, 2026);
    return atom(
      r,
      'year',
      [released(null, y)],
      [`${y} 年以前`, `${y}年之前`, `${y} or earlier`],
      [`until ${y}`, `hasta ${y}`],
    );
  },
  (r) => {
    const y = r.int(1990, 2026);
    return atom(r, 'year', [year(y)], [`${y} 年`, `${y}年`, `in ${y}`], [`del año ${y}`]);
  },
  (r) => {
    const a = r.int(1990, 2024);
    const b = r.int(a + 1, 2026);
    return atom(
      r,
      'year',
      [released(a, b)],
      [`${a} 到 ${b} 年`, `${a}-${b}`, `${a}年至${b}年`, `${a}–${b} 年`],
      [`from ${a} to ${b}`, `de ${a} a ${b}`, `entre ${a} y ${b}`],
    );
  },
  (r) => {
    // Two years joined by 或 are one range. (Not plain: 不要 A 或 B excludes each of them.)
    const a = r.int(1990, 2025);
    return atom(
      r,
      'year',
      [released(a, a + 1)],
      [],
      [`${a}年或${a + 1}年`, `${a} 年或者 ${a + 1} 年`, `${a} or ${a + 1}`, `${a} o ${a + 1}`],
    );
  },
  (r) => {
    const n = r.int(2, 9);
    return atom(
      r,
      'year',
      [released(NOW.currentYear - n + 1, null)],
      [`近${CN[n]}年`, `最近 ${n} 年`],
      [`${n} 年内`, `last ${n} years`, `los últimos ${n} años`],
    );
  },
  (r) => {
    const n = r.int(30, 240);
    return atom(
      r,
      'runtime',
      [runtime(null, n)],
      [`${n} 分钟以内`, `${n}分钟以下`, `${n} min or less`],
      [`不超过 ${n} 分钟`, `under ${n} minutes`, `de menos de ${n} minutos`, `${n} minutos como máximo`],
    );
  },
  (r) => {
    const n = r.int(30, 240);
    return atom(
      r,
      'runtime',
      [runtime(n, null)],
      [`${n} 分钟以上`, `${n} min or more`],
      [`至少 ${n} 分钟`, `超过${n}分钟`, `over ${n} minutes`, `más de ${n} minutos`, `${n} minutos o más`],
    );
  },
  (r) => {
    const h = r.int(1, 4);
    return atom(
      r,
      'runtime',
      [runtime(null, h * 60)],
      [`${CN[h]}小时以内`, `${h} 小时以内`, `${h}h 以内`],
      [`不到${CN[h]}小时`, `under ${h} hours`, `menos de ${h} horas`],
    );
  },
  (r) => {
    const a = r.int(30, 150);
    const b = r.int(a + 1, 300);
    return atom(
      r,
      'runtime',
      [runtime(a, b)],
      [`${a} 到 ${b} 分钟`, `${a}-${b}分钟`, `${a}–${b} min`],
      [`entre ${a} y ${b} minutos`, `de ${a} a ${b} minutos`],
    );
  },
  (r) => {
    const n = r.int(30, 240);
    return atom(
      r,
      'runtime',
      [runtime(n - 15, n + 15)],
      [`${n} 分钟左右`],
      [`大约 ${n} 分钟`, `about ${n} minutes`, `unos ${n} minutos`],
    );
  },
  (r) =>
    atom(
      r,
      'subtitles',
      [lang('zh')],
      [],
      ['有中文字幕', '中文字幕', '中字', '带中字', 'Chinese subtitles', 'con subtítulos en chino'],
    ),
  (r) => atom(r, 'subtitles', [lang('en')], [], ['有英文字幕', '英文字幕', '英字', 'english subs']),
  (r) => atom(r, 'subtitles', [lang('ja')], [], ['日文字幕', '日语字幕', 'japanese subtitles']),
  (r) => atom(r, 'subtitles', [lang('es')], [], ['西班牙文字幕', 'Spanish subtitles', 'subtituladas en español']),
  (r) =>
    atom(
      r,
      'subtitles',
      [lang('zh'), lang('en')],
      [],
      ['中英双语字幕', '中英字幕', '中文和英文字幕', 'subtítulos en chino e inglés'],
    ),
  (r) => atom(r, 'subtitles', [subs], [], ['有字幕', '带字幕', 'with subtitles', '字幕', 'con subtítulos']),
  (r) =>
    atom(r, 'subtitles', [not(subs)], [], ['没有字幕', '无字幕', '不要字幕', 'no subtitles', '生肉', 'sin subtítulos']),
  (r) => atom(r, 'subtitles', [not(lang('en'))], [], ['没有英文字幕', 'no english subtitles', '不含英文字幕']),
  (r) =>
    atom(
      r,
      'dialogue',
      [much],
      ['对白多', '对白多一点', '台词比较多', '对白密集', 'more dialogue'],
      ['lots of dialogue', 'mucho diálogo', 'con más diálogo'],
    ),
  (r) =>
    atom(
      r,
      'dialogue',
      [little],
      ['对白少', '台词很少', '对白不多', 'less dialogue'],
      ['几乎没有对白', 'poco diálogo'],
    ),
  (r) => {
    const name = r.pick(['演员甲', '演员乙', '演员丙']);
    return atom(r, 'name', [person(name)], [name, `${name}主演`, `${name}的`, `${name}主演的`]);
  },
  (r) => atom(r, 'name', [person('演员丁')], ['演员丁', '小丁', 'ding', 'Ding']),
  (r) => atom(r, 'name', [person('Actor A')], ['Actor A', 'actor a']),
  (r) => atom(r, 'name', [series('夜话系列')], ['夜话系列', '夜话']),
  (r) => atom(r, 'name', [series('职场系列')], ['职场系列', '职场系列的']),
  (r) => atom(r, 'name', [series('Playa del Sur')], ['Playa del Sur', 'playa del sur']),
  (r) => atom(r, 'name', [director('导演乙')], ['导演乙', '导演乙执导', '导演乙导演的']),
  (r) => atom(r, 'name', [studio('片商一')], ['片商一', '片商一出品', '片商一的']),
  (r) => atom(r, 'name', [studio('La Casa')], ['La Casa'], ['películas de La Casa']),
  (r) => {
    const name = r.pick(['剧情', '夜晚', '日常', '旅行', '都市']);
    return atom(r, 'name', [genre(name)], [name, `${name}片`, `${name}向`, `${name}类`, `${name}题材`]);
  },
  (r) => {
    const [name, ref] = r.pick([
      ['夜话系列', 'series'],
      ['职场系列', 'series'],
      ['演员甲', 'person'],
      ['导演乙', 'director'],
      ['片商二', 'studio'],
    ] as const);
    return atom(
      r,
      'similar',
      [like(name, ref)],
      [`和${name}类似`, `跟${name}差不多`, `类似${name}`, `像${name}那样的`, `与 ${name} 相似`],
      [`similar to ${name}`, `parecidas a ${name}`],
    );
  },
  (r) => {
    const digits = String(r.int(100, 999));
    return atom(
      r,
      'code',
      [code(`JFX-${digits}`)],
      [`JFX-${digits}`, `jfx${digits}`, `jfx-${digits}`],
      [`番号 JFX-${digits}`],
    );
  },
  (r) =>
    atom(
      r,
      'sort',
      [sort('date', 'desc')],
      [],
      ['最新', '最新的', 'newest', '最新优先', '从新到旧', 'las más recientes'],
    ),
  (r) => atom(r, 'sort', [sort('date', 'asc')], [], ['最早', 'oldest', '最旧', 'más antiguas']),
  (r) =>
    atom(
      r,
      'sort',
      [sort('dialogue', 'desc')],
      [],
      ['对白最多', '对白最多的', 'most dialogue', '按对白排序', 'las de más diálogo'],
    ),
  (r) => atom(r, 'sort', [sort('runtime', 'asc')], [], ['最短', 'shortest', 'las más cortas']),
  (r) => atom(r, 'sort', [sort('runtime', 'desc')], [], ['最长', 'longest', 'más largas primero']),
  (r) => {
    const word = r.pick(['雨夜', '电车', '海边', '书店', '约定', '旅馆', 'night', 'visitor', 'harbour', 'lluvia']);
    return atom(r, 'keyword', [kw(word)], [word]);
  },
];

const SEPARATORS = ['、', '，', ',', ', ', '；', '; ', ' ', '  ', '\n', ' / ', '。', '\u{3000}', ' 、 '];
/** Separators with a word that joins and carries nothing. Only before a condition: 但雨夜 is one word. */
const BUT = ['，但', '，但是', ' 不过 ', '; but ', '，可是'];
const NOT_WORDS = ['不要', '排除', '不看', '不含', '除了'];
/** Exclusions said after the name: 演员甲以外. */
const NOT_AFTER = ['以外', '除外'];

interface Composed {
  readonly text: string;
  readonly expected: Expected[];
  readonly atoms: Atom[];
}

function compose(r: Random): Composed {
  const count = r.int(1, 5);
  const atoms: Atom[] = [];
  const keys = new Set<string>();
  for (let tries = 0; atoms.length < count && tries < 40; tries++) {
    let next = r.pick(MAKERS)(r);
    if (next.plain && r.bool(0.2)) {
      const latin = /^[a-z]/i.test(next.text) && !/[一-鿿]/.test(next.text);
      next = {
        ...next,
        text: latin ? `not ${next.text}` : r.pick(NOT_WORDS) + next.text,
        filters: next.filters.map((f) => not(f)),
      };
    } else if (next.family === 'name' && !next.text.endsWith('的') && r.bool(0.1)) {
      next = { ...next, text: next.text + r.pick(NOT_AFTER), filters: next.filters.map((f) => not(f)) };
    }
    const mine = next.filters.map((f) => (f.negated ? '-' : '+') + filterKey(f));
    if (mine.some((key) => keys.has(key))) continue;
    for (const key of mine) keys.add(key);
    atoms.push(next);
  }
  let text = '';
  atoms.forEach((a, i) => {
    if (i > 0) {
      const separator = a.family !== 'keyword' && r.bool(0.1) ? r.pick(BUT) : r.pick(SEPARATORS);
      text += separator.trim() === '' && separator !== '\n' && a.family === atoms[i - 1]!.family ? '、' : separator;
    }
    text += a.text;
  });
  return { text, expected: atoms.flatMap((a) => a.filters), atoms };
}

/** Filters and negation only, in order. */
function bare(reading: Interpretation): Expected[] {
  return grouped(reading).flatMap((group) => group.filters);
}
const normal = (filters: readonly Expected[]) => filters.map((f) => ({ ...f, negated: f.negated === true }));

// ---- the properties ---------------------------------------------------------

describe('composed requests', () => {
  it('reads 3000 generated requests exactly as they were put together', () => {
    const r = new Random(20261214);
    for (let i = 0; i < 3000; i++) {
      const { text, expected } = compose(r);
      const reading = rules.read(text, NOW);
      expect(bare(reading), `#${i} ${JSON.stringify(text)}`).toEqual(normal(expected));
      expectSound(text, reading, `#${i} ${JSON.stringify(text)}`);
    }
  });

  it('reads the same with scaffolding around the request', () => {
    const r = new Random(7);
    const before = ['我想看', '帮我找', '有没有', '想找', 'i want ', 'show me ', 'quiero ver '];
    const after = ['的片子', '的电影', '的作品'];
    for (let i = 0; i < 1000; i++) {
      const { text, expected } = compose(r);
      const wrapped = r.pick(before) + text + r.pick(after);
      const reading = rules.read(wrapped, NOW);
      expect(bare(reading), `#${i} ${JSON.stringify(wrapped)}`).toEqual(normal(expected));
      expectSound(wrapped, reading, `#${i} ${JSON.stringify(wrapped)}`);
      expect(reading.ignored.length, wrapped).toBeGreaterThanOrEqual(2);
    }
  });

  it('is indifferent to full-width forms', () => {
    const wide = (text: string) =>
      [...text]
        .map((ch) => {
          const c = ch.charCodeAt(0);
          if (ch === ' ') return '\u{3000}';
          return c >= 0x21 && c <= 0x7e ? String.fromCharCode(c + 0xfee0) : ch;
        })
        .join('');
    const r = new Random(11);
    for (let i = 0; i < 1000; i++) {
      const { text, expected, atoms } = compose(r);
      // A keyword is given back as typed: leave those requests to the other tests.
      if (atoms.some((a) => a.family === 'keyword')) continue;
      const reading = rules.read(wide(text), NOW);
      expect(bare(reading), `#${i} ${JSON.stringify(wide(text))}`).toEqual(normal(expected));
      expectSound(wide(text), reading, `#${i} ${JSON.stringify(wide(text))}`);
    }
  });

  it('is indifferent to traditional characters', () => {
    const pairs =
      '对對 话話 剧劇 类類 没沒 无無 两兩 时時 钟鐘 内內 语語 后後 来來 员員 导導 数數 带帶 职職 场場 与與 样樣 从從';
    const table = new Map(pairs.split(' ').map((p) => [p.charAt(0), p.charAt(1)] as const));
    const traditional = (text: string) => [...text].map((ch) => table.get(ch) ?? ch).join('');
    const r = new Random(13);
    for (let i = 0; i < 1000; i++) {
      const { text, expected, atoms } = compose(r);
      if (atoms.some((a) => a.family === 'keyword')) continue;
      const typed = traditional(text);
      const reading = rules.read(typed, NOW);
      expect(bare(reading), `#${i} ${JSON.stringify(typed)}`).toEqual(normal(expected));
      expectSound(typed, reading, `#${i} ${JSON.stringify(typed)}`);
    }
  });

  it('is indifferent to accents', () => {
    const r = new Random(19);
    for (let i = 0; i < 1000; i++) {
      const { text, expected } = compose(r);
      const plain = text.normalize('NFD').replace(/\p{M}/gu, '');
      for (const typed of [plain, text.normalize('NFD')]) {
        const reading = rules.read(typed, NOW);
        expect(bare(reading), `#${i} ${JSON.stringify(typed)}`).toEqual(normal(expected));
        expectSound(typed, reading, `#${i} ${JSON.stringify(typed)}`);
      }
    }
  });

  it('gives every token a span that reads as that token by itself', () => {
    const r = new Random(17);
    for (let i = 0; i < 1000; i++) {
      const { text } = compose(r);
      for (const group of grouped(rules.read(text, NOW))) {
        const from = text.slice(group.span[0], group.span[1]);
        expect(bare(rules.read(from, NOW)), `#${i} ${JSON.stringify(from)} of ${JSON.stringify(text)}`).toEqual(
          group.filters,
        );
      }
    }
  });
});

// ---- the way back -------------------------------------------------------------

const KEYWORDS = [
  '雨夜',
  '2024',
  '演员甲',
  '不要',
  '最新',
  'a b',
  '雨夜的访客',
  '对白多',
  'night visitor',
  '和服、店',
  'x”y',
  'JFX-204',
];
const NAMES: ReadonlyArray<(r: Random) => Filter> = [
  (r) => person(r.pick(['演员甲', '演员乙', '演员丁', 'Actor A'])),
  (r) => series(r.pick(['夜话系列', '职场系列', '旅情系列'])),
  (r) => director(r.pick(['导演甲', '导演乙'])),
  (r) => studio(r.pick(['片商一', '片商二'])),
  (r) => genre(r.pick(['剧情', '夜晚', '日常', '温泉'])),
];

function randomFilter(r: Random): Filter {
  switch (r.int(0, 11)) {
    case 0:
      return kw(r.pick(KEYWORDS));
    case 1:
      return code(`${r.pick(['JFX', 'ABC', 'QZ'])}-${r.int(10, 99999)}`);
    case 2:
    case 3:
      return r.pick(NAMES)(r);
    case 4: {
      const a = r.int(1950, 2026);
      const shape = r.int(0, 3);
      if (shape === 0) return released(a, null);
      if (shape === 1) return released(null, a);
      return shape === 2 ? year(a) : released(a, r.int(a, 2027));
    }
    case 5: {
      const a = r.int(1, 600);
      const shape = r.int(0, 3);
      if (shape === 0) return runtime(a, null);
      if (shape === 1) return runtime(null, a);
      return shape === 2 ? runtime(a, a) : runtime(a, r.int(a, 900));
    }
    case 6:
      return subs;
    case 7:
      return lang(r.pick(['zh', 'en', 'ja', 'ko', 'es']));
    case 8:
      return r.pick([much, little]);
    case 9: {
      if (r.bool(0.3)) return like(r.pick(KEYWORDS), 'text');
      if (r.bool(0.2)) return like(`JFX-${r.int(100, 999)}`, 'code');
      const named = r.pick(NAMES.slice(0, 4))(r) as Extract<Filter, { value: string }>;
      return like(named.value, named.type as 'person' | 'series' | 'director' | 'studio');
    }
    case 10:
      return sort(r.pick(['date', 'dialogue', 'runtime'] as const), r.pick(['asc', 'desc'] as const));
    default:
      return kind(r.pick(['live-action', 'animation'] as const));
  }
}

describe('canonical phrases', () => {
  it('are read back as the tokens they were written from, in both languages', () => {
    const r = new Random(23);
    for (let i = 0; i < 2000; i++) {
      const tokens: Expected[] = [];
      const keys = new Set<string>();
      for (let n = r.int(1, 5); n > 0; n--) {
        const filter = randomFilter(r);
        const token = { ...filter, negated: filter.type !== 'sort' && r.bool(0.25) };
        const key = (token.negated ? '-' : '+') + filterKey(token);
        if (keys.has(key)) continue;
        keys.add(key);
        tokens.push(token);
      }
      for (const locale of ['zh-CN', 'en'] as const) {
        const request = requestOf(tokens, locale);
        expect(bare(rulesWithKinds.read(request, NOW)), `#${i} ${JSON.stringify(request)}`).toEqual(tokens);
      }
    }
  });
});

// ---- anything at all ----------------------------------------------------------

const PIECES = [
  ...MAKERS.map((make) => make(new Random(1)).text),
  ...['不要', '没有', '非', '无', '不', '别', '-', '除了', '以外', 'not ', 'no ', 'without '],
  ...['和', '跟', '像', '类似', '一样', '那样', '差不多', 'like ', 'similar to '],
  ...[
    '的',
    '的片子',
    '我想看',
    '有没有',
    '找',
    '看',
    '要',
    '有',
    '是',
    '片',
    '一点',
    '或',
    '或者',
    'or ',
    'and ',
    'the ',
  ],
  ...['sin ', 'ni ', 'que no sean ', 'nada de ', 'como ', 'similar a ', 'más ', 'menos ', 'de ', 'la ', 'los ', 'y '],
  ...[
    'o ',
    'e ',
    'con ',
    'solo con ',
    'películas ',
    'quiero ver ',
    'nuevas ',
    'recientes',
    'años ',
    'horas ',
    'hasta ',
  ],
  ...['年', '小时', '分钟', '半', '以内', '以上', '前', '后', '到', '最', '多', '少', '字幕', '对白', '话', '中', '日'],
  ...['雨', '夜', '客', '人', 'a', 'b', 'jfx', 'JFX', '0', '2', '2024', '204', '90', '1.5', '９０', 'Ａ'],
  ...[
    '、',
    '，',
    ',',
    '；',
    ';',
    '。',
    '.',
    '！',
    '?',
    '/',
    '|',
    '(',
    ')',
    '（',
    '）',
    '【',
    '】',
    ':',
    '：',
    '~',
    '–',
    '+',
    '&',
  ],
  ...['“', '”', '"', '「', '」', '《', '》', '‘', '’', "'"],
  ...[' ', '  ', '\t', '\n', '\r\n', '\u{3000}', '\u{a0}', '\u{200b}', '\u{200d}', '\u{feff}', '\u{0}', '\u{7f}'],
  ...[
    '\u{1F600}',
    '\u{20BB7}',
    'e\u{301}',
    '\u{301}',
    '\u{3099}',
    'か\u{3099}',
    '\u{d800}',
    '\u{dc00}',
    '\u{fe0f}',
    '\u{fffd}',
  ],
  ...['演员甲', '演员', '甲', '小丁', '夜话', '系列', '剧情', '夜晚', '张三', '片商一', '导演', '主演', 'Actor A'],
];

function noise(r: Random, pieces: number): string {
  let text = '';
  for (let i = 0; i < pieces; i++) text += r.pick(PIECES);
  return text;
}

describe('any input', () => {
  it('is read soundly: 4000 strings of grammar words, names, punctuation and rubbish', () => {
    const r = new Random(31);
    for (let i = 0; i < 4000; i++) {
      const text = noise(r, r.int(0, 14));
      const label = `#${i} ${JSON.stringify(text)}`;
      const reading = rules.read(text, NOW);
      expectSound(text, reading, label);
      expect(rules.read(text, NOW), label).toEqual(reading);
    }
  });

  it('reads its own canonical form the same way', () => {
    const r = new Random(37);
    for (let i = 0; i < 3000; i++) {
      const text = noise(r, r.int(1, 10));
      const reading = rules.read(text, NOW);
      const tokens = bare(reading);
      // As the interface would: the tokens as they came, alternatives and all.
      const request = requestOf(reading.tokens);
      expect(bare(rules.read(request, NOW)), `#${i} ${JSON.stringify(text)} → ${JSON.stringify(request)}`).toEqual(
        tokens,
      );
    }
  });

  it('is read soundly without a current year, and relative years are then not read', () => {
    const r = new Random(41);
    for (const currentYear of [Number.NaN, 0, 2026.5, Number.POSITIVE_INFINITY, -1]) {
      for (let i = 0; i < 300; i++) {
        const text = noise(r, r.int(0, 10));
        expectSound(text, rules.read(text, { currentYear }), `${currentYear} ${JSON.stringify(text)}`, {
          context: { currentYear },
        });
      }
      expect(bare(rules.read('去年、近两年、十年前', { currentYear }))).toEqual([
        { ...kw('去年'), negated: false },
        { ...kw('近两年'), negated: false },
        { ...kw('十年前'), negated: false },
      ]);
      expect(bare(rules.read('2024 年以后', { currentYear }))).toEqual([{ ...released(2024, null), negated: false }]);
    }
  });

  it('survives values that are not strings or contexts', () => {
    const odd = [undefined, null, 42, {}, [], Symbol.iterator] as unknown as string[];
    for (const value of odd) {
      expect(rules.read(value, NOW)).toEqual({ text: '', tokens: [], ignored: [], remainder: [], conflicts: [] });
    }
    expect(bare(rules.read('去年', undefined as never))).toEqual([{ ...kw('去年'), negated: false }]);
  });

  // Tried again when something else took the machine in between.
  it('takes time in proportion to the length of the input, whatever it repeats', { retry: 3, timeout: 60_000 }, () => {
    // Eight times the input may take at most eighteen times as long. Measured on an M4: linear
    // shapes take 7–10 times as long; before 类似 looked only at nearby openers, 和…类似 took 30
    // times as long (and 30,000 characters of it a second). A pass that takes pieces out of the
    // middle of a clause shows here too: 14 to 25 times on an M4, 30 on a small server, and 81
    // for 还是, which also copied all that came before it.
    const { performance } = globalThis as unknown as { performance: { now(): number } };
    const best = (text: string) => {
      let fastest = Infinity;
      for (let run = 0; run < 5; run++) {
        const start = performance.now();
        rules.read(text, NOW);
        fastest = Math.min(fastest, performance.now() - start);
      }
      return fastest;
    };
    const shapes: ReadonlyArray<(n: number) => string> = [
      (n) => '和'.repeat(n) + '类似'.repeat(n),
      (n) => '像'.repeat(n) + '一样'.repeat(n),
      (n) => '“x'.repeat(n),
      ...['还是 ', '去年或今年 ', '去年以外的 ', '不要 2024 年 ', '不要最新 ', '类似雨夜 ', '和雨夜类似 '].map(
        (phrase) => (n: number) => phrase.repeat(n / 2),
      ),
    ];
    for (const shape of shapes) {
      best(shape(2500));
      const small = best(shape(2500));
      const large = best(shape(20_000));
      expect(large, `${shape(1)}: ${small.toFixed(1)} ms → ${large.toFixed(1)} ms`).toBeLessThan(
        Math.max(18 * small, 100),
      );
    }
  });

  it('stays quick on very long input', () => {
    const r = new Random(43);
    const long = noise(r, 20_000);
    const repeated =
      '不要'.repeat(5000) + '“'.repeat(5000) + '和'.repeat(5000) + '类似'.repeat(5000) + '2024'.repeat(5000);
    for (const text of [long, repeated, 'a'.repeat(200_000), '、'.repeat(200_000), '\u{301}'.repeat(100_000)]) {
      const reading = rules.read(text, NOW);
      expect(reading.text.length).toBe(text.length);
      expect(reading.conflicts.length).toBeLessThanOrEqual(32);
    }
  }, 20_000);
});
