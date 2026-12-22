import { foldName, genreWords } from '@jfox/names';
import { createRuleInterpreter, type Interpretation, type RuleInterpreter, type Token } from '@jfox/query';
import type { Vocabulary } from './interpret';
import { nameKey, nameOf, namesOf } from './names';
import type { FollowKind, TextSpan } from './types';

/*
 * The names a request is read with.
 *
 * The catalogue has one person under several names. People type any of them,
 * in other characters (瀨戶花子 for 瀬戸花子) or with a space inside; the token
 * always carries the same one, as the catalogue writes it, and its span is
 * what was typed.
 *
 * Some names are words like any other: what a genre is called elsewhere
 * (`train`, `best`), a brand without its marks. So a request is read without
 * them first, and with them where that leaves words unread. This second
 * reading of a clause counts only when it leaves none: `drama with Hanako
 * Yamada` asks for a genre, `night train` for a film.
 */

/** What reading the names and the grammar of a request gives, before its codes. */
export type Reading = Pick<Interpretation, 'tokens' | 'ignored' | 'remainder'>;

const FIELDS = [
  ['person', 'people'],
  ['series', 'series'],
  ['director', 'directors'],
  ['studio', 'studios'],
  ['genre', 'genres'],
] as const;

const EAST_ASIAN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const ONE_LATIN_WORD = /^[^\s\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]+$/;
/** The table has it for a genre, people say it of any film (`a video with …`), and the rules skip it. */
const ANY_FILM = 'video';

/** One person, series, director, studio or genre of the catalogue. */
interface Entity {
  /** What its token carries. */
  readonly name: string;
  /** The ways to write it that are read wherever they stand. */
  readonly names: ReadonlySet<string>;
  /** The ways to write it that are words like any other. */
  readonly words: ReadonlySet<string>;
}

/** Each entity of one kind once, whatever names the catalogue has it under. */
function entitiesOf(kind: FollowKind, spellings: readonly string[]): Entity[] {
  const listed = new Set(spellings);
  const found = new Map<string, { names: Set<string>; words: Set<string> }>();
  for (const spelling of spellings) {
    const key = nameKey(kind, spelling);
    let entity = found.get(key);
    if (!entity) {
      // The interface's own name for it first: that one is on the screen, and in the token if the catalogue has it.
      const [shown, known] = [nameOf(kind, spelling), namesOf(kind, spelling)];
      entity =
        kind === 'genre'
          ? { names: new Set([shown]), words: new Set(known) }
          : { names: new Set([shown, ...known]), words: new Set() };
      found.set(key, entity);
    }
    (kind === 'genre' && ONE_LATIN_WORD.test(spelling) ? entity.words : entity.names).add(spelling);
    if (kind === 'genre') {
      for (const word of genreWords(spelling)) if (word !== ANY_FILM) entity.words.add(word);
    }
  }
  return [...found].map(([key, { names, words }]) => {
    // Two genres may be one word in a language: it is read as the one it stands for, if the catalogue has that.
    for (const spelling of [...names, ...words]) {
      const meant = nameKey(kind, spelling);
      if (meant !== key && found.has(meant)) [names, words].forEach((spellings) => spellings.delete(spelling));
    }
    const name = [...names, ...words].find((spelling) => listed.has(spelling))!;
    // As names are compared: without spaces and marks, each character in its base form.
    for (const word of [...words]) words.add(foldName(kind, word));
    for (const spelling of [...names]) (EAST_ASIAN.test(spelling) ? names : words).add(foldName(kind, spelling));
    return { name, names, words };
  });
}

/** What no rule and no name accounts for. An unknown X of "like X" is among it. */
const unreadOf = (reading: Reading): TextSpan[] => [
  ...reading.remainder,
  ...reading.tokens.filter((token) => token.type === 'similarTo' && token.ref === 'text').map((token) => token.span),
];

const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const GAP = /^[\s·・･]$/;

/** A request with some of it written differently, and where each character of that was typed. */
interface Respelled {
  readonly text: string;
  readonly at: readonly number[];
}

/**
 * Writes the words of some stretches as names are compared, and leaves out
 * a space inside one of `names` (`山田 花子`). The rest stays as typed: what
 * the rules say a year or a length with, they know in their own spelling.
 */
function respell(text: string, stretches: readonly TextSpan[], names: ReadonlySet<string>): Respelled {
  let out = '';
  const at: number[] = [];
  const write = (words: string, from: number) => {
    for (let i = 0; i < words.length; i++) at.push(from + i);
    out += words;
  };
  let end = 0;
  let before = '';
  for (const [start, stop] of [...stretches].sort((a, b) => a[0] - b[0])) {
    for (const { 0: typed, index } of text.slice(start, stop).matchAll(WORD)) {
      const from = start + index;
      const folded = foldName('person', typed);
      // Another length is another width (ﾔﾏﾀﾞ), which the rules read as it is.
      const word = folded.length === typed.length ? folded : typed;
      const gap = text.slice(end, from);
      if (!(GAP.test(gap) && names.has(before + word))) write(gap, end);
      write(word, from);
      end = from + typed.length;
      before = word;
    }
  }
  write(text.slice(end), end);
  return { text: out, at };
}

