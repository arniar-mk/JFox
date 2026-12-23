import { createNameIndex, type NameGroup, type NameIndex } from '@jfox/names';
import { getLocale } from '../i18n';
import type { Api } from './api';
import type { FollowKind, FollowTarget } from './types';

/*
 * Who is who: the names the sources use for one person, series, director,
 * studio or genre (`Api.getNames`), as everything that compares or shows a
 * name reads them. Two names are never compared as text elsewhere.
 *
 * One for the whole interface, like its language: names are compared far
 * below any component (what somebody follows, what a title has in common with
 * another). `getNames` itself puts here what it was told, and `App` has it ask
 * (`keepNames`); before that, and without a backend that knows groups, a name
 * is known by its spelling and a genre by the table.
 */

let groups: readonly NameGroup[] = [];
let index: NameIndex = createNameIndex(groups);
let version = 0;
/** Keys already worked out: Home and a title page ask for the names of every title they compare, over and over. */
const keys = new Map<string, string>();
const listeners = new Set<() => void>();

const same = (a: readonly NameGroup[], b: readonly NameGroup[]) =>
  a === b ||
  (a.length === b.length &&
    a.every((group, at) => {
      const other = b[at]!;
      return (
        group.kind === other.kind &&
        group.names.length === other.names.length &&
        group.names.every((name, place) => name === other.names[place])
      );
    }));

/** Replaces what is known. Listeners hear it only when it is something else. */
export function setNames(next: readonly NameGroup[]): void {
  if (same(groups, next)) {
    groups = next;
    return;
  }
  groups = next;
  index = createNameIndex(next);
  keys.clear();
  version += 1;
  listeners.forEach((listener) => listener());
}

/** How long what shows names waits for the first answer, ms. */
const FIRST_ANSWER_MS = 1000;

/**
 * Has `api` ask for the names, and again whenever they change, until the
 * returned function is called. `ready` is called when nothing need wait for
 * them any longer: they are known, cannot be read, or take too long.
 */
export function keepNames(api: Api, ready: () => void): () => void {
  const ask = () => void api.getNames?.().then(ready, ready);
  const timer = setTimeout(ready, FIRST_ANSWER_MS);
  const stop = api.watch('names', ask);
  ask();
  return () => {
    clearTimeout(timer);
    stop();
  };
}

/** Changes whenever `setNames` brought something new: part of the key of anything computed from names. */
export const namesVersion = (): number => version;

/** Called when what is known about names changes. */
export function subscribeNames(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The same for two names of one person (series, director, studio, genre), different otherwise. Not for showing. */
export function nameKey(kind: FollowKind, name: string): string {
  const asked = `${kind}\0${name}`;
  let key = keys.get(asked);
  if (key === undefined) keys.set(asked, (key = index.key(kind, name)));
  return key;
}

/** Whether two names are of the same person, series, director, studio or genre. */
export const sameName = (kind: FollowKind, a: string, b: string): boolean =>
  a === b || nameKey(kind, a) === nameKey(kind, b);

/** Whether two follows are of the same thing. The content kind is a scope, not part of what is followed. */
export const sameFollow = (a: Pick<FollowTarget, 'kind' | 'name'>, b: Pick<FollowTarget, 'kind' | 'name'>): boolean =>
  a.kind === b.kind && sameName(a.kind, a.name, b.name);

/** Every known way to write a name; the given one alone when no other is known. */
export const namesOf = (kind: FollowKind, name: string): readonly string[] => index.names(kind, name);

/** The name as the interface's language has it; the given one when no other is known. `followLabel` is the text to show. */
export const nameOf = (kind: FollowKind, name: string): string => index.shown(kind, name, getLocale());

/** The first of each name, in order: `['山田花子', 'Hanako Yamada', '佐藤']` is two people. */
export function uniqueNames(kind: FollowKind, names: readonly string[]): string[] {
  const seen = new Set<string>();
  return names.filter((name) => {
    const key = nameKey(kind, name);
    return !seen.has(key) && seen.add(key);
  });
}
