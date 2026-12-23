import { foldName, genreWords, isNobody } from '@jfox/names';
import { createRuleInterpreter, type Interpretation, type Token } from '@jfox/query';
import type { Vocabulary } from './interpret';
import { nameKey, nameOf, namesOf } from './names';
import type { FollowKind, TextSpan } from './types';

/*
 * The names a request is read with.
 *
 * The catalogue has one person under several names. People type any of them,
 * in other characters (瀨戶花子 for 瀬戸花子), with a space inside or without
 * the one that belongs there (hanakoyamada); the token always carries the
 * same one, as the catalogue writes it, and its span is what was typed.
 *
 * Every name is read wherever it stands. Only what a genre is called may be a
 * word people say of any film: `best films of 2024`, `train to the coast`.
 * Such a word is text, unless it is typed as the interface writes the genre
 * (`Tall`) in a clause that has nothing else unread.
 */

/** What reading the names and the grammar of a request gives, before its codes. */
export type Reading = Pick<Interpretation, 'tokens' | 'ignored' | 'remainder'>;

/** Those with a name of their own. A genre has only words for it. */
const NAMED = [
  ['person', 'people'],
  ['series', 'series'],
  ['director', 'directors'],
  ['studio', 'studios'],
] as const;

const EAST_ASIAN = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;

/**
 * What the genre table has for some genre, in English or Spanish, and people
 * say of any film or mean something else by. A place, a dress or an act is
 * what it says, and is not among them.
 */
const EVERYDAY = new Set(
  (
    'best cute special exclusive individual video recording tall smooth rough forced ' +
    'car train date training model group gang affair slave climax sleep toys kiss kissing ' +
    'girl wife mother aunt sisters teacher student doctor nurse maid secretary boss actress ' +
    'especial exclusivo alta joven menuda cotidiano casero intenso forzado proyecto grabación ' +
    'coche tren cita modelo grupo extranjero juguetes dormida besos ' +
    'madre tía hermanas vecina docente profesora estudiante doctora enfermera sirvienta secretaria jefe actriz'
  ).split(' '),
);
const isEveryday = (word: string): boolean => EVERYDAY.has(foldName('genre', word));

/** One person, series, director, studio or genre of the catalogue. */
interface Entity {
  /** What its token carries. */
  readonly name: string;
  /** Every known way to write it. */
  readonly spellings: readonly string[];
}

/** Each entity of one kind once, by its key, whatever names the catalogue has it under. */
function entitiesOf(kind: FollowKind, names: readonly string[]): Map<string, Entity> {
  const listed = new Set(names);
  const found = new Map<string, string[]>();
  for (const name of listed) {
    const key = nameKey(kind, name);
    let spellings = found.get(key);
    if (!spellings) {
      // A person listed as 素人 or `Unknown` is nobody to look for.
      if (isNobody(kind, name)) continue;
      found.set(key, (spellings = [...namesOf(kind, name)]));
    }
    for (const word of kind === 'genre' ? genreWords(name) : [name]) {
      if (!spellings.includes(word)) spellings.push(word);
    }
  }
  const entities = new Map<string, Entity>();
  for (const [key, known] of found) {
    // A site may call one genre by the word for another: it is read as the one it stands for, if the catalogue has that.
    const spellings = known.filter((spelling) => {
      const meant = nameKey(kind, spelling);
      return meant === key || !found.has(meant);
    });
    const inCatalogue = spellings.filter((spelling) => listed.has(spelling));
    const first = inCatalogue[0]!;
    // The interface's own name for it is the one on the screen.
    const shown = inCatalogue.length > 1 ? nameOf(kind, first) : first;
    entities.set(key, { name: listed.has(shown) ? shown : first, spellings });
  }
  return entities;
}

/** Where the words are that a token carries itself. */
const wordsOf = (text: string, { value, span }: { readonly value: string; readonly span: TextSpan }): TextSpan => {
  const start = text.indexOf(value, span[0]);
  return [start, start + value.length];
};

/** What no rule and no name accounts for. An unknown X of "like X" is among it. */
const unreadOf = (text: string, reading: Reading): TextSpan[] => [
  ...reading.remainder,
  ...reading.tokens.flatMap((token) =>
    token.type === 'similarTo' && token.ref === 'text' ? [wordsOf(text, token)] : [],
  ),
];

/** Reads a text, and tells what of it is not understood. */
type Read = (text: string) => Reading & { readonly unread: readonly TextSpan[] };

const WORD = /[\p{L}\p{N}\p{M}]+/gu;
const LATIN_WORD = /[\p{Script=Latin}\p{N}\p{M}]+/gu;
const CHARACTERS = /(?:(?!\p{Script=Latin})[\p{L}\p{M}])+/gu;
const GAP = /^(?:\s+|[·・･])$/;
/** A name as short as `林 桜`. Read wherever it stands it would be found inside two other words: 小林 桜子. */
const TWO_CHARACTERS = /^(?!\p{Script=Latin})\p{L}(?:\s+|[·・･])(?!\p{Script=Latin})\p{L}$/u;
const CLAUSE = /[^,，、;；。\n]+/g;

