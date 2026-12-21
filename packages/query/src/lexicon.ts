import { foldKey } from './fold';
import type { ContentKind, Vocabulary, VocabularyEntry } from './types';

/*
 * The vocabulary, compiled once for looking names up at a position of the
 * folded request: every name and alias is a key of one map, and the lengths
 * that occur are tried longest first.
 */

export type EntityType = 'person' | 'series' | 'director' | 'studio' | 'genre';

export interface Entity {
  readonly type: EntityType;
  /** The name as the catalogue writes it, whatever alias was typed. */
  readonly name: string;
}

export interface Lexicon {
  /** Folded name or alias to everything it may mean, in the order person, series, director, studio, genre. */
  readonly entries: ReadonlyMap<string, readonly Entity[]>;
  /** Key lengths that occur (UTF-16 units of the folded key), longest first. */
  readonly lengths: readonly number[];
  /** First units of all keys: most positions of a request start no name. */
  readonly firsts: ReadonlySet<string>;
  /** Kinds whose words are read. Empty unless the catalogue offers more than one. */
  readonly kinds: ReadonlySet<ContentKind>;
  /** Lower-case code prefixes. */
  readonly codePrefixes: ReadonlySet<string>;
}

const ORDER: ReadonlyArray<readonly [EntityType, keyof Vocabulary]> = [
  ['person', 'people'],
  ['series', 'series'],
  ['director', 'directors'],
  ['studio', 'studios'],
  ['genre', 'genres'],
];

function spellings(entry: VocabularyEntry): { name: string; all: string[] } | null {
  if (typeof entry === 'string') return entry.trim() === '' ? null : { name: entry, all: [entry] };
  if (entry === null || typeof entry !== 'object' || typeof entry.name !== 'string' || entry.name.trim() === '') {
    return null;
  }
  const aliases = Array.isArray(entry.aliases) ? entry.aliases.filter((a): a is string => typeof a === 'string') : [];
  return { name: entry.name, all: [entry.name, ...aliases] };
}

/** Compiles a vocabulary. Entries that are not names are skipped; nothing throws. */
export function compileLexicon(vocabulary: Vocabulary = {}): Lexicon {
  const entries = new Map<string, Entity[]>();
  const lengths = new Set<number>();
  const firsts = new Set<string>();

  for (const [type, field] of ORDER) {
    const list = vocabulary[field];
    if (!Array.isArray(list)) continue;
    for (const entry of list as readonly VocabularyEntry[]) {
      const spelled = spellings(entry);
      if (!spelled) continue;
      for (const spelling of spelled.all) {
        const key = foldKey(spelling);
        if (key === '') continue;
        const known = entries.get(key);
        if (!known) {
          entries.set(key, [{ type, name: spelled.name }]);
          lengths.add(key.length);
          firsts.add(key.charAt(0));
        } else if (!known.some((e) => e.type === type && e.name === spelled.name)) {
          known.push({ type, name: spelled.name });
        }
      }
    }
  }

  const offered = Array.isArray(vocabulary.kinds)
    ? vocabulary.kinds.filter((k): k is ContentKind => k === 'live-action' || k === 'animation')
    : [];
  const prefixes = Array.isArray(vocabulary.codePrefixes)
    ? vocabulary.codePrefixes.filter((p): p is string => typeof p === 'string').map((p) => p.trim().toLowerCase())
    : [];

  return {
    entries,
    lengths: [...lengths].sort((a, b) => b - a),
    firsts,
    kinds: new Set(new Set(offered).size > 1 ? offered : []),
    codePrefixes: new Set(prefixes.filter((p) => p !== '')),
  };
}