/** A reading of the request as it was respelled, said of the request as it was typed. */
function asTyped(typed: string, { text, at }: Respelled, reading: Reading): Reading {
  const place = ([start, end]: TextSpan): TextSpan => [at[start]!, at[end - 1]! + 1];
  const token = (read: Token): Token => {
    const span = place(read.span);
    if (read.type !== 'keyword' && !(read.type === 'similarTo' && read.ref === 'text')) return { ...read, span };
    // These carry the words themselves.
    const start = text.indexOf(read.value, read.span[0]);
    return { ...read, value: typed.slice(...place([start, start + read.value.length])), span };
  };
  return {
    tokens: reading.tokens.map(token),
    ignored: reading.ignored.map(place),
    remainder: reading.remainder.map(place),
  };
}

/** What ends a clause, unless it is inside a token (`“雨，夜”`). */
const BREAK = /[,，、;；。\n]/;

/** Every clause as `first` reads it, but as `second` does where only `first` leaves words unread. */
function byClause(text: string, first: Reading, second: Reading): Reading {
  const inToken = new Uint8Array(text.length);
  for (const { span } of [...first.tokens, ...second.tokens]) inToken.fill(1, ...span);
  const clauseAt: number[] = [];
  let clause = 0;
  for (let i = 0; i < text.length; i++) {
    if (BREAK.test(text.charAt(i)) && !inToken[i]) clause++;
    clauseAt.push(clause);
  }
  const unreadIn = (reading: Reading) => new Set(unreadOf(reading).map(([start]) => clauseAt[start]));
  const [unread, stillUnread] = [unreadIn(first), unreadIn(second)];
  const improved = ([start]: TextSpan) => unread.has(clauseAt[start]) && !stillUnread.has(clauseAt[start]);
  const spans = (of: 'ignored' | 'remainder'): TextSpan[] => [
    ...first[of].filter((span) => !improved(span)),
    ...second[of].filter(improved),
  ];
  return {
    tokens: [
      ...first.tokens.filter((token) => !improved(token.span)),
      ...second.tokens.filter((token) => improved(token.span)),
    ],
    ignored: spans('ignored'),
    remainder: spans('remainder'),
  };
}

/**
 * Compiles the names of a catalogue, with what is known at that moment about
 * which of them are one and in the interface's language (`data/names.ts`),
 * and reads requests with them. The lists of a reading are in no particular
 * order.
 */
export function createNameReader(vocabulary: Vocabulary): (text: string, currentYear: number) => Reading {
  const compiled = FIELDS.map(([kind, field]) => ({ kind, field, entities: entitiesOf(kind, vocabulary[field]) }));
  const rulesWith = (spellings: (entity: Entity) => string[]): RuleInterpreter =>
    createRuleInterpreter({
      ...Object.fromEntries(
        compiled.map(({ field, entities }) => [
          field,
          entities.map((entity) => ({ name: entity.name, aliases: spellings(entity) })),
        ]),
      ),
      kinds: vocabulary.kinds,
      codePrefixes: vocabulary.codeLabels,
    });
  const rules = rulesWith(({ names }) => [...names]);
  // Most requests need no other words.
  let rulesWithWords: RuleInterpreter | null = null;

  /** Names that can be typed with a space inside. One of two characters may as well be two words (雨 夜). */
  const spaceable = new Set(
    compiled
      .filter(({ kind }) => kind !== 'genre')
      .flatMap(({ entities }) => entities.flatMap(({ names }) => [...names]))
      .filter((name) => name.length > 2 && EAST_ASIAN.test(name)),
  );
  const isNamed = ({ type }: Token) => type !== 'genre' && FIELDS.some(([kind]) => kind === type);

  return (text, currentYear) => {
    const reading = rules.read(text, { currentYear });
    const unread = unreadOf(reading);
    if (unread.length === 0) return reading;
    // A word said twice is unread once and then ignored. Half of a name may be somebody else's whole one.
    const named = reading.tokens.filter(isNamed).map((token) => token.span);
    const respelled = respell(text, [...unread, ...reading.ignored, ...named], spaceable);
    const readWith = (by: RuleInterpreter) => asTyped(text, respelled, by.read(respelled.text, { currentYear }));
    rulesWithWords ??= rulesWith(({ names, words }) => [...names, ...words]);
    return byClause(text, readWith(rules), readWith(rulesWithWords));
  };
}