/** A request with some of it written differently, and where each character of that was typed. */
interface Respelled {
  readonly text: string;
  readonly at: readonly number[];
}

/** A name typed with a space inside. */
interface Spaced {
  readonly name: TextSpan;
  readonly gap: TextSpan;
}

/** How many characters a word of the grammar may have that stands between a name and other words: 和, 主演, 我想看. */
const BESIDE = [1, 2, 3, 4];

/**
 * Writes the words nobody understood as names of a kind are compared, and
 * leaves out a space inside a name (`山田 花子`), which `nameAcross` finds in
 * two words. The rest stays as typed: what the rules say a year or a length
 * with, they know in their own spelling.
 */
function respell(
  { text, at }: Respelled,
  kind: FollowKind,
  read: Read,
  nameAcross: (text: string, left: TextSpan, right: TextSpan) => TextSpan | undefined,
): Respelled {
  const compared = text.replace(CHARACTERS, (typed) => {
    const folded = foldName(kind, typed);
    // Another length is another width (ﾔﾏﾀﾞ), which the rules read as it is.
    return folded.length === typed.length ? folded : typed;
  });
  // A word said twice is unread once and then ignored.
  const { unread, ignored } = read(text);
  const write = (names: readonly Spaced[]): Respelled => {
    const units = text.split('');
    for (const [start, end] of [...unread, ...ignored, ...names.map(({ name }) => name)]) {
      for (let i = start; i < end; i++) units[i] = compared[i]!;
    }
    for (const { gap } of names) units.fill('', ...gap);
    return { text: units.join(''), at: at.filter((_, i) => units[i] !== '') };
  };

  const names: Spaced[] = [];
  let last: TextSpan = [0, 0];
  for (const { 0: typed, index } of text.matchAll(WORD)) {
    const word: TextSpan = [index, index + typed.length];
    const gap: TextSpan = [last[1], index];
    const name = GAP.test(text.slice(...gap)) ? nameAcross(compared, last, word) : undefined;
    if (name && name[0] >= (names.at(-1)?.name[1] ?? 0)) names.push({ name, gap });
    last = word;
  }
  if (names.length === 0) return write([]);

  const joined = write(names).text;
  /** Whether a name is a piece of something longer (大山田 花子), and not beside a word of the grammar (雨和山田 花子). */
  const isPiece = (start: number, end: number): boolean =>
    read(joined).unread.some(([from, to]) => {
      if (to < start || end < from) return false;
      const [before, behind] = [to === start ? 1 : 0, from === end ? 1 : 0];
      return !BESIDE.some((many) => {
        if (before + behind === 0 || many > to - from) return false;
        return read(joined.slice(start - before * many, end + behind * many)).unread.length === 0;
      });
    });
  let shorter = 0;
  return write(
    names.filter(({ name, gap }) => {
      const start = name[0] - shorter;
      shorter += gap[1] - gap[0];
      return !isPiece(start, name[1] - shorter);
    }),
  );
}

/** A reading of the request as it was respelled, said of the request as it was typed. */
function asTyped(typed: string, { text, at }: Respelled, reading: Reading): Reading {
  const place = ([start, end]: TextSpan): TextSpan => [at[start]!, at[end - 1]! + 1];
  const token = (read: Token): Token => {
    const span = place(read.span);
    if (read.type !== 'keyword' && !(read.type === 'similarTo' && read.ref === 'text')) return { ...read, span };
    return { ...read, value: typed.slice(...place(wordsOf(text, read))), span };
  };
  return {
    tokens: reading.tokens.map(token),
    ignored: reading.ignored.map(place),
    remainder: reading.remainder.map(place),
  };
}

/**
 * How the rules know an everyday word that is a genre's label: in letters
 * nobody types, as many as it has, so that every place in a request stays
 * the same.
 */
const disguised = (label: string): string =>
  label.replace(/[^]/g, (letter) => String.fromCharCode(0xa000 + letter.charCodeAt(0)));

/**
 * Compiles the names of a catalogue, with what is known at that moment about
 * which of them are one and in the interface's language (`data/names.ts`),
 * and reads requests with them. The lists of a reading are in no particular
 * order.
 */
