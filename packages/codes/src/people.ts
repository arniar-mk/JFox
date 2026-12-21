/*
 * People as the catalogue knows them: one primary name, and the other ways
 * the same person is written. A name is looked up exactly first (case,
 * width, kana type and spacing aside) and then loosely, so that a reading
 * in kana and its romanisations in either system and either name order
 * meet. Loose matches are marked as such.
 */

/**
 * What an alias is to the primary name.
 * - `spelling`: the same name in other characters (traditional or old forms, another script)
 * - `reading`: how it is read, in kana
 * - `romanisation`: in Latin letters
 * - `former`: a name the person used before, or uses elsewhere
 */
export type AliasKind = 'spelling' | 'reading' | 'romanisation' | 'former';

export interface PersonAlias {
  readonly name: string;
  readonly kind: AliasKind;
}

export interface Person {
  /** Stable identifier: the catalogue's own, never a name. */
  readonly id: string;
  /** The primary name, as the catalogue prints it. */
  readonly name: string;
  readonly aliases: readonly PersonAlias[];
}

export interface PersonMatch {
  readonly person: Person;
  /** The name of the person that matched: the primary name or one of the aliases. */
  readonly matched: string;
  /** `name` for the primary name, else the alias's kind. */
  readonly via: 'name' | AliasKind;
  /** False when only the loose comparison matched (long vowels, romanisation system, name order). */
  readonly exact: boolean;
}

export type PersonIssueCode = 'duplicate-id' | 'empty-name' | 'empty-alias';

export interface PersonIssue {
  readonly code: PersonIssueCode;
  readonly personId: string;
  readonly message: string;
}

export interface PersonIndex {
  /** People in the index. */
  readonly size: number;
  /** What was wrong with the list it was built from. The index works regardless. */
  readonly issues: readonly PersonIssue[];
  get(id: string): Person | null;
  /**
   * Everyone a name may mean: exact matches before loose ones, primary
   * names before aliases, otherwise in the order of the list. One entry
   * per person.
   */
  lookup(name: string): PersonMatch[];
  /**
   * The one person a name means, or null when it means nobody or cannot be
   * told apart: a single exact match wins over loose ones, a single match
   * on a primary name wins over matches on aliases. With `exactOnly` a
   * loose match is never enough.
   */
  resolve(name: string, options?: { readonly exactOnly?: boolean }): Person | null;
  /** Every name of a person, the primary first, without repeats. */
  namesOf(id: string): string[];
  /** Names that more than one person answers to exactly. */
  conflicts(): Array<{ readonly name: string; readonly people: readonly Person[] }>;
}

