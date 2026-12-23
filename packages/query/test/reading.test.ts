import { describe, expect, it } from 'vitest';
import {
  createRuleInterpreter,
  findConflicts,
  phraseOf,
  requestOf,
  toFilter,
  type Interpretation,
  type Span,
} from '../src/index';
import {
  NOW,
  VOCABULARY,
  code,
  director,
  genre,
  lang,
  like,
  little,
  much,
  not,
  subs,
  grouped,
  kw,
  kind,
  person,
  released,
  rules,
  rulesWithKinds,
  runtime,
  sort,
  year,
  type Expected,
} from './kit';

/*
 * Readings that the corpus notation cannot state: conflicts that stay,
 * spans inside one character, the `assumed` mark, and a vocabulary that
 * knows nothing.
 */

const bare = (reading: Interpretation): Expected[] => grouped(reading).flatMap((group) => group.filters);
const pieces = (text: string, spans: readonly Span[]) => spans.map(([s, e]) => text.slice(s, e));
const plain = (filter: Expected): Expected => ({ ...filter, negated: filter.negated === true });

describe('或 between two conditions', () => {
  it('stays a word when the two cannot be one condition, and the conflict is reported', () => {
    const reading = rules.read('2020 年以前或 2024 年以后', NOW);
    expect(bare(reading)).toEqual([released(null, 2020), kw('或'), released(2024, null)].map(plain));
    expect(reading.conflicts).toEqual([{ reason: 'range', tokens: [0, 2] }]);
    expect(pieces(reading.text, reading.remainder)).toEqual(['或']);
  });

  it('stays a word between two names: a search cannot ask for one or the other', () => {
    const reading = rules.read('演员甲或演员乙', NOW);
    expect(bare(reading)).toEqual([person('演员甲'), kw('或'), person('演员乙')].map(plain));
    expect(pieces(reading.text, reading.remainder)).toEqual(['或']);
  });

  it('joins years that are not next to each other into the range between them, and says so', () => {
    const reading = rules.read('2020 年或 2022 年', NOW);
    expect(bare(reading)).toEqual([plain(released(2020, 2022))]);
    expect(reading.tokens[0]!.assumed).toBe('range');
    expect(reading.conflicts).toEqual([]);
  });

  it('joins neighbouring years without an assumption', () => {
    const reading = rules.read('去年或今年', NOW);
    expect(bare(reading)).toEqual([plain(released(2025, 2026))]);
    expect(reading.tokens[0]!.assumed).toBeUndefined();
    expect(reading.tokens[0]!.span).toEqual([0, 5]);
  });
});

describe('the assumed mark', () => {
  it('is set on an order said without a direction, which is read as the one people usually mean', () => {
    const cases: Array<[string, Expected]> = [
      ['按时间排序', sort('date', 'desc')],
      ['按时间', sort('date', 'desc')],
      ['sort by date', sort('date', 'desc')],
      ['按时长排序', sort('runtime', 'desc')],
      ['by length', sort('runtime', 'desc')],
      ['按对白排序', sort('dialogue', 'desc')],
      ['by dialogue', sort('dialogue', 'desc')],
      ['ordenadas por fecha', sort('date', 'desc')],
      ['por duración', sort('runtime', 'desc')],
    ];
    for (const [text, filter] of cases) {
      const reading = rules.read(text, NOW);
      expect(bare(reading), text).toEqual([plain(filter)]);
      expect(reading.tokens[0]!.assumed, text).toBe('order');
    }
  });

  it('is not set when the direction is said', () => {
    for (const text of ['最新', '按时间倒序', '从新到旧', '最早', '对白最多', '最长', 'newest', 'oldest first']) {
      const reading = rules.read(text, NOW);
      expect(reading.tokens.length, text).toBe(1);
      expect(reading.tokens[0]!.type, text).toBe('sort');
      expect(reading.tokens[0]!.assumed, text).toBeUndefined();
    }
  });

  it('is set on a length said without a bound, which is widened either way', () => {
    expect(bare(rules.read('45分钟左右', NOW))).toEqual([plain(runtime(30, 60))]);
    for (const text of ['45分钟左右', '90 分钟', '两小时', 'about 90 minutes', '大约两小时']) {
      const reading = rules.read(text, NOW);
      expect(reading.tokens.length, text).toBe(1);
      expect(reading.tokens[0]!.assumed, text).toBe('range');
    }
    for (const text of ['两小时以内', '90 分钟以上', '正好 90 分钟', '90 到 120 分钟', '2024 年']) {
      expect(rules.read(text, NOW).tokens[0]!.assumed, text).toBeUndefined();
    }
  });

  it('survives the way back: the canonical phrase states the order or the range it stands for', () => {
    const tokens = rules.read('按时间排序、45分钟左右', NOW).tokens;
    expect(requestOf(tokens)).toBe('最新、30–60 分钟');
    expect(rules.read(requestOf(tokens), NOW).tokens.map((t) => t.assumed)).toEqual([undefined, undefined]);
  });
});