export function createNameReader(vocabulary: Vocabulary): (text: string, currentYear: number) => Reading {
  const named = NAMED.map(([kind, field]) => ({ kind, field, entities: entitiesOf(kind, vocabulary[field]) }));
  const genres = entitiesOf('genre', vocabulary.genres);

  const written = new Set<string>();
  for (const entities of [...named.map((of) => of.entities), genres]) {
    for (const { spellings } of entities.values())
      for (const spelling of spellings) written.add(spelling.toLowerCase());
  }
  /** Names as they are compared that can be typed with a space inside, and the length of the longest. */
  const spaceable = new Set<string>();
  let longest = 0;
  /** How names of a kind are compared, where they are written otherwise: in base forms, without spaces and marks. */
  const foldedOf = (kind: FollowKind, spellings: readonly string[]): string[] => {
    const forms = new Set<string>();
    for (const spelling of spellings) {
      const form = foldName(kind, spelling);
      if (!EAST_ASIAN.test(form)) {
        // Without its marks a brand may be what something else is called: `vr` is not the studio V-R.
        if (written.has(form)) continue;
        // Two characters may as well be two words (雨 夜), unless the catalogue writes a name so.
      } else if (kind !== 'genre' && (form.length > 2 || TWO_CHARACTERS.test(spelling))) {
        spaceable.add(form);
        longest = Math.max(longest, form.length);
      }
      if (!spellings.includes(form)) forms.add(form);
    }
    return [...forms];
  };

  /** Everyday words that are what the interface calls a genre, and how the rules know them. */
  const labels = new Map<string, string>();
  for (const name of vocabulary.genres) {
    const label = nameOf('genre', name);
    if (isEveryday(label)) labels.set(label, disguised(label));
  }

  /** What the rules know an entity by is also what they say. This is its name, where that is another. */
  const called = new Map<string, string>();
  const entry = (kind: FollowKind, name: string, words: readonly string[]) => {
    const [first = name, ...aliases] = words;
    if (first !== name) called.set(`${kind}:${first}`, name);
    return { name: first, aliases };
  };
  const entries = (kind: FollowKind, entities: Map<string, Entity>) => {
    const all = [...entities.values()].map(({ name, spellings }) => {
      const others = spellings.filter((spelling) => spelling !== name);
      const words = [name, ...others].filter((spelling) => !TWO_CHARACTERS.test(spelling));
      return entry(kind, name, [...words, ...foldedOf(kind, spellings)]);
    });
    // Names of people are compared more closely than the rest. 山田怜 is 山田憐 too, but behind whoever is written so.
    const loosely = all.flatMap(({ name, aliases }) => {
      const forms = [name, ...aliases].filter((form) => EAST_ASIAN.test(form));
      const more = foldedOf('series', forms);
      return more.length > 0 ? { name, aliases: more } : [];
    });
    return [...all, ...loosely];
  };

  const rules = createRuleInterpreter({
    ...Object.fromEntries(named.map(({ kind, field, entities }) => [field, entries(kind, entities)])),
    genres: [...genres.values()].map(({ name, spellings }) =>
      entry(
        'genre',
        name,
        [...spellings, ...foldedOf('genre', spellings)].flatMap((word) =>
          isEveryday(word) ? (labels.get(word) ?? []) : word,
        ),
      ),
    ),
    kinds: vocabulary.kinds,
    codePrefixes: vocabulary.codeLabels,
  });

  /** Words in quotes are text, unless they are exactly a name. */
  const quoted = (token: Token & { readonly type: 'keyword' }): Token => {
    for (const { kind, entities } of named) {
      const entity = entities.get(nameKey(kind, token.value));
      if (entity) return { ...token, type: kind, value: entity.name };
    }
    return token;
  };

  /** The name that stands across the space between two words, if one does. */
  const nameAcross = (text: string, [from, gap]: TextSpan, [next, to]: TextSpan): TextSpan | undefined => {
    for (let start = Math.max(from, gap + 1 - longest); start < gap; start++) {
      for (let end = Math.min(to, next + longest - (gap - start)); end > next; end--) {
        const name = text.slice(start, gap) + text.slice(next, end);
        if (spaceable.has(name.toLowerCase())) return [start, end];
      }
    }
    return undefined;
  };

  return (text, currentYear) => {
    const readings = new Map<string, ReturnType<Read>>();
    const read: Read = (words) => {
      let reading = readings.get(words);
      if (!reading) {
        const found = rules.read(words, { currentYear });
        readings.set(words, (reading = { ...found, unread: unreadOf(words, found) }));
      }
      return reading;
    };
    const withLabels = (words: string): string =>
      words.replace(CLAUSE, (clause) => {
        const said = clause.replace(LATIN_WORD, (word) => labels.get(word) ?? word);
        return said !== clause && read(said).unread.length === 0 ? said : clause;
      });

    let respelled: Respelled = { text, at: [...Array(text.length).keys()] };
    // As closely as people are compared, then as everything else is, and last what may be a genre.
    for (const rewrite of [
      () => respell(respelled, 'person', read, nameAcross),
      () => respell(respelled, 'series', read, nameAcross),
      () => ({ ...respelled, text: withLabels(respelled.text) }),
    ]) {
      if (read(respelled.text).unread.length === 0) break;
      respelled = rewrite();
    }

    const { tokens, ...rest } = asTyped(text, respelled, read(respelled.text));
    const unread = new Set(rest.remainder.map(([start]) => start));
    const nameOfEntry = (kind: string, said: string): string => called.get(`${kind}:${said}`) ?? said;
    return {
      ...rest,
      tokens: tokens.map((token) => {
        switch (token.type) {
          case 'keyword':
            return unread.has(wordsOf(text, token)[0]) ? token : quoted(token);
          case 'similarTo':
            return { ...token, value: nameOfEntry(token.ref, token.value) };
          case 'person':
          case 'series':
          case 'director':
          case 'studio':
          case 'genre':
            return { ...token, value: nameOfEntry(token.type, token.value) };
          default:
            return token;
        }
      }),
    };
  };
}
