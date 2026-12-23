import { foldTyped, genreWords } from '@jfox/names';
import { nameKey, namesOf, namesVersion } from '../../data/names';
import type { FollowKind } from '../../data/types';
import { getLocale } from '../../i18n';
import { followLabel } from '../../i18n/content';
import { firstOfEach } from '../../lib/unique';

/** One thing a filter of Find can be set to. */
export interface Choice {
  /** A name of it, as its filter token keeps it. */
  readonly value: string;
  /** The name shown. */
  readonly label: string;
  readonly chosen: boolean;
}

interface ValueLists {
  /** What the catalogue has. */
  readonly options: readonly string[];
  /** What is chosen, first in the list. */
  readonly selected?: readonly string[];
  /** What the sources found for the words typed, by whatever name. */
  readonly found?: readonly string[];
}

/** One thing on a list, with all that does not depend on the words typed. */
interface Entry {
  readonly value: string;
  readonly key: string;
  readonly label: string;
  /** All it is called: as written, and as compared with the words typed. */
  readonly names: readonly string[];
  readonly folded: readonly string[];
}

function entryOf(type: FollowKind, value: string): Entry {
  const label = followLabel(type, value);
  const names = [...new Set([label, ...namesOf(type, value), ...(type === 'genre' ? genreWords(value) : [])])];
  return { value, key: nameKey(type, value), label, names, folded: names.map((name) => foldTyped(type, name)) };
}

/** The entries of each list: there may be thousands, and they are asked for at every key. */
const kept = new WeakMap<readonly string[], { readonly of: string; readonly entries: readonly Entry[] }>();

/** Each thing on a list once, worked out again only when names become known or the language changes. */
function entriesOf(type: FollowKind, list: readonly string[]): readonly Entry[] {
  const of = `${type}:${namesVersion()}:${getLocale()}`;
  const known = kept.get(list);
  if (known?.of === of) return known.entries;
  const entries = firstOfEach(
    list.map((value) => entryOf(type, value)),
    ({ key }) => key,
  );
  kept.set(list, { of, entries });
  return entries;
}

/**
 * What a filter offers for the words typed into it (all it has, without any):
 * each thing once, though the catalogue or the filter may have it under
 * another name, and found by any of its names, not only the one shown.
 */
export function valueChoices(
  type: FollowKind,
  { options, selected = [], found = [] }: ValueLists,
  term = '',
): Choice[] {
  const keysOf = (list: readonly string[]) => new Set(entriesOf(type, list).map(({ key }) => key));
  const chosen = keysOf(selected);
  const answers = keysOf(found);
  const wanted = foldTyped(type, term);
  // Marks alone fold to nothing: they are looked for as typed.
  const has = ({ names, folded }: Entry) =>
    wanted ? folded.some((name) => name.includes(wanted)) : names.some((name) => name.includes(term));

  const all = [selected, options, found].flatMap((list) => entriesOf(type, list));
  const entries = firstOfEach(all, ({ key }) => key).filter((entry) => !term || answers.has(entry.key) || has(entry));
  const choices = entries.map(({ value, key, label }): Choice => ({ value, label, chosen: chosen.has(key) }));
  // Somebody may be known to a source before the catalogue has seen them.
  const typed = nameKey(type, term);
  if (type !== 'genre' && term && !entries.some(({ key }) => key === typed)) {
    choices.push({ value: term, label: followLabel(type, term), chosen: false });
  }
  return choices;
}