describe('a vocabulary that knows nothing', () => {
  const blank = createRuleInterpreter({});

  it('still drops no word: unknown names are keywords', () => {
    const a = blank.read('2024 年以后的剧情片', NOW);
    expect(bare(a)).toEqual([released(2024, null), kw('剧情片')].map(plain));
    expect(pieces(a.text, a.ignored)).toEqual(['的']);

    const b = blank.read('演员甲 2023 年以前 剧情', NOW);
    expect(bare(b)).toEqual([kw('演员甲'), released(null, 2023), kw('剧情')].map(plain));
    expect(b.ignored).toEqual([]);

    const c = blank.read('2024 年以后的剧情片，有中文字幕', NOW);
    expect(bare(c).map((f) => f.type)).toEqual(['released', 'keyword', 'subtitleLanguage']);
  });

  it('reads the same words as names once the vocabulary has them', () => {
    expect(bare(rules.read('2024 年以后的剧情片', NOW))).toEqual([released(2024, null), genre('剧情')].map(plain));
  });
});

describe('marks that sit on a character', () => {
  it('belong to that character: a name with a mark on it is the name, and the span takes the mark', () => {
    const reading = rules.read('演员甲́', NOW);
    expect(bare(reading)).toEqual([plain(person('演员甲'))]);
    expect(reading.tokens[0]!.span).toEqual([0, 4]);
  });

  it('stay in the keyword they are part of, and that keyword reads back as itself', () => {
    const reading = rules.read('不要́', NOW);
    expect(bare(reading)).toEqual([plain(kw('不要́'))]);
    const again = rules.read(requestOf(reading.tokens), NOW);
    expect(bare(again)).toEqual(bare(reading));
  });

  it('are composed with the letter when they can be', () => {
    expect(bare(rules.read('café 2024', NOW))).toEqual([kw('café'), year(2024)].map(plain));
  });
});

describe('a vocabulary entry', () => {
  it('may be given in any width or script and is still found', () => {
    const wide = createRuleInterpreter({ ...VOCABULARY, genres: ['劇情'] });
    expect(bare(wide.read('剧情片', NOW))).toEqual([plain(genre('劇情'))]);
  });

  it('never makes an order out of a name: 最新 is an order even if a genre is called 最新', () => {
    const odd = createRuleInterpreter({ genres: ['最新'] });
    expect(bare(odd.read('最新', NOW))).toEqual([plain(sort('date', 'desc'))]);
  });
});

describe('a name listed under several headings', () => {
  it('keeps the heading it was read under in its canonical phrase', () => {
    for (const text of ['导演张三', '张三执导', '张三导演的', '演员张三', '张三']) {
      const reading = rules.read(text, NOW);
      const again = rules.read(requestOf(reading.tokens), NOW);
      expect(bare(again), `${text} → ${requestOf(reading.tokens)}`).toEqual(bare(reading));
      expect(bare(rules.read(requestOf(reading.tokens, 'en'), NOW)), text).toEqual(bare(reading));
    }
    expect(bare(rules.read('导演张三', NOW))).toEqual([plain(director('张三'))]);
    expect(requestOf(rules.read('导演张三', NOW).tokens)).toBe('导演：张三');
  });

  it('keeps it inside “similar to” and under a negation', () => {
    for (const text of ['和导演张三类似', '不要导演张三', '不要和导演张三类似的']) {
      const reading = rules.read(text, NOW);
      const again = rules.read(requestOf(reading.tokens), NOW);
      expect(bare(again), `${text} → ${requestOf(reading.tokens)}`).toEqual(bare(reading));
    }
    expect(bare(rules.read('和导演张三类似', NOW))).toEqual([plain(like('张三', 'director'))]);
  });

  it('is written bare when the token does not say the name has other headings', () => {
    expect(phraseOf(director('导演乙'))).toBe('导演乙');
    expect(phraseOf(director('张三'))).toBe('张三');
  });
});

