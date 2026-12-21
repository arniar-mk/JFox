import { bench, describe } from 'vitest';
import { createRuleInterpreter, type Vocabulary, type VocabularyEntry } from '../src/index';
import { NOW, VOCABULARY } from './kit';

/*
 * The numbers in the README: `pnpm exec vitest bench packages/query --run`.
 * Not part of `vitest run`. Everything is fictional: names are built from
 * placeholder syllables.
 */

const SYLLABLES = [...'甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥'];
const made = (prefix: string, i: number): string =>
  prefix +
  SYLLABLES[i % 22]! +
  SYLLABLES[Math.floor(i / 22) % 22]! +
  (i >= 484 ? SYLLABLES[Math.floor(i / 484) % 22]! : '');

/** About the size of a full catalogue: 9,936 names and aliases. */
const CATALOGUE: Vocabulary = {
  people: Array.from({ length: 5000 }, (_, i): VocabularyEntry =>
    i % 3 === 0 ? { name: made('演员', i), aliases: [made('艺名', i), `Actor ${i}`] } : made('演员', i),
  ),
  series: Array.from({ length: 500 }, (_, i) => ({ name: `${made('系列', i)}系列`, aliases: [made('系列', i)] })),
  directors: Array.from({ length: 400 }, (_, i) => made('导演', i)),
  studios: Array.from({ length: 120 }, (_, i) => made('片商', i)),
  genres: [...(VOCABULARY.genres ?? []), ...Array.from({ length: 70 }, (_, i) => made('题', i))],
  kinds: ['live-action'],
  codePrefixes: ['JFX', 'ABC', 'QZ'],
};

/** Requests as people type them into the search field: 12.6 characters on average. */
const TYPICAL = [
  '2024 年以后的剧情片',
  '演员甲 2023 年以前 剧情',
  '我想看演员甲主演的两小时以内有中文字幕的剧情片',
  '对白多一点、两小时以内',
  '和夜话系列类似、演员甲',
  '不要剧情或夜晚',
  '有字幕但不要中文字幕',
  '去年或今年',
  'JFX-204',
  'jfx 204 有字幕吗',
  '最近两年演员甲的作品',
  '按时间排序',
  '45分钟左右',
  '温柔一点的故事',
  '一部关于邻居的片子',
  '演员甲和演员乙一起演的',
  'after 2024, english subtitles, under 2 hours',
  'films with 演员甲 after 2024',
  '剧情片不要',
  '演员甲以外的',
  '２０２４年以後，對白多，有中文字幕',
  '给我来点对白少的旅行片子',
  '帮我找2023 年以后导演乙的夜话系列',
  '演员甲 2025 中字 最新',
];

const small = createRuleInterpreter(VOCABULARY);
const large = createRuleInterpreter(CATALOGUE);
let n = 0;
const next = () => TYPICAL[n++ % TYPICAL.length]!;

describe('one typical request', () => {
  bench('test vocabulary (32 names and aliases)', () => {
    small.read(next(), NOW);
  });
  bench('catalogue vocabulary (9,936 names and aliases)', () => {
    large.read(next(), NOW);
  });
});

describe('compiling a vocabulary', () => {
  bench('test vocabulary (32 names and aliases)', () => {
    createRuleInterpreter(VOCABULARY);
  });
  bench('catalogue vocabulary (9,936 names and aliases)', () => {
    createRuleInterpreter(CATALOGUE);
  });
});

const SENTENCE = TYPICAL.join('，').repeat(3).slice(0, 1000);
const PASTED = '和'.repeat(10_000) + '类似'.repeat(10_000);
const LETTERS = 'a'.repeat(200_000);

describe('long input', () => {
  bench('1,000 characters of requests', () => {
    small.read(SENTENCE, NOW);
  });
  bench('30,000 characters of 和…类似', () => {
    small.read(PASTED, NOW);
  });
  bench('200,000 letters', () => {
    small.read(LETTERS, NOW);
  });
});