/** Katakana ァ..ヶ and the iteration marks ヽヾ sit exactly 0x60 above their hiragana. */
const KATAKANA = /[ァ-ヶヽヾ]/g;
/** Spaces and the marks that stand between or inside the parts of a name. */
const NAME_PUNCTUATION = /[\s·・•‧.,'’‘`\-=]/g;

function foldBase(name: string): string {
  return name
    .normalize('NFKC')
    .toLowerCase()
    .replace(KATAKANA, (kana) => String.fromCharCode(kana.charCodeAt(0) - 0x60));
}

/**
 * Folds a name for exact comparison: full-width and half-width forms, case
 * and katakana against hiragana are levelled, spaces and the dots, hyphens
 * and apostrophes inside a name are dropped. `ミホン・ハナ` and `みほん はな`
 * fold to the same text; `Ryōko` and `Ryoko` do not.
 */
export function foldName(name: string): string {
  return foldBase(name).replace(NAME_PUNCTUATION, '');
}

const VOWELS = 'aiueo';
/** Kana in the Kunrei manner, the simplest one to fold romanisations onto. */
const KANA: Readonly<Record<string, string>> = (() => {
  const rows: Array<[string, string]> = [
    ['', 'あいうえお'],
    ['k', 'かきくけこ'],
    ['s', 'さしすせそ'],
    ['t', 'たちつてと'],
    ['n', 'なにぬねの'],
    ['h', 'はひふへほ'],
    ['m', 'まみむめも'],
    ['r', 'らりるれろ'],
    ['g', 'がぎぐげご'],
    ['z', 'ざじずぜぞ'],
    ['d', 'だぢづでど'],
    ['b', 'ばびぶべぼ'],
    ['p', 'ぱぴぷぺぽ'],
  ];
  const table: Record<string, string> = { や: 'ya', ゆ: 'yu', よ: 'yo', わ: 'wa', を: 'o', ん: 'n', ゔ: 'bu' };
  for (const [consonant, kana] of rows) {
    [...kana].forEach((char, i) => (table[char] = consonant + VOWELS[i]!));
  }
  // ぢ and づ are said like じ and ず.
  table['ぢ'] = 'zi';
  table['づ'] = 'zu';
  return table;
})();
const SMALL_Y: Readonly<Record<string, string>> = { ゃ: 'ya', ゅ: 'yu', ょ: 'yo' };
const SMALL_VOWEL: Readonly<Record<string, string>> = { ぁ: 'a', ぃ: 'i', ぅ: 'u', ぇ: 'e', ぉ: 'o' };

/** Hiragana (after `foldBase`) to Latin letters; anything else is passed through. */
function kanaToLatin(text: string): string {
  let out = '';
  let double = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    let syllable = KANA[char];
    if (char === 'っ') {
      double = true;
      continue;
    }
    if (char === 'ー') {
      const last = out[out.length - 1];
      if (last !== undefined && VOWELS.includes(last)) out += last;
      continue;
    }
    if (syllable === undefined) {
      out += SMALL_VOWEL[char] ?? SMALL_Y[char] ?? char;
      double = false;
      continue;
    }
    const glide = SMALL_Y[text[i + 1] ?? ''];
    if (glide !== undefined && syllable.endsWith('i') && syllable.length === 2) {
      syllable = syllable[0] + glide;
      i++;
    }
    if (double && !VOWELS.includes(syllable[0]!)) out += syllable[0];
    double = false;
    out += syllable;
  }
  return out;
}

/** Hepburn and its relatives onto the Kunrei spelling, then long vowels onto short ones. */
function foldRomanisation(latin: string): string {
  return (
    latin
      // ō, ô, û: a long vowel written with a mark
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      // "tchi" and "cchi" are both っち
      .replace(/tch/g, 'cch')
      .replace(/cch(?=i)/g, 'tt')
      .replace(/cch/g, 'tty')
      .replace(/sh(?=i)/g, 's')
      .replace(/sh/g, 'sy')
      .replace(/ch(?=i)/g, 't')
      .replace(/ch/g, 'ty')
      .replace(/ts(?=u)/g, 't')
      .replace(/f(?=u)/g, 'h')
      .replace(/dz(?=u)/g, 'z')
      // "jyu" is how a keyboard takes じゅ
      .replace(/jy/g, 'j')
      .replace(/j(?=i)/g, 'z')
      .replace(/j/g, 'zy')
      .replace(/m(?=[bmp])/g, 'n')
      // "Ohno", "Satoh": an h that only lengthens the o
      .replace(/oh(?![aiueoy])/g, 'o')
      .replace(/ou/g, 'o')
      .replace(/([aiueo])\1+/g, '$1')
  );
}

const LATIN_OR_KANA = /^[a-zぁ-ゖーÀ-ɏ̀-ͯ]+$/;

/**
 * The loose keys of a name written in kana or in Latin letters: its parts
 * in every order (up to three parts), brought to one romanisation with long
 * vowels shortened. A name in Chinese characters has none: it cannot be
 * read by rule.
 */