describe('和 … 类似', () => {
  it('pairs words only a few pieces apart: further than that, they stay words', () => {
    const words = (n: number) => Array.from({ length: n }, (_, i) => `雨${i}`).join(' ');
    const near = rules.read(`和${words(3)} 类似`, NOW);
    expect(bare(near)).toEqual([plain(like('雨0 雨1 雨2', 'text'))]);
    const far = rules.read(`和${words(30)} 类似`, NOW);
    expect(far.tokens.map((t) => t.type)).toEqual(Array.from({ length: 31 }, () => 'keyword'));
    expect(far.ignored).toEqual([]);
  });
});

describe('canonical phrases', () => {
  it('are short and written the way the interface writes them', () => {
    const cases: Array<[Expected, string, string]> = [
      [released(2024, null), '2024 年以后', '2024 or later'],
      [released(null, 2023), '2023 年以前', '2023 or earlier'],
      [year(2023), '2023 年', 'in 2023'],
      [released(2020, 2023), '2020–2023 年', '2020–2023'],
      [runtime(null, 120), '120 分钟以内', '120 min or less'],
      [runtime(90, null), '90 分钟以上', '90 min or more'],
      [runtime(90, 120), '90–120 分钟', '90–120 min'],
      [runtime(90, 90), '正好 90 分钟', 'exactly 90 min'],
      [subs, '有字幕', 'with subtitles'],
      [not(subs), '没有字幕', 'no subtitles'],
      [lang('zh'), '中文字幕', 'Chinese subtitles'],
      [not(lang('en')), '没有英文字幕', 'no English subtitles'],
      [much, '对白多', 'more dialogue'],
      [little, '对白少', 'less dialogue'],
      [person('演员甲'), '演员甲', '演员甲'],
      [not(person('演员甲')), '不要演员甲', 'not 演员甲'],
      [code('JFX-204'), 'JFX-204', 'JFX-204'],
      [like('夜话系列', 'series'), '和夜话系列类似', 'similar to 夜话系列'],
      [like('JFX-204', 'code'), '和 JFX-204 类似', 'similar to JFX-204'],
      [like('雨夜的访客', 'text'), '和“雨夜的访客”类似', 'similar to "雨夜的访客"'],
      [kw('雨夜'), '“雨夜”', '"雨夜"'],
      [kw('“雨夜”'), '「“雨夜”」', '"“雨夜”"'],
      [sort('date', 'desc'), '最新', 'newest'],
      [sort('dialogue', 'desc'), '对白最多', 'most dialogue'],
    ];
    for (const [token, zh, en] of cases) {
      expect(phraseOf(token), zh).toBe(zh);
      expect(phraseOf(token, 'en'), en).toBe(en);
    }
    expect(phraseOf(released(null, null))).toBe('');
    expect(requestOf([released(2024, null), genre('剧情'), lang('zh')])).toBe('2024 年以后、剧情、中文字幕');
    expect(requestOf([released(2024, null), genre('剧情')], 'en')).toBe('2024 or later, 剧情');
  });
});

