import { dialogueShare } from '@jfox/subtitle-core';
import { namesOf } from '../../data/names';
import type { Episode, PlayableRef, Stream, SubtitleSummary, TitleDetail, TitleSummary } from '../../data/types';
import { RESUME_MIN_MS, getProgress, type Progress, type UserState } from '../../state/userStore';
import { chooseUnit } from '../player/logic';

/*
 * What the title page works out from the data, kept apart from the
 * components so that it can be tested: which unit the page plays, what the
 * band says in figures, and how a stream's alignment reads.
 */

/** The unit the page's primary action plays: the film, or one episode of a series. */
export interface PlayTarget {
  readonly ref: PlayableRef;
  /** `null` for a film. */
  readonly episode: Episode | null;
  readonly subtitles: SubtitleSummary | null;
  /** Length the band and the position are drawn against, ms; `null` when nothing says how long it is. */
  readonly durationMs: number | null;
  readonly progress: Progress | null;
  /** Where playback continues, ms; `null`: from the start. */
  readonly resumeMs: number | null;
  /** Watched to the end and not started again. */
  readonly watched: boolean;
}

/**
 * The unit the page plays. For a series the episode is the one the player
 * opens without being told which (`chooseUnit`, the one rule for both): the
 * one last played, the one after it once it is finished, else the first.
 */
export function pickTarget(title: TitleDetail, state: UserState): PlayTarget {
  const unit = chooseUnit(title, null, state);
  const episode = unit.kind === 'episode' ? unit.episode : null;
  const ref: PlayableRef = { titleId: title.id, episodeId: episode?.id ?? null };
  const subtitles = episode ? episode.subtitles : title.subtitles;
  const progress = getProgress(state, ref);
  const minutes = episode ? episode.runtimeMinutes : title.runtimeMinutes;
  const durationMs = subtitles?.durationMs ?? (minutes !== null ? minutes * 60_000 : (progress?.durationMs ?? null));
  // The play link carries no time: the player goes on from the progress only while it remembers positions.
  const resumable =
    state.preferences.rememberPosition &&
    progress !== null &&
    !progress.completed &&
    progress.positionMs >= RESUME_MIN_MS;
  return {
    ref,
    episode,
    subtitles,
    durationMs,
    progress,
    resumeMs: resumable ? progress.positionMs : null,
    watched: progress?.completed === true,
  };
}

/** The band in two figures: the share of the runtime that is dialogue, and how many stretches of it there are. */
export interface BandFacts {
  /** Whole percent, 0..100. */
  readonly percent: number;
  readonly stretches: number;
}

export function bandFacts(subtitles: Pick<SubtitleSummary, 'band' | 'durationMs'> | null): BandFacts | null {
  if (!subtitles || subtitles.band.length === 0 || !(subtitles.durationMs > 0)) return null;
  return {
    percent: Math.round(dialogueShare(subtitles.band, subtitles.durationMs) * 100),
    stretches: subtitles.band.length,
  };
}

/** How the subtitles sit on one stream, as the page words it. */
export type AlignmentView =
  /** Nothing to align: the unit has no subtitles. */
  | { readonly kind: 'none' }
  /** A file the viewer imported: nothing has aligned it with any stream. */
  | { readonly kind: 'local' }
  /** The same cut as the subtitle master. */
  | { readonly kind: 'reference' }
  /** Shifted by an offset that was worked out automatically. */
  | { readonly kind: 'estimated'; readonly offsetMs: number }
  /** Shifted by the offset the viewer set in the player. */
  | { readonly kind: 'manual'; readonly offsetMs: number }
  /** Subtitles exist, but nothing is known about this stream. */
  | { readonly kind: 'unknown' };