function looseKeys(name: string): string[] {
  const parts = foldBase(name)
    .replace(/[·・•‧.,=]/g, ' ')
    .replace(/['’‘`-]/g, '')
    .split(/\s+/)
    .filter((part) => part !== '');
  if (parts.length === 0 || parts.length > 4 || !parts.every((part) => LATIN_OR_KANA.test(part))) return [];
  const latin = parts.map(kanaToLatin);
  const orders = parts.length <= 3 ? permutations(latin) : [latin];
  return [...new Set(orders.map((order) => foldRomanisation(order.join(''))))];
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  const out: T[][] = [];
  items.forEach((item, index) => {
    const rest = [...items.slice(0, index), ...items.slice(index + 1)];
    for (const tail of permutations(rest)) out.push([item, ...tail]);
  });
  return out;
}

interface Entry {
  readonly person: Person;
  readonly matched: string;
  readonly via: 'name' | AliasKind;
  /** Position of the person in the list, for a stable order. */
  readonly order: number;
}

const rank = (entry: Entry): number => (entry.via === 'name' ? 0 : 1);

/**
 * Builds the lookup over a list of people. The list is not copied or
 * changed; build a new index when it changes.
 */
export function createPersonIndex(people: readonly Person[]): PersonIndex {
  const byId = new Map<string, Person>();
  const exact = new Map<string, Entry[]>();
  const loose = new Map<string, Entry[]>();
  const issues: PersonIssue[] = [];

  const add = (map: Map<string, Entry[]>, key: string, entry: Entry): void => {
    const list = map.get(key);
    if (!list) {
      map.set(key, [entry]);
      return;
    }
    // One entry per person and key: the primary name rather than an alias that folds the same.
    const at = list.findIndex((other) => other.person === entry.person);
    if (at === -1) list.push(entry);
    else if (rank(entry) < rank(list[at]!)) list[at] = entry;
  };

  people.forEach((person, order) => {
    if (byId.has(person.id)) {
      issues.push({
        code: 'duplicate-id',
        personId: person.id,
        message: `"${person.id}" is listed twice; the first is kept`,
      });
      return;
    }
    byId.set(person.id, person);
    const names: Array<{ name: string; via: 'name' | AliasKind }> = [
      { name: person.name, via: 'name' },
      ...person.aliases.map((alias) => ({ name: alias.name, via: alias.kind })),
    ];
    for (const { name, via } of names) {
      const key = foldName(name);
      if (key === '') {
        issues.push(
          via === 'name'
            ? { code: 'empty-name', personId: person.id, message: `"${person.id}" has no name` }
            : { code: 'empty-alias', personId: person.id, message: `"${person.id}" has an empty alias` },
        );
        continue;
      }
      const entry: Entry = { person, matched: name, via, order };
      add(exact, key, entry);
      for (const looseKey of looseKeys(name)) add(loose, looseKey, entry);
    }
  });

  const sorted = (entries: readonly Entry[]): Entry[] =>
    [...entries].sort((a, b) => rank(a) - rank(b) || a.order - b.order);

  const lookup = (name: string): PersonMatch[] => {
    const key = foldName(name);
    if (key === '') return [];
    const out: PersonMatch[] = [];
    const seen = new Set<Person>();
    for (const entry of sorted(exact.get(key) ?? [])) {
      seen.add(entry.person);
      out.push({ person: entry.person, matched: entry.matched, via: entry.via, exact: true });
    }
    const found = new Map<Person, Entry>();
    for (const looseKey of looseKeys(name)) {
      for (const entry of loose.get(looseKey) ?? []) {
        const best = found.get(entry.person);
        if (!seen.has(entry.person) && (!best || rank(entry) < rank(best))) found.set(entry.person, entry);
      }
    }
    for (const entry of sorted([...found.values()])) {
      out.push({ person: entry.person, matched: entry.matched, via: entry.via, exact: false });
    }
    return out;
  };

  return {
    size: byId.size,
    issues,
    get: (id) => byId.get(id) ?? null,
    lookup,
    resolve(name, options = {}) {
      const matches = lookup(name);
      const tiers = [matches.filter((m) => m.exact), options.exactOnly ? [] : matches.filter((m) => !m.exact)];
      for (const tier of tiers) {
        if (tier.length === 0) continue;
        if (tier.length === 1) return tier[0]!.person;
        const primary = tier.filter((m) => m.via === 'name');
        return primary.length === 1 ? primary[0]!.person : null;
      }
      return null;
    },
    namesOf(id) {
      const person = byId.get(id);
      if (!person) return [];
      const names = [person.name, ...person.aliases.map((alias) => alias.name)].filter((name) => name.trim() !== '');
      return [...new Set(names)];
    },
    conflicts() {
      const out: Array<{ name: string; people: Person[] }> = [];
      for (const entries of exact.values()) {
        if (entries.length > 1)
          out.push({ name: sorted(entries)[0]!.matched, people: sorted(entries).map((e) => e.person) });
      }
      return out;
    },
  };
}
