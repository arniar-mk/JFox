import { ApiError, type Api } from '../../data/api';
import { encodeTokens } from '../../data/filters';
import {
  isEpisodic,
  playableKey,
  type ContentKind,
  type Episode,
  type FollowTarget,
  type PlayableRef,
  type TitleSummary,
} from '../../data/types';
import { href } from '../../lib/routes';
import type { Progress } from '../../state/userStore';
import type { Found } from '../find/request';

/*
 * What the Library reads besides the user store: the titles behind the ids
 * it keeps, and how much there is to watch of each follow. Everything here
 * goes through the `Api`; the functions without an `api` argument are pure.
 */

/** One line of 最近看过: a title, with the unit of it that was played last. */
export interface HistoryEntry {
  readonly titleId: string;
  /** The film, or the episode played most recently. */
  readonly latest: Progress;
  /** Every unit of the title in the history, most recent first. Removing the line removes them all. */
  readonly units: readonly Progress[];
}

/**
 * History by title. A film is one unit and one line; an episodic title would
 * otherwise fill the list with its episodes, so it gets one line that speaks
 * for the episode watched last. Order: by each title's most recent unit, as
 * the history itself is ordered.
 */
export function groupHistory(history: readonly Progress[]): HistoryEntry[] {
  const byTitle = new Map<string, Progress[]>();
  for (const unit of history) {
    const units = byTitle.get(unit.titleId);
    if (units) units.push(unit);
    else byTitle.set(unit.titleId, [unit]);
  }
  return [...byTitle].map(([titleId, units]) => ({ titleId, latest: units[0]!, units }));
}

/** The playable units of a history line, for `removeFromHistory`. */
export function unitsOf(entry: HistoryEntry): PlayableRef[] {
  return entry.units.map((unit) => ({ titleId: unit.titleId, episodeId: unit.episodeId }));
}

/** A unit of a removed history line and the place it had in the store's `history`, for "undo". */
export interface HistoryPlace {
  readonly unit: Progress;
  readonly index: number;
}

/**
 * Where each unit of a line sits in the store's `history` (its keys, most
 * recent first), in the order of those places. Put back one by one in this
 * order with `restoreHistory(unit, index)`, every unit lands where it was.
 */
export function placesOf(history: readonly string[], entry: HistoryEntry): HistoryPlace[] {
  return entry.units
    .map((unit) => ({ unit, index: history.indexOf(playableKey(unit)) }))
    .filter((place) => place.index >= 0)
    .sort((a, b) => a.index - b.index);
}

/**
 * Where the play button of a history line leads: on from where it stopped
 * (the player keeps the position; the link carries none, so it plays), or
 * from the start once finished.
 */
export function resumeHref(progress: Progress): string {
  if (progress.completed) return restartHref(progress);
  return href.play(progress.titleId, { episode: progress.episodeId });
}

/** The same unit from its first second, playing. */
export function restartHref(progress: Progress): string {
  return href.play(progress.titleId, { from: 'start', episode: progress.episodeId });
}

/**
 * A title the catalogue no longer knows (a source went away) is still in the
 * user's lists. It is shown as a bare card, so that it can be seen and removed.
 */
export function unknownTitle(id: string, kind: ContentKind): TitleSummary {
  return {
    id,
    kind,
    code: null,
    name: {},
    cast: [],
    series: null,
    releaseDate: null,
    runtimeMinutes: null,
    cover: { palette: null, imageUrl: null },
    subtitles: null,
    episodeCount: null,
    coverage: null,
  };
}

/** A follow opens Find filtered by it: the follow kinds are filter token types. */
export function followHref(follow: Pick<FollowTarget, 'kind' | 'name'>): string {
  return href.find(undefined, encodeTokens([{ type: follow.kind, value: follow.name }]));
}

/** `values` plus whatever of `more` is not in it yet; the same array when nothing is new. */
export function union(values: readonly string[], more: readonly string[]): readonly string[] {
  const known = new Set(values);
  const added = more.filter((value) => !known.has(value) && known.add(value));
  return added.length > 0 ? [...values, ...added] : values;
}

