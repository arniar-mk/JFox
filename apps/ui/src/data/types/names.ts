import type { FollowKind } from './feed';

/**
 * Names the sources use for one person, series, director, studio or genre:
 * somebody listed as 山田花子 on one page and as Hanako Yamada on another.
 */
export interface NameGroup {
  readonly kind: FollowKind;
  /** Two or more, as written, each once; those a source gives as the main name first. */
  readonly names: readonly string[];
}

/** What the catalogue knows about which names belong together. The same in every language. */
export interface KnownNames {
  /** Grows whenever a group changes. */
  readonly revision: number;
  /** A name in no group is known by its spelling alone. */
  readonly groups: readonly NameGroup[];
}
