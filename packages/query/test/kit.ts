import { expect } from 'vitest';
import {
  createRuleInterpreter,
  filterKey,
  toFilter,
  type ContentKind,
  type Filter,
  type InterpretContext,
  type Interpretation,
  type LanguageCode,
  type SimilarRef,
  type SortKey,
  type SortOrder,
  type Span,
  type Token,
  type Vocabulary,
} from '../src/index';
import { isScaffolding } from '../src/rules/words';

/*
 * What the tests share: a fictional vocabulary, short constructors for the
 * expected filters, and a notation for requests in which the expected spans
 * are written into the text itself:
 *
 *   '⟨想看⟩⟦演员甲主演⟧⟨的⟩⟦两小时以内⟧'
 *
 * ⟦…⟧ is the span of a token (or of several read from one phrase), ⟨…⟩ a
 * stretch that must come back as ignored. Whatever is outside both must be
 * punctuation or space: a request is specified completely.
 */

export const VOCABULARY: Vocabulary = {
  people: [
    '演员甲',
    '演员乙',
    '演员丙',
    { name: '演员丁', aliases: ['小丁', 'Ding'] },
    { name: '演员戊', aliases: ['阿戊'] },
    '张三',
    'Actor A',
  ],
  series: [{ name: '夜话系列', aliases: ['夜话'] }, '职场系列', '旅情系列', 'Playa del Sur'],
  directors: ['导演甲', '导演乙', '导演丙', '张三'],
  studios: ['片商一', '片商二', 'La Casa'],
  genres: [
    { name: '剧情', aliases: ['Drama'] },
    'Playa',
    '访客',
    '夜晚',
    '职场',
    '日常',
    '旅行',
    '温泉',
    '都市',
    '夏天',
    '重逢',
    '邻居',
    '书房',
  ],
  kinds: ['live-action'],
  codePrefixes: ['JFX'],
};

/** The tests run on this day's year. */
export const NOW: InterpretContext = { currentYear: 2026 };

export const rules = createRuleInterpreter(VOCABULARY);
/** The same vocabulary with the second content kind on offer (the hidden preview). */
export const rulesWithKinds = createRuleInterpreter({ ...VOCABULARY, kinds: ['live-action', 'animation'] });

export type Expected = Filter & { readonly negated?: boolean };

export const kw = (value: string): Filter => ({ type: 'keyword', value });
export const code = (value: string): Filter => ({ type: 'code', value });
export const person = (value: string): Filter => ({ type: 'person', value });
export const series = (value: string): Filter => ({ type: 'series', value });
export const director = (value: string): Filter => ({ type: 'director', value });
export const studio = (value: string): Filter => ({ type: 'studio', value });
export const genre = (value: string): Filter => ({ type: 'genre', value });
export const kind = (value: ContentKind): Filter => ({ type: 'kind', value });
export const released = (from: number | null, to: number | null): Filter => ({ type: 'released', from, to });
export const year = (y: number): Filter => released(y, y);
export const runtime = (min: number | null, max: number | null): Filter => ({ type: 'runtime', min, max });
export const subs: Filter = { type: 'hasSubtitles' };
export const lang = (value: LanguageCode): Filter => ({ type: 'subtitleLanguage', value });
export const much: Filter = { type: 'dialogue', level: 'high' };
export const little: Filter = { type: 'dialogue', level: 'low' };
export const like = (value: string, ref: SimilarRef): Filter => ({ type: 'similarTo', value, ref });
export const sort = (by: SortKey, order: SortOrder): Filter => ({ type: 'sort', by, order });
export const not = (filter: Filter): Expected => ({ ...filter, negated: true });

export interface Marked {
  readonly text: string;
  readonly tokens: Span[];
  readonly ignored: Span[];
}

/** Takes the marks out of a request and returns the spans they stood for. */
export function unmark(marked: string): Marked {
  let text = '';
  const tokens: Span[] = [];
  const ignored: Span[] = [];
  let open = -1;
  for (const ch of marked) {
    if (ch === '⟦' || ch === '⟨') open = text.length;
    else if (ch === '⟧') tokens.push([open, text.length]);
    else if (ch === '⟩') ignored.push([open, text.length]);
    else text += ch;
  }
  return { text, tokens, ignored };
}

/** Tokens without their span and source, grouped by the span they share. */
export function grouped(reading: Interpretation): Array<{ span: Span; filters: Expected[] }> {
  const groups: Array<{ span: Span; filters: Expected[] }> = [];
  for (const token of reading.tokens) {
    const { span, source: _source, alternatives: _alternatives, assumed: _assumed, negated, ...filter } = token;
    const last = groups[groups.length - 1];
    const bare = { ...(filter as Filter), negated };
    if (last && last.span[0] === span[0] && last.span[1] === span[1]) last.filters.push(bare);
    else groups.push({ span, filters: [bare] });
  }
  return groups;
}

/** One entry of a corpus: a marked request and, per ⟦…⟧, the filter or filters expected there. */
export type Case = readonly [marked: string, ...expected: Array<Expected | readonly Expected[]>];

/**
 * Asserts the complete reading of a marked request: which filters, in which
 * order, from which characters; what was ignored; and that nothing else was
 * left over.
 */
