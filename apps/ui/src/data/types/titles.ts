import type { ContentKind, Interval, LanguageCode } from '@jfox/subtitle-core';

export type { ContentKind, LanguageCode };

/** Text in several languages. Any of them may be missing. */
export type LocalizedText = Readonly<Partial<Record<LanguageCode, string>>>;

/** Four colours for the generated cover: three soft light sources over a base. */
export type CoverPalette = readonly [string, string, string, string];

export interface CoverArt {
  /** Drives the generated cover and the backdrop. `null`: a quiet cover derived from the title id. */
  readonly palette: CoverPalette | null;
  /** A real image, when a metadata source provides one. */
  readonly imageUrl: string | null;
}

/** What the subtitle library holds for one playable unit. */
export interface SubtitleSummary {
  readonly languages: readonly LanguageCode[];
  readonly revision: number;
  /** `library`: produced centrally and synced. `local`: a file the user imported on this device (revision 0). */
  readonly origin: 'library' | 'local';
  /** ISO timestamp of this revision; `null` when unknown. */
  readonly updatedAt: string | null;
  /** Duration of the subtitle master, ms. The band is drawn against it. */
  readonly durationMs: number;
  /** The dialogue band. */
  readonly band: readonly Interval[];
}

/** For an episodic work: which of its episodes have subtitles. */
export interface SubtitleCoverage {
  readonly total: number;
  readonly withSubtitles: number;
  /** One entry per episode, in order: whether it has subtitles. Drawn as a segmented strip. */
  readonly available: readonly boolean[];
}

/** Enough of a title to name it in a sentence or link to it. */
export interface TitleRef {
  readonly id: string;
  readonly code: string | null;
  readonly name: LocalizedText;
}

/**
 * A catalogue entry as lists and cards need it. Everything except `id`,
 * `kind` and `cover` may be absent: a title can have no catalogue code, no
 * metadata and no subtitles, and must still render.
 */
export interface TitleSummary {
  /** Stable and opaque. Used in routes and as the key of user state. */
  readonly id: string;
  readonly kind: ContentKind;
  /** Catalogue code shown to the user. Not every work has one. */
  readonly code: string | null;
  readonly name: LocalizedText;
  readonly cast: readonly string[];
  readonly series: string | null;
  /** ISO date, `YYYY-MM-DD`. */
  readonly releaseDate: string | null;
  /** Of a film. `null` for episodic works (each episode has its own) and when unknown. */
  readonly runtimeMinutes: number | null;
  readonly cover: CoverArt;
  /**
   * Subtitles of a film. Always `null` for an episodic work: its episodes
   * carry their own, and `coverage` says how many do.
   */
  readonly subtitles: SubtitleSummary | null;
  /** Number of episodes for episodic works; `null` for a film. */
  readonly episodeCount: number | null;
  /** Episodic works only; `null` for a film. */
  readonly coverage: SubtitleCoverage | null;
  /** Source-declared release editions (e.g. `中字`, `无码`, `无码流出`, `英字`), omitted when none. */
  readonly editions?: readonly string[];
}

export interface Episode {
  /** Unique within its title. */
  readonly id: string;
  /** `null` when the work is not split into seasons. */
  readonly season: number | null;
  /** Number within the season; `null` for specials. */
  readonly number: number | null;
  /** Shown instead of a number, for specials: `OVA`, `SP`, `12.5`. */
  readonly label: string | null;
  readonly name: LocalizedText | null;
  /** ISO date, `YYYY-MM-DD`. */
  readonly releaseDate: string | null;
  readonly runtimeMinutes: number | null;
  readonly subtitles: SubtitleSummary | null;
}

export interface TitleDetail extends TitleSummary {
  readonly studio: string | null;
  readonly director: string | null;
  readonly genres: readonly string[];
  /** Official stills from a metadata source. */
  readonly stills: readonly CoverArt[];
  /** Empty for a film. In viewing order. */
  readonly episodes: readonly Episode[];
  readonly similar: readonly Recommendation[];
  /** True when more similar titles can be loaded beyond the initial shelf. */
  readonly hasMoreSimilar?: boolean;
}

/** What `getTitle` takes besides the id. */
export interface TitleRequest {
  /** Title ids the user hid (`UserSignals.hidden`): left out of `similar`. */
  readonly hidden?: readonly string[];
}

/** One thing that can be played: a film, or an episode of an episodic title. */
export interface PlayableRef {
  readonly titleId: string;
  readonly episodeId?: string | null;
}

/** Key of a playable unit in user state and caches. */
export function playableKey(ref: PlayableRef): string {
  return ref.episodeId ? `${ref.titleId}#${ref.episodeId}` : ref.titleId;
}

/** Whether anything of the title can be watched with subtitles: the film, or at least one episode. */
export function hasSubtitles(title: Pick<TitleSummary, 'subtitles' | 'coverage'>): boolean {
  return title.subtitles !== null || (title.coverage !== null && title.coverage.withSubtitles > 0);
}

export function isEpisodic(title: Pick<TitleSummary, 'episodeCount'>): boolean {
  return title.episodeCount !== null;
}

/** The short reference to a title, for reasons and links. */
export function toTitleRef(title: Pick<TitleSummary, 'id' | 'code' | 'name'>): TitleRef {
  return { id: title.id, code: title.code, name: title.name };
}

/** The title of the user's own that a recommendation rests on. */
export interface ReasonSource {
  readonly ref: TitleRef;
  /** `favourite`: the user saved it. `finished`: watched to the end. */
  readonly signal: 'favourite' | 'finished';
}

/**
 * Why a title is recommended. Structured so every language can phrase it.
 * The `same…` kinds without a `source` compare two titles (similar titles on
 * a title page); with one, they say which title of the user's own they
 * share it with (Home).
 */
export type RecommendationReason =
  | { readonly kind: 'followedPerson'; readonly name: string }
  | { readonly kind: 'followedSeries'; readonly name: string }
  | { readonly kind: 'sameSeriesAsFavourite'; readonly ref: TitleRef; readonly series: string }
  | { readonly kind: 'sameSeriesAndDirectorAsWatched'; readonly ref: TitleRef }
  | { readonly kind: 'sharedGenres'; readonly ref: TitleRef; readonly genres: readonly string[] }
  | { readonly kind: 'sameSeries'; readonly series: string; readonly source?: ReasonSource }
  | { readonly kind: 'sameCast'; readonly name: string; readonly source?: ReasonSource }
  | { readonly kind: 'sameDirector'; readonly name: string; readonly source?: ReasonSource }
  | { readonly kind: 'sameStudio'; readonly name: string; readonly source?: ReasonSource }
  /** Genres two titles share, the rarest first. */
  | { readonly kind: 'sameGenres'; readonly genres: readonly string[] }
  | { readonly kind: 'followedStudio'; readonly name: string }
  | { readonly kind: 'followedDirector'; readonly name: string }
  | { readonly kind: 'followedGenre'; readonly name: string }
  /** A filler for a viewer the feed knows little about: a title of the weekly chart. */
  | { readonly kind: 'popular'; readonly rank: number }
  /** Upstream source-native related title. */
  | { readonly kind: 'related' };

export interface Recommendation {
  readonly title: TitleSummary;
  readonly reason: RecommendationReason;
}

export interface SimilarTitlesPage {
  readonly items: readonly Recommendation[];
  readonly hasMore: boolean;
  readonly nextCursor?: string;
}
