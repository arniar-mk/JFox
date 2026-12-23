import { foldTyped } from '@jfox/names';
import { getLocale } from '../../i18n';
import type { TitleRecord } from '../fixtures/catalog';
import type { FollowKind } from '../types';
import type { MockContext } from './context';

/*
 * What the mock does with names the backend's way: it compares them by who
 * or what they are (`MockContext.names`), and a list has each of them once,
 * by the name for the language of the interface.
 */

/** What a title says in the field for one kind of names. */
export function namesIn(record: TitleRecord, kind: FollowKind): readonly string[] {
  if (kind === 'person') return record.cast;
  if (kind === 'genre') return record.genres;
  const name = record[kind];
  return name === null ? [] : [name];
}

/** Whether a title has somebody or something, by whichever of its names. */
export function hasName(ctx: MockContext, record: TitleRecord, kind: FollowKind, name: string): boolean {
  const { key } = ctx.names();
  const wanted = key(kind, name);
  return namesIn(record, kind).some((other) => key(kind, other) === wanted);
}

export interface Listed {
  readonly name: string;
  /** Titles that have it, by whichever of its names. */
  readonly titles: number;
}

/** Everybody (every studio, series, director, genre) these titles name, each once. */
export function namesOfAll(ctx: MockContext, records: readonly TitleRecord[], kind: FollowKind): Listed[] {
  const { key, shown } = ctx.names();
  const listed = new Map<string, Listed>();
  for (const record of records) {
    // A cast may have one person under two names.
    for (const [at, name] of new Map(namesIn(record, kind).map((name) => [key(kind, name), name]))) {
      const known = listed.get(at);
      // A genre keeps the title's word for it: in some languages two of them share one.
      const first = known?.name ?? (kind === 'genre' ? name : shown(kind, name, getLocale()));
      listed.set(at, { name: first, titles: (known?.titles ?? 0) + 1 });
    }
  }
  return [...listed.values()];
}

/** Tells whether somebody or something has the typed text in any of its names. */
export function named(ctx: MockContext, kind: FollowKind, typed: string): (name: string) => boolean {
  const text = typed.trim().toLowerCase();
  const folded = foldTyped(kind, typed);
  return (name) =>
    ctx
      .names()
      .names(kind, name)
      .some(
        (known) => known.toLowerCase().includes(text) || (folded !== '' && foldTyped(kind, known).includes(folded)),
      );
}