export function expectReading(
  marked: string,
  expected: ReadonlyArray<Expected | readonly Expected[]>,
  interpreter = rules,
  context: InterpretContext = NOW,
): Interpretation {
  const { text, tokens, ignored } = unmark(marked);
  if (tokens.length !== expected.length) {
    throw new Error(`"${marked}" marks ${tokens.length} spans and expects ${expected.length} groups`);
  }
  const reading = interpreter.read(text, context);
  const show = (span: Span, filters: readonly Expected[]) => ({
    from: text.slice(span[0], span[1]),
    span,
    filters: filters.map((f) => ({ ...f, negated: f.negated === true })),
  });
  const want = tokens.map((span, i) => {
    const entry = expected[i]!;
    return show(span, Array.isArray(entry) ? (entry as readonly Expected[]) : [entry as Expected]);
  });
  const got = grouped(reading).map((group) => show(group.span, group.filters));
  expect(got, text).toEqual(want);
  expect(
    reading.ignored.map(([s, e]) => text.slice(s, e)),
    `ignored in "${text}"`,
  ).toEqual(ignored.map(([s, e]) => text.slice(s, e)));
  expect(reading.ignored, `ignored spans in "${text}"`).toEqual(ignored);
  return reading;
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const overlaps = (a: Span, b: Span) => a[0] < b[1] && b[0] < a[1];
const same = (a: Span, b: Span) => a[0] === b[0] && a[1] === b[1];
const splitsPair = (text: string, at: number) =>
  at > 0 && at < text.length && /[\ud800-\udbff]/.test(text.charAt(at - 1)) && /[\udc00-\udfff]/.test(text.charAt(at));

const keyOf = (t: Token) => `${t.negated ? '-' : '+'}${filterKey(t)}`;

/**
 * The rules read the words, alone, as conditions that were already said.
 * Alone, they may have lost a 不要 that reached them over a 和 or a "&", so
 * either sign counts. (Two tokens differing only in sign are both kept, as a
 * conflict, so an ignored stretch never hides the other sign.)
 */
function isRepeat(words: string, said: ReadonlySet<string>, context: InterpretContext): boolean {
  // A keyword said twice (字幕 is a keyword in 字幕2011 and again in 字幕Ａ, though alone it is a condition).
  if (said.has(`+keyword:${words.trim()}`) || said.has(`-keyword:${words.trim()}`)) return true;
  const alone = rules.read(words, context).tokens;
  return alone.length > 0 && alone.every((t) => said.has(`+${filterKey(t)}`) || said.has(`-${filterKey(t)}`));
}

/** A repeat and the scaffolding beside it are reported as one stretch: can it be cut into such pieces? */
function cutsUp(words: string, said: ReadonlySet<string>, context: InterpretContext): boolean {
  const reach = new Uint8Array(words.length + 1);
  reach[0] = 1;
  for (let i = 0; i < words.length; i++) {
    if (!reach[i]) continue;
    for (let j = i + 1; j <= words.length; j++) {
      const piece = words.slice(i, j);
      if (isScaffolding(piece) || isRepeat(piece, said, context)) reach[j] = 1;
    }
  }
  return reach[words.length] === 1;
}

/**
 * What must hold for the reading of any string whatsoever, by the rules or by
 * a chain: spans in order and in bounds, filters well formed, and above all
 * nothing dropped. Every letter and digit is inside a token or inside an
 * ignored stretch, and an ignored stretch is scaffolding or a repeat.
 */
export function expectSound(
  text: string,
  reading: Interpretation,
  label: string,
  { sources = ['rules'], context = NOW }: { sources?: readonly string[]; context?: InterpretContext } = {},
): void {
  expect(reading.text, label).toBe(text);

  const covered = new Uint8Array(text.length);
  let previous: Span | null = null;
  for (const token of reading.tokens) {
    const [start, end] = token.span;
    expect(
      Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= text.length,
      label,
    ).toBe(true);
    expect(splitsPair(text, start) || splitsPair(text, end), label).toBe(false);
    if (previous) {
      expect(start >= previous[0], label).toBe(true);
      expect(same(previous, token.span) || !overlaps(previous, token.span), label).toBe(true);
    }
    previous = token.span;
    covered.fill(1, start, end);

    const { span: _span, source, alternatives: _alternatives, assumed, negated, ...filter } = token;
    expect(sources, label).toContain(source);
    expect([undefined, 'order', 'range'], label).toContain(assumed);
    expect(toFilter(filter), label).toEqual(filter);
    if (token.type === 'sort') expect(negated, label).toBe(false);
    if (token.type === 'keyword') {
      expect(token.value.trim(), label).toBe(token.value);
      expect(token.value, label).not.toBe('');
      expect(text.slice(start, end).includes(token.value), label).toBe(true);
    }
  }

  let last = 0;
  const said = new Set(reading.tokens.map(keyOf));
  for (const [start, end] of reading.ignored) {
    expect(start >= last && start < end && end <= text.length, label).toBe(true);
    expect(
      covered.subarray(start, end).some((c) => c === 1),
      label,
    ).toBe(false);
    covered.fill(2, start, end);
    last = end;
    // Ignored means scaffolding (我想看, 的, 和) or a condition said twice: never words that mean something.
    const words = text.slice(start, end);
    const fine = isScaffolding(words) || isRepeat(words, said, context) || cutsUp(words, said, context);
    expect(fine, `${label}: ignored ${JSON.stringify(words)}`).toBe(true);
  }

  for (const [start, end] of reading.remainder) {
    const owner = reading.tokens.some((t) => t.type === 'keyword' && t.span[0] <= start && end <= t.span[1]);
    expect(owner, label).toBe(true);
  }

  // Nothing is dropped: what belongs to no token and was not reported as ignored is not a letter or a digit.
  for (let i = 0; i < text.length;) {
    const size = text.codePointAt(i)! > 0xffff ? 2 : 1;
    if (covered[i] === 0) expect(LETTER_OR_DIGIT.test(text.slice(i, i + size)), `${label} at ${i}`).toBe(false);
    i += size;
  }

  for (const conflict of reading.conflicts) {
    const [a, b] = conflict.tokens;
    expect(a < b && b < reading.tokens.length, label).toBe(true);
  }
}