export function alignmentOf(
  stream: Pick<Stream, 'alignment'>,
  manualOffsetMs: number | null,
  subtitles: Pick<SubtitleSummary, 'origin'> | null,
): AlignmentView {
  if (!subtitles) return { kind: 'none' };
  // An offset set by hand replaces the automatic one, and is the only thing that ever moves an imported file.
  if (manualOffsetMs !== null) return { kind: 'manual', offsetMs: manualOffsetMs };
  // The stream's alignment was worked out against the library's master, which an imported file is not.
  if (subtitles.origin === 'local') return { kind: 'local' };
  if (stream.alignment.state === 'reference') return { kind: 'reference' };
  if (stream.alignment.state === 'estimated') return { kind: 'estimated', offsetMs: stream.alignment.offsetMs };
  return { kind: 'unknown' };
}

/**
 * How a stream's cut differs from the subtitle master, ms: positive when it
 * has extra lead-in (片头多 2.4 秒), negative when it starts later into the
 * film; `null` when it is the same cut, nothing is known, or there is no
 * master to compare with (no subtitles, or only an imported file).
 */
export function leadInDifference(
  stream: Pick<Stream, 'alignment'>,
  subtitles: Pick<SubtitleSummary, 'origin'> | null,
): number | null {
  if (subtitles?.origin !== 'library') return null;
  const { state, offsetMs } = stream.alignment;
  return state === 'estimated' && Math.abs(offsetMs) >= 100 ? offsetMs : null;
}

/** The stream to start with: the one used last time if it is still offered, else the first (the best). */
export function pickStream(streams: readonly Stream[], lastStreamId: string | null | undefined): Stream | null {
  return streams.find((stream) => stream.id === lastStreamId) ?? streams[0] ?? null;
}

/** Whether anything is known of who made a title and what it is about. */
export function hasCredits(title: TitleDetail): boolean {
  return (
    title.cast.length > 0 ||
    title.series !== null ||
    title.studio !== null ||
    title.director !== null ||
    title.genres.length > 0
  );
}

/** Every known way to write the names in a title's credits. With more of them other titles are similar. */
export function creditNames(title: TitleDetail): (readonly string[])[] {
  return [
    ...title.cast.map((name) => namesOf('person', name)),
    ...title.genres.map((name) => namesOf('genre', name)),
    ...(['series', 'studio', 'director'] as const).flatMap((kind) => {
      const name = title[kind];
      return name === null ? [] : [namesOf(kind, name)];
    }),
  ];
}

/** Whether a title has anything in its facts list at all (the sparse title has none). */
export function hasFacts(title: TitleDetail): boolean {
  return hasCredits(title) || title.releaseDate !== null || title.runtimeMinutes !== null;
}

/** How much room a name takes: one line even on a phone, a line or two of large type, a few lines, more than that. */
export type NameLength = 'line' | 'short' | 'long' | 'endless';

/** Sources give names of 5 characters and of 400. A CJK character is as wide as two others. */
export function nameLength(name: string): NameLength {
  let width = 0;
  for (const char of name) width += char > '\u2e7f' ? 2 : 1;
  return width <= 28 ? 'line' : width <= 68 ? 'short' : width <= 140 ? 'long' : 'endless';
}

/** The other language's name of a title, shown under the one in the interface language; `null` when there is one name only. */
export function originalName(title: Pick<TitleSummary, 'name'>, shown: string): string | null {
  const original = title.name.ja ?? null;
  return original !== null && original !== shown ? original : null;
}

const LATIN = /[A-Za-z0-9]/;

/**
 * An episode's label ready to stand inside a Chinese phrase: one that starts
 * or ends in Latin letters or digits (`OVA 1`) gets the space Chinese
 * typography puts there; `第 3 集` is left as it is.
 */
export function inPhrase(label: string, position: 'start' | 'end'): string {
  if (label === '') return label;
  if (position === 'end') return LATIN.test(label[0]!) ? ` ${label}` : label;
  return LATIN.test(label[label.length - 1]!) ? `${label} ` : label;
}

/** Fewer than four recommendations use compact rows, as on Home. */
export const SHELF_FROM = 4;

/** How far a finger has to travel sideways to turn to another still, px. */
const SWIPE_MIN_PX = 48;

/** What a finished touch drag asks of the still viewer: -1 the one before, 1 the next, 0 nothing. */
export function swipeStep(dx: number, dy: number): -1 | 0 | 1 {
  if (Math.abs(dx) < SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}
