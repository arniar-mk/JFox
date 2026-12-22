/** What a name can be the name of. */
export type NameKind = 'person' | 'series' | 'director' | 'studio' | 'genre';

/** Names that are known to belong to one person, series, director, studio or genre. */
export interface NameGroup {
  readonly kind: NameKind;
  /** As written, each once. Between two that read equally well, the one named first is shown. */
  readonly names: readonly string[];
}