export interface LibraryTitles {
  /**
   * By the id asked for: the title's own, or one it has left behind (see
   * `moved`). An id the catalogue does not know is absent.
   */
  readonly titles: ReadonlyMap<string, TitleSummary>;
  /** Episodes of the episodic titles that were asked for with theirs, by title id. */
  readonly episodes: ReadonlyMap<string, readonly Episode[]>;
  /**
   * Ids kept under one the title has since left behind (a code as typed, an
   * id superseded once a source stated its code), and the title's own id:
   * the profile follows it there (`UserStore.rekeyTitle`).
   */
  readonly moved: ReadonlyMap<string, string>;
}

/**
 * The titles behind the ids the user keeps. `withEpisodes` names those whose
 * history is about an episode: for them the full record is read as well.
 * Summaries come back under the title's own id; an id asked for that is not
 * among them is asked about on its own, which says whether the title is
 * known under another id now (or not at all).
 */
export async function loadLibraryTitles(
  api: Api,
  ids: readonly string[],
  withEpisodes: readonly string[],
): Promise<LibraryTitles> {
  const titles = new Map<string, TitleSummary>(
    (ids.length > 0 ? await api.getTitles(ids) : []).map((title) => [title.id, title]),
  );
  const moved = new Map<string, string>();
  const missing = ids.filter((id) => !titles.has(id));
  // One that cannot be read now is drawn as unknown: the rest of the library still loads.
  const found = await Promise.all(missing.map((id) => api.getTitle(id).catch(() => null)));
  missing.forEach((id, index) => {
    const title = found[index];
    if (!title) return;
    titles.set(id, title);
    if (title.id !== id) moved.set(id, title.id);
  });
  const episodic = withEpisodes.filter((id) => {
    const title = titles.get(id);
    return title !== undefined && isEpisodic(title);
  });
  const details = await Promise.all(episodic.map((id) => api.getTitle(id)));
  const episodes = new Map<string, readonly Episode[]>();
  for (const detail of details) if (detail) episodes.set(detail.id, detail.episodes);
  return { titles, episodes, moved };
}

/** What the line of a follow shows besides its name. */
export interface FollowFacts {
  readonly follow: FollowTarget;
  /** How many titles there are of it, as far as the sources were read. */
  readonly found: Found;
  /** The newest of its titles that has cover art, whose cover stands for it; `null` when none has. */
  readonly face: TitleSummary | null;
}

/** How many of a follow's newest titles are looked through for one with cover art. */
const FACE_CANDIDATES = 8;

/** Whether a title has cover art of its own: a palette or an image, not the dim stand-in made from its id. */
export function hasCoverArt(title: TitleSummary): boolean {
  return title.cover.palette !== null || title.cover.imageUrl !== null;
}

/** A follow, with every way to write its name: with more of them there may be more titles of it. */
export type NamedFollow = FollowTarget & { readonly names: readonly string[] };

/**
 * Reads how many titles there are of each follow, and the newest with a
 * cover. Asked once more, it reads only the follows that are new to it or
 * have another name since. One that cannot be read is left out: the line then
 * shows the name and its monogram alone.
 */
export function followFactsReader(
  api: Api,
  kind: ContentKind,
): (follows: readonly NamedFollow[]) => Promise<readonly FollowFacts[]> {
  const known = new Map<string, Promise<FollowFacts>>();
  const read = async (follow: NamedFollow): Promise<FollowFacts> => {
    const found = await api.searchTitles({
      tokens: [{ type: follow.kind, value: follow.name }],
      kind: follow.contentKind ?? kind,
      sort: 'newest',
      limit: FACE_CANDIDATES,
    });
    if (found.total === 0 && found.unanswered) throw new ApiError('unavailable');
    return { follow, found, face: found.titles.find(hasCoverArt) ?? null };
  };
  const factsOf = (follow: NamedFollow): Promise<FollowFacts | null> => {
    const key = JSON.stringify(follow);
    const facts = known.get(key) ?? read(follow);
    known.set(key, facts);
    return facts.catch(() => {
      known.delete(key);
      return null;
    });
  };
  return async (follows) => (await Promise.all(follows.map(factsOf))).filter((facts) => facts !== null);
}
