import { foldName, genreWords } from '@jfox/names';
import { nameKey, namesOf, sameName, uniqueNames } from '../../data/names';
import type { FollowKind } from '../../data/types';
import { followLabel } from '../../i18n/content';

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
  const keysOf = (names: readonly string[]) => new Set(names.map((name) => nameKey(type, name)));
  const chosen = keysOf(selected);
  const answers = keysOf(found);
  const wanted = foldName(type, term);
  const fits = ({ value, label }: Choice) => {
    if (!term || answers.has(nameKey(type, value))) return true;
    const names = [label, ...namesOf(type, value), ...(type === 'genre' ? genreWords(value) : [])];
    // Marks alone fold to nothing: they are looked for as typed.
    return names.some((name) => (wanted ? foldName(type, name).includes(wanted) : name.includes(term)));
  };

  const labels = new Set<string>();
  const choices = uniqueNames(type, [...selected, ...options, ...found])
    .map((value): Choice => ({
      value,
      label: followLabel(type, value),
      chosen: chosen.has(nameKey(type, value)),
    }))
    .filter(fits)
    // Two genres may be one word in a language: the first stands for both, unless the other is chosen.
    .filter((choice) => (labels.has(choice.label) ? choice.chosen : labels.add(choice.label)));
  // Somebody may be known to a source before the catalogue has seen them.
  if (type !== 'genre' && term && !choices.some(({ value }) => sameName(type, value, term))) {
    choices.push({ value: term, label: followLabel(type, term), chosen: false });
  }
  return choices;
}
