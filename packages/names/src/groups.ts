import { cleanName, foldName, nameParts } from './fold';
import { genreConcept } from './genres';
import { shownName } from './shown';
import type { NameGroup, NameKind } from './types';

/**
 * The one key of a group of names, whichever of them is asked about: the
 * smallest folded one, so it depends on the names alone and not on the order
 * they were learnt in. A genre the table knows has the table's key.
 */
export function groupKey(kind: NameKind, folded: Iterable<string>): string {
  const names = [...folded].filter(Boolean).sort();
  if (kind === 'genre') {
    for (const name of names) {
      const concept = genreConcept(name);
      if (concept !== null) return concept;
    }
  }
  return names[0] ?? '';
}

/** What is known about names, for telling which of them are one and which to show. */
export interface NameIndex {
  /** The same for two names of one person, series, director, studio or genre; different otherwise. */
  key(kind: NameKind, name: string): string;
  /** Every known way to write the name, the given one alone when no other is known. */
  names(kind: NameKind, name: string): readonly string[];
  /** The name to show in an interface language; the given one when no other is known. */
  shown(kind: NameKind, name: string, language: string): string;
}

interface Entry {
  readonly key: string;
  readonly names: readonly string[];
}

/** Reads groups of names that belong together. A name in none of them is known by its spelling alone. */
export function createNameIndex(groups: readonly NameGroup[]): NameIndex {
  const entries = new Map<string, Entry>();
  const at = (kind: NameKind, folded: string) => `${kind}\0${folded}`;
  for (const { kind, names } of groups) {
    const folded = names.map((name) => foldName(kind, name)).filter(Boolean);
    if (!folded.length) continue;
    const entry: Entry = { key: groupKey(kind, folded), names };
    for (const name of folded) {
      const place = at(kind, name);
      if (!entries.has(place)) entries.set(place, entry);
    }
  }

  /** A label with a second name in brackets (`山田花子 (山田はな)`) is found by either. */
  const find = (kind: NameKind, name: string): Entry | undefined => {
    const whole = entries.get(at(kind, foldName(kind, name)));
    if (whole) return whole;
    for (const part of nameParts(kind, name)) {
      const entry = entries.get(at(kind, foldName(kind, part)));
      if (entry) return entry;
    }
    return undefined;
  };

  return {
    key(kind, name) {
      if (kind === 'genre') {
        const concept = genreConcept(name);
        if (concept !== null) return concept;
      }
      // Nothing to compare in it (only marks): it is itself and nothing else.
      return find(kind, name)?.key ?? (foldName(kind, nameParts(kind, name)[0] ?? name) || cleanName(name));
    },
    names(kind, name) {
      return find(kind, name)?.names ?? [name];
    },
    shown(kind, name, language) {
      const names = find(kind, name)?.names ?? [name];
      // The table may have several labels for one genre: this one's own comes first.
      return shownName(kind, kind === 'genre' && genreConcept(name) !== null ? [name] : names, language);
    },
  };
}