describe('toFilter', () => {
  it('keeps only the fields a filter has', () => {
    expect(toFilter({ type: 'person', value: '演员甲', span: [0, 3], negated: true, source: 'x' })).toEqual(
      person('演员甲'),
    );
    expect(toFilter({ type: 'released', from: 2020, to: null, extra: 1 })).toEqual(released(2020, null));
  });

  it('refuses what is not a valid filter', () => {
    const invalid: unknown[] = [
      null,
      42,
      'person',
      {},
      { type: 'unknown', value: 'x' },
      { type: 'person', value: '' },
      { type: 'person', value: '   ' },
      { type: 'person' },
      { type: 'released', from: null, to: null },
      { type: 'released', from: 2024, to: 2020 },
      { type: 'released', from: 1800, to: null },
      { type: 'released', from: 2020.5, to: null },
      { type: 'runtime', min: 0, max: null },
      { type: 'runtime', min: 120, max: 90 },
      { type: 'kind', value: 'cartoon' },
      { type: 'dialogue', level: 'medium' },
      { type: 'similarTo', value: '夜话系列', ref: 'genre' },
      { type: 'sort', by: 'title', order: 'asc' },
      { type: 'sort', by: 'date', order: 'up' },
    ];
    for (const value of invalid) expect(toFilter(value), JSON.stringify(value)).toBeNull();
  });
});

describe('remainder', () => {
  it('holds what nobody understood, not what was quoted to be taken literally', () => {
    const quoted = rules.read('“雨夜”', NOW);
    expect(bare(quoted)).toEqual([plain(kw('雨夜'))]);
    expect(quoted.remainder).toEqual([]);
    const unread = rules.read('雨夜', NOW);
    expect(unread.remainder).toEqual([[0, 2]]);
  });

  it('stays inside the words of a keyword that was excluded after it', () => {
    const reading = rules.read('雨夜的片子不要', NOW);
    expect(pieces(reading.text, reading.remainder)).toEqual(['雨夜']);
    expect(reading.tokens[0]!.span).toEqual([0, 7]);
  });
});

describe('conflicts', () => {
  it('include a range wanted inside a range excluded', () => {
    const reading = rules.read('不要 2020 年以后、2024 年', NOW);
    expect(bare(reading)).toEqual([not(released(2020, null)), plain(year(2024))]);
    expect(reading.conflicts).toEqual([{ reason: 'range', tokens: [0, 1] }]);
    expect(rules.read('不要两小时以上、150 分钟以上', NOW).conflicts).toEqual([{ reason: 'range', tokens: [0, 1] }]);
  });

  it('are only what two tokens show by themselves', () => {
    const reading = rules.read('有字幕、没有中文字幕、没有英文字幕', NOW);
    expect(bare(reading)).toEqual([plain(subs), not(lang('zh')), not(lang('en'))]);
    expect(reading.conflicts).toEqual([]);
  });

  it('leave a range that is only partly excluded alone', () => {
    expect(rules.read('不要 2020 年以后、2010 年以后', NOW).conflicts).toEqual([]);
    expect(rules.read('不要两小时以上、90 分钟以上', NOW).conflicts).toEqual([]);
  });

  it('are pairs, each reported once, lower index first', () => {
    const said: Expected[] = [year(2020), year(2021), not(year(2020)), year(2022)];
    expect(findConflicts(said.map(plain))).toEqual([
      { reason: 'range', tokens: [0, 1] },
      { reason: 'opposite', tokens: [0, 2] },
      { reason: 'range', tokens: [0, 3] },
      { reason: 'range', tokens: [1, 3] },
    ]);
  });
});

describe('names in Latin letters', () => {
  it('need word boundaries', () => {
    expect(bare(rules.read('ding', NOW))).toEqual([plain(person('演员丁'))]);
    expect(bare(rules.read('dingo', NOW))).toEqual([plain(kw('dingo'))]);
    expect(bare(rules.read('xding', NOW))).toEqual([plain(kw('xding'))]);
    expect(bare(rules.read('ding演员甲', NOW))).toEqual([person('演员丁'), person('演员甲')].map(plain));
  });
});

describe('content kinds', () => {
  it('are read only when the catalogue offers more than one', () => {
    expect(bare(rules.read('动画、真人', NOW))).toEqual([kw('动画'), kw('真人')].map(plain));
    const both = rulesWithKinds.read('动画、真人、动漫', NOW);
    // 动漫 is animation again: a repeat, reported as ignored.
    expect(bare(both)).toEqual([kind('animation'), kind('live-action')].map(plain));
    expect(pieces(both.text, both.ignored)).toEqual(['动漫']);
  });
});
