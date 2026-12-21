import { describe, expect, it } from 'vitest';
import {
  chain,
  createRuleInterpreter,
  type Filter,
  type InterpretContext,
  type Interpretation,
  type Interpreter,
  type Span,
} from '../src/index';
import { NOW, VOCABULARY, expectSound, genre, grouped, kw, person, released, rules, type Expected } from './kit';
import { Random } from './random';

/*
 * The rules first, then a second reader that only sees what the rules could
 * not read. The second reader stands for a model: it is not trusted, so the
 * tests give it wrong, invented and malformed answers.
 */

interface Said {
  readonly filter: Filter;
  readonly span: Span;
  readonly negated?: boolean;
}

interface Answer {
  readonly tokens?: Said[];
  readonly ignored?: Span[];
  readonly remainder?: Span[];
  /** Returned as it is, instead of a reading built from the fields above. */
  readonly raw?: unknown;
}

/** A second reader that answers from a table: for a text, these tokens and ignored spans. */
function fake(answers: Record<string, Answer>, seen: string[] = []): Interpreter {
  return {
    name: 'model',
    async interpret(text: string): Promise<Interpretation> {
      seen.push(text);
      const answer = answers[text];
      if (answer === undefined) throw new Error(`unexpected text ${JSON.stringify(text)}`);
      if ('raw' in answer) return answer.raw as Interpretation;
      const { tokens = [], ignored = [], remainder = [] } = answer;
      return {
        text,
        tokens: tokens.map((t) => ({ ...t.filter, negated: t.negated ?? false, span: t.span, source: 'model' })),
        ignored,
        remainder,
        conflicts: [],
      };
    },
  };
}

const bare = (reading: Interpretation): Expected[] => grouped(reading).flatMap((group) => group.filters);
const plain = (filter: Expected): Expected => ({ ...filter, negated: filter.negated === true });
const words = (reading: Interpretation, spans: readonly Span[]) => spans.map(([s, e]) => reading.text.slice(s, e));
const sources = (reading: Interpretation) => reading.tokens.map((t) => `${t.type}:${t.source}`);

