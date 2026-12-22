import { genreLabel } from '@jfox/names';
import type { FollowKind, NameGroup } from '../types';
import type { TitleRecord } from './catalog';

/** Other names the sources have for some of the people and things in the fixtures (`MockApiOptions.names`). */
export const NAME_GROUPS: readonly NameGroup[] = [
  { kind: 'person', names: ['演员甲', 'Hanako Yamada', '山田はな'] },
  { kind: 'series', names: ['夜话系列', 'Night Talk'] },
  { kind: 'director', names: ['导演乙', 'Taro Yamada'] },
  { kind: 'studio', names: ['片商一', 'Studio One'] },
];

/** What a source with English pages calls it, as far as `NAME_GROUPS` knows. */
const inEnglish = (kind: FollowKind, name: string): string =>
  NAME_GROUPS.find((group) => group.kind === kind && group.names.includes(name))?.names[1] ?? name;

/** The title as a source with English pages lists it: the same people and things under their other names. */
export function underEnglishNames(record: TitleRecord): TitleRecord {
  return {
    ...record,
    cast: record.cast.map((name) => inEnglish('person', name)),
    series: record.series && inEnglish('series', record.series),
    director: record.director && inEnglish('director', record.director),
    studio: record.studio && inEnglish('studio', record.studio),
    genres: record.genres.map((genre) => genreLabel(genre, 'en') ?? genre),
  };
}