describe('chain', () => {
  it('does not call the second reader when the rules read everything', async () => {
    const seen: string[] = [];
    const both = chain(rules, fake({}, seen));
    const reading = await both.interpret('演员甲 2024 年以后', NOW);
    expect(seen).toEqual([]);
    expect(reading).toEqual(rules.read('演员甲 2024 年以后', NOW));
  });

  it('shows the second reader only the stretches the rules could not read, one per line', async () => {
    const seen: string[] = [];
    const second = fake({ '温柔一点的故事\n雨夜': { tokens: [], ignored: [] } }, seen);
    await chain(rules, second).interpret('演员甲 2024年 温柔一点的故事、雨夜', NOW);
    expect(seen).toEqual(['温柔一点的故事\n雨夜']);
  });

  it('maps the second reading back into the request and keeps who read what', async () => {
    const second = fake({
      温柔一点的故事: { tokens: [{ filter: genre('温泉'), span: [0, 4] }], ignored: [[4, 5]] },
    });
    const reading = await chain(rules, second).interpret('演员甲 温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([person('演员甲'), genre('温泉'), kw('故事')].map(plain));
    expect(sources(reading)).toEqual(['person:rules', 'genre:model', 'keyword:rules']);
    expect(reading.tokens[1]!.span).toEqual([4, 8]);
    expect(words(reading, reading.ignored)).toEqual(['的']);
    expect(words(reading, reading.remainder)).toEqual(['故事']);
  });

  it('returns the first reading when the second reader fails, and says so', async () => {
    const errors: unknown[] = [];
    const failing: Interpreter = {
      name: 'model',
      interpret: () => Promise.reject(new Error('offline')),
    };
    const reading = await chain(rules, failing, { onError: (e) => errors.push(e) }).interpret('温柔一点的故事', NOW);
    expect(reading).toEqual(rules.read('温柔一点的故事', NOW));
    expect(errors).toHaveLength(1);
  });

  it('turns a name the catalogue does not have into a keyword, however sure the second reader is', async () => {
    const second = fake({
      温柔一点的故事: {
        tokens: [
          { filter: person('演员己'), span: [0, 3] },
          { filter: genre('温柔'), span: [0, 7] },
        ],
      },
    });
    const reading = await chain(rules, second).interpret('演员甲 2024年 温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([person('演员甲'), released(2024, 2024), kw('温柔一点的故事')].map(plain));
    expect(words(reading, reading.remainder)).toEqual(['温柔一点的故事']);
  });

  it('takes a name the catalogue has, under the name the catalogue writes', async () => {
    const second = fake({
      那个叫小丁的: { tokens: [{ filter: person('小丁'), span: [0, 6] }] },
    });
    const reading = await chain(rules, second).interpret('剧情、那个叫小丁的', NOW);
    expect(bare(reading)).toEqual([genre('剧情'), person('演员丁')].map(plain));
    expect(reading.remainder).toEqual([]);
  });

  it('checks names against the vocabulary it is given rather than the first reader’s', async () => {
    const second = fake({ 温柔一点的故事: { tokens: [{ filter: genre('温柔'), span: [0, 7] }] } });
    const reading = await chain(rules, second, { vocabulary: { genres: ['温柔'] } }).interpret('温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([plain(genre('温柔'))]);
  });

  it('refuses every name when nobody can say which names exist', async () => {
    const reader: Interpreter = { name: 'rules', interpret: (text, context) => rules.interpret(text, context) };
    const second = fake({ 那个叫小丁的: { tokens: [{ filter: person('演员丁'), span: [0, 6] }] } });
    const reading = await chain(reader, second).interpret('那个叫小丁的', NOW);
    expect(bare(reading)).toEqual([plain(kw('那个叫小丁的'))]);
  });

  it('prefers the longer of two readings that overlap', async () => {
    const second = fake({
      温柔一点的故事: {
        tokens: [
          { filter: genre('温泉'), span: [0, 2] },
          { filter: genre('日常'), span: [0, 7] },
        ],
      },
    });
    const reading = await chain(rules, second).interpret('温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([plain(genre('日常'))]);
  });

  it('prefers a condition to a keyword over the same words', async () => {
    const second = fake({
      温柔一点的故事: {
        tokens: [
          { filter: kw('温柔一点的故事'), span: [0, 7] },
          { filter: genre('温泉'), span: [0, 2] },
        ],
      },
    });
    const reading = await chain(rules, second).interpret('温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([genre('温泉'), kw('一点的故事')].map(plain));
  });

  it('takes a keyword as the words typed, whatever value the second reader gives it', async () => {
    const second = fake({ 温柔一点的故事: { tokens: [{ filter: kw('romance'), span: [0, 2] }] } });
    const reading = await chain(rules, second).interpret('温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([kw('温柔'), kw('一点的故事')].map(plain));
  });

  it('takes "similar to" a text only if the text is in the words it covers', async () => {
    const said = { type: 'similarTo', value: '雨夜的访客', ref: 'text' } as const;
    const invented = { type: 'similarTo', value: '晴天的访客', ref: 'text' } as const;
    const ok = await chain(rules, fake({ 像雨夜的访客那种: { tokens: [{ filter: said, span: [0, 8] }] } })).interpret(
      '像雨夜的访客那种',
      NOW,
    );
    expect(bare(ok)).toEqual([plain(said)]);
    const no = await chain(
      rules,
      fake({ 像雨夜的访客那种: { tokens: [{ filter: invented, span: [0, 8] }] } }),
    ).interpret('像雨夜的访客那种', NOW);
    expect(no.tokens.map((t) => t.type)).toEqual(['keyword']);
  });

  it('accepts scaffolding as ignored, and nothing else', async () => {
    const second = fake({
      温柔一点的故事: {
        tokens: [{ filter: genre('温泉'), span: [0, 2] }],
        ignored: [
          [2, 4],
          [4, 5],
          [5, 7],
        ],
      },
    });
    const reading = await chain(rules, second).interpret('温柔一点的故事', NOW);
    expect(bare(reading)).toEqual([genre('温泉'), kw('故事')].map(plain));
    expect(words(reading, reading.ignored)).toEqual(['一点的']);
  });

  it('never surfaces a content kind the catalogue does not offer', async () => {
    const second = fake({ 手绘画面: { tokens: [{ filter: { type: 'kind', value: 'animation' }, span: [0, 4] }] } });
    const reading = await chain(rules, second).interpret('手绘画面', NOW);
    expect(reading.tokens.map((t) => t.type)).toEqual(['keyword']);

    const both = createRuleInterpreter({ ...VOCABULARY, kinds: ['live-action', 'animation'] });
    const offered = await chain(both, second).interpret('手绘画面', NOW);
    expect(offered.tokens.map((t) => t.type)).toEqual(['kind']);
  });

  it('refuses a catalogue code that was never typed', async () => {
    const second = fake({
      那部雨夜电影: { tokens: [{ filter: { type: 'code', value: 'JFX-999' }, span: [0, 6] }] },
    });
    const reading = await chain(rules, second).interpret('那部雨夜电影', NOW);
    expect(reading.tokens.map((t) => t.type)).toEqual(['keyword']);
  });

  it('applies an exclusion the rules understood to the second reading of the words under it', async () => {
    const second = fake({ 温柔一点的: { tokens: [{ filter: genre('温泉'), span: [0, 5] }] } });
    const reading = await chain(rules, second).interpret('不要温柔一点的', NOW);
    expect(bare(reading)).toEqual([{ ...genre('温泉'), negated: true }]);
    expect(reading.tokens[0]!.span).toEqual([0, 7]);
  });

  it('keeps the keywords when the answer is not a reading at all', async () => {
    for (const answer of [null, 42, 'text', [], { tokens: 'x' }, { tokens: [null, 1, { type: 'person' }] }]) {
      const reading = await chain(rules, fake({ 温柔一点的故事: { raw: answer } })).interpret('温柔一点的故事', NOW);
      expect(bare(reading), JSON.stringify(answer)).toEqual([plain(kw('温柔一点的故事'))]);
    }
  });
});

// ---- whatever the second reader says ------------------------------------------

/** What the random second reader says. None is a condition the rules read in REQUESTS, so a repeat can only come from the rules. */
const FILTERS: readonly Filter[] = [
  person('演员乙'),
  person('演员己'),
  genre('温泉'),
  genre('悬疑'),
  kw('雨夜'),
  released(2020, null),
  { type: 'kind', value: 'animation' },
  { type: 'code', value: 'JFX-204' },
  { type: 'similarTo', value: '职场系列', ref: 'series' },
  { type: 'similarTo', value: '无名系列', ref: 'series' },
  { type: 'sort', by: 'date', order: 'desc' },
];
const REQUESTS = [
  '演员甲 温柔一点的故事',
  '不要温柔一点的、雨夜的访客',
  '2024 年以后 night visitor 的片子',
  '我想看安静一点的，和夜话系列差不多的',
  '一部关于海边小镇的电影，不要剧情',
];

describe('chain, whatever the second reader says', () => {
  it('drops no word: each one ends up in a token or in scaffolding', async () => {
    const r = new Random(53);
    const context: InterpretContext = NOW;
    for (let i = 0; i < 600; i++) {
      const request = r.pick(REQUESTS);
      const random: Interpreter = {
        name: 'model',
        async interpret(text) {
          const span = (): Span => {
            const a = r.int(-1, text.length);
            return [a, a + r.int(0, 6)];
          };
          return {
            text,
            // Each filter at most once: the same condition twice is a repeat, and its words would be ignored.
            tokens: [...new Set(Array.from({ length: r.int(0, 4) }, () => r.pick(FILTERS)))].map((filter) => ({
              ...filter,
              negated: r.bool(0.2),
              span: span(),
              source: 'model',
            })),
            ignored: Array.from({ length: r.int(0, 3) }, span),
            remainder: Array.from({ length: r.int(0, 2) }, span),
            conflicts: [],
          };
        },
      };
      const reading = await chain(rules, random).interpret(request, context);
      const label = `#${i} ${request} → ${JSON.stringify(reading.tokens.map((t) => [t.type, t.span]))}`;
      expectSound(request, reading, label, { sources: ['rules', 'model'] });
      for (const token of reading.tokens) {
        if (token.type === 'person') expect(['演员甲', '演员乙'], label).toContain(token.value);
        if (token.type === 'kind') throw new Error(`a kind was surfaced: ${label}`);
        if (token.type === 'code') expect(request.toUpperCase(), label).toContain(token.value);
      }
    }
  });
});
