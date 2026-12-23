import {
  hasFlag,
  toMediaTime,
  toSubtitleTime,
  type Cue,
  type CueIndex,
  type Interval,
  type LanguageCode,
  type PairingSummary,
} from '@jfox/subtitle-core';
import type { ApiError } from '../../data/api';
import type { Episode, Stream, TitleDetail } from '../../data/types';
import { needsVerification } from '../../lib/apiErrors';
import type { MediaErrorCode } from '../../state/mediaClock';
import { RESUME_MIN_MS, type Progress, type SubtitleMode, type UserState } from '../../state/userStore';

/*
 * The player's decisions, as pure functions: which subtitle lines a mode
 * shows, what an offset step does, where "previous line" lands, which
 * stream and which episode to play. No DOM, no React: tested in
 * logic.test.ts.
 */

/** One press of the offset stepper, and of `[` and `]`. */
export const OFFSET_STEP_MS = 500;
/** Further than this a subtitle file belongs to another cut: the stepper stops. */
export const OFFSET_LIMIT_MS = 600_000;
/** Left and right arrow, and the buttons beside play. */
export const SEEK_STEP_MS = 10_000;
/** Up and down arrow. */
export const VOLUME_STEP = 0.05;
/** Pressing "previous line" this soon (real time, while playing) after a line began goes to the line before it. */
export const PREVIOUS_LINE_GRACE_MS = 1000;
/** The playhead this near a line's start (subtitle ms) stands at it: "previous line" then goes to the line before. */
export const AT_LINE_START_MS = 100;
/** A line named in an address is written to a tenth of a second: a cue starting this near is the one meant. */
export const LINE_TOLERANCE_MS = 100;
/** A simulated stream whose length nobody reports still needs one to run against. */
export const NOMINAL_DURATION_MS = 90 * 60_000;

/* ------------------------------------------------------------------ modes */

export interface ModeOption {
  /** `zh+ja`, `zh`, `off`: stable, usable as a radio value. */
  readonly id: string;
  readonly mode: SubtitleMode;
  /** False when the subtitles at hand lack a language the mode needs. */
  readonly available: boolean;
}

export const MODE_OFF: SubtitleMode = { primary: null, secondary: null };

export function modeId(mode: SubtitleMode): string {
  if (mode.primary === null) return 'off';
  return mode.secondary ? `${mode.primary}+${mode.secondary}` : mode.primary;
}

const STANDARD_LANGUAGES: readonly LanguageCode[] = ['zh', 'en', 'ja'];

/**
 * The modes on offer, in the order of the control: the bilingual pair, each
 * language on its own, off. `standard` (catalogue titles): always the five
 * of the product (中日, 中文, English, 日本語, 关), those a package cannot
 * serve marked unavailable. Otherwise (the user's own files): only what the
 * files hold, the pair being the two languages in the order given.
 */
export function subtitleModes(languages: readonly LanguageCode[], standard: boolean): ModeOption[] {
  const has = (language: LanguageCode) => languages.includes(language);
  const singles = standard
    ? [...STANDARD_LANGUAGES, ...languages.filter((language) => !STANDARD_LANGUAGES.includes(language))]
    : [...new Set(languages)];
  const pair: readonly [LanguageCode, LanguageCode] | null = standard
    ? ['zh', 'ja']
    : singles.length >= 2
      ? [singles[0]!, singles[1]!]
      : null;
  const out: ModeOption[] = [];
  if (pair) {
    const mode = { primary: pair[0], secondary: pair[1] };
    out.push({ id: modeId(mode), mode, available: has(pair[0]) && has(pair[1]) });
  }
  for (const language of singles) {
    out.push({ id: language, mode: { primary: language, secondary: null }, available: has(language) });
  }
  out.push({ id: 'off', mode: MODE_OFF, available: true });
  return out;
}

/**
 * The mode in effect: the viewer's preference, as far as these subtitles can
 * serve it. A missing primary language falls back to the first one present;
 * a missing secondary one is dropped. The preference itself is not touched.
 */
export function resolveMode(preferred: SubtitleMode, languages: readonly LanguageCode[]): SubtitleMode {
  if (preferred.primary === null || languages.length === 0) return MODE_OFF;
  const primary = languages.includes(preferred.primary) ? preferred.primary : languages[0]!;
  const secondary =
    preferred.secondary !== null && preferred.secondary !== primary && languages.includes(preferred.secondary)
      ? preferred.secondary
      : null;
  return { primary, secondary };
}

export interface ShownLine {
  readonly language: LanguageCode;
  readonly text: string;
}

export interface ShownCue {
  /** The speech could not be made out: say so, show no text. */
  readonly unclear: boolean;
  /** The larger line, below. */
  readonly primary: ShownLine | null;
  /** The smaller line, above. */
  readonly secondary: ShownLine | null;
}

/** What a cue shows in a mode, or `null` for nothing (off, or the cue has none of the mode's languages). */
export function shownCue(cue: Cue | undefined, mode: SubtitleMode): ShownCue | null {
  if (!cue || mode.primary === null) return null;
  if (hasFlag(cue, 'unclear')) return { unclear: true, primary: null, secondary: null };
  const pick = (language: LanguageCode | null): ShownLine | null => {
    const text = language === null ? undefined : cue.text[language];
    return language !== null && text ? { language, text } : null;
  };
  const primary = pick(mode.primary);
  const secondary = pick(mode.secondary);
  return primary || secondary ? { unclear: false, primary, secondary } : null;
}

/** A line for a player that draws the subtitles itself: seconds of the video, and plain text. */
export interface TimedText {
  readonly startS: number;
  readonly endS: number;
  readonly text: string;
}

/** The subtitles as such a player wants them: moved onto the stream, the secondary language above the primary one. */
export function timedTexts(
  cues: readonly Cue[],
  mode: SubtitleMode,
  offsetMs: number,
  unclear: string,
): readonly TimedText[] {
  return cues.flatMap((cue) => {
    const shown = shownCue(cue, mode);
    const endMs = toMediaTime(cue.end, offsetMs);
    if (!shown || endMs <= 0) return [];
    const text = shown.unclear
      ? unclear
      : [shown.secondary, shown.primary].flatMap((line) => (line ? [line.text] : [])).join('\n');
    return [{ startS: Math.max(0, toMediaTime(cue.start, offsetMs)) / 1000, endS: endMs / 1000, text }];
  });
}

/**
 * Every cue being spoken at a time on the subtitle timeline, in the order
 * they began: two speakers at once, or a sign over dialogue. Empty in a gap.
 */
export function activeCues(index: CueIndex, subtitleTimeMs: number): readonly number[] {
  if (!Number.isFinite(subtitleTimeMs)) return [];
  return index.range(subtitleTimeMs, subtitleTimeMs + 1);
}

/** Languages of a line in the list, main line first: the mode's, or the first two at hand while subtitles are off. */
export function listLanguages(mode: SubtitleMode, languages: readonly LanguageCode[]): LanguageCode[] {
  if (mode.primary === null) return languages.slice(0, 2);
  return mode.secondary ? [mode.primary, mode.secondary] : [mode.primary];
}

/* ---------------------------------------------------------------- offsets */

const roundTenth = (ms: number) => Math.round(ms / 100) * 100;

/** The offset after one step earlier (-1) or later (+1), kept within the limit. */
export function stepOffset(totalMs: number, direction: 1 | -1): number {
  return clampOffset(totalMs + direction * OFFSET_STEP_MS);
}

export function clampOffset(ms: number): number {
  if (!Number.isFinite(ms)) return 0;
  return Math.min(OFFSET_LIMIT_MS, Math.max(-OFFSET_LIMIT_MS, roundTenth(ms)));
}

/**
 * What to remember after the viewer set the total offset: the total itself,
 * or `null` when it is the automatic value again (nothing manual is left).
 */
export function manualOffsetFor(totalMs: number, automaticMs: number): number | null {
  const total = clampOffset(totalMs);
  return total === roundTenth(automaticMs) ? null : total;
}

/**
 * The offset a stream takes over while the viewer has set none for it: the
 * one set for another stream of its source and edition. That is the same cut
 * in another quality; another source's, or edition's, may be another cut.
 * `setFor` tells what is kept for a stream itself.
 */
export function siblingOffset(
  stream: Stream,
  streams: readonly Stream[],
  setFor: (streamId: string) => number | null,
): number | null {
  for (const other of streams) {
    if (other.id === stream.id || other.sourceId !== stream.sourceId || other.edition !== stream.edition) continue;
    const offset = setFor(other.id);
    if (offset !== null) return offset;
  }
  return null;
}

/** The offset by hand a stream plays with, its own or a sibling's; `null` when that is none, or the automatic value. */
export function manualOffsetOf(
  stream: Stream,
  streams: readonly Stream[],
  setFor: (streamId: string) => number | null,
): number | null {
  const offset = setFor(stream.id) ?? siblingOffset(stream, streams, setFor);
  return offset === null ? null : manualOffsetFor(offset, stream.alignment.offsetMs);
}

/**
 * The band lies on the subtitle timeline, the seek bar on the stream's: the
 * band moves by the offset and is cut to the stream's length.
 */
export function shiftBand(band: readonly Interval[], offsetMs: number, durationMs: number): Interval[] {
  if (!(durationMs > 0)) return [];
  if (offsetMs === 0 && (band.length === 0 || band[band.length - 1]![1] <= durationMs)) return band as Interval[];
  const out: Interval[] = [];
  for (const [start, end] of band) {
    const from = Math.max(0, start + offsetMs);
    const to = Math.min(durationMs, end + offsetMs);
    if (to > from) out.push([from, to]);
  }
  return out;
}

/* ------------------------------------------------------------------ lines */

/**
 * Where "next line" (+1) or "previous line" (-1) lands on the media
 * timeline, or `null` when there is no such line. "Previous" restarts the
 * line under way (see `previousLine`); `justBegan` says that line began a
 * moment ago while playing, and then it goes to the one before.
 */
export function lineTarget(
  index: CueIndex,
  mediaTimeMs: number,
  offsetMs: number,
  direction: 1 | -1,
  justBegan = false,
): number | null {
  const at = toSubtitleTime(mediaTimeMs, offsetMs);
  const cue = direction > 0 ? index.next(at) : index.cues[previousLine(index, at, justBegan)];
  return cue ? Math.max(0, toMediaTime(cue.start, offsetMs)) : null;
}

/**
 * The line under way at a time of the subtitles: the last one that began at
 * or before it (spoken now, or the last one spoken in a gap). -1 before the
 * first line.
 */
export function lineUnderWay(index: CueIndex, subtitleTimeMs: number): number {
  if (index.length === 0 || Number.isNaN(subtitleTimeMs)) return -1;
  const next = index.nextIndex(subtitleTimeMs);
  return (next === -1 ? index.length : next) - 1;
}

/**
 * The line "previous line" goes to, by index, or -1. It restarts the line
 * under way, unless the playhead stands at that line's start or the line
 * `justBegan` (while playing, under a second ago in real time: the caller
 * measures that); then it goes to the line before.
 */
export function previousLine(index: CueIndex, subtitleTimeMs: number, justBegan = false): number {
  const current = lineUnderWay(index, subtitleTimeMs);
  if (current === -1) return -1;
  const atStart = subtitleTimeMs - index.cues[current]!.start < AT_LINE_START_MS;
  if (!atStart && !justBegan) return current;
  if (current > 0) return current - 1;
  // Nothing before the first line: restart it, unless that is where the playhead already is.
  return atStart ? -1 : current;
}

/**
 * The start of the line an address names (`line`, rounded to a tenth of a
 * second): the cue starting nearest it within the tolerance, so that playback
 * opens inside the line rather than a few ms before it. Else the time as given.
 */
export function lineStart(index: CueIndex, lineMs: number, toleranceMs = LINE_TOLERANCE_MS): number {
  let best = lineMs;
  let distance = Infinity;
  for (let i = index.nextIndex(lineMs - toleranceMs - 1); i !== -1 && i < index.length; i++) {
    const start = index.cues[i]!.start;
    if (start > lineMs + toleranceMs) break;
    if (Math.abs(start - lineMs) < distance) {
      best = start;
      distance = Math.abs(start - lineMs);
    }
  }
  return best;
}

/** The line being spoken, or else the last one that began: the row the list keeps in view. -1 before the first. */
export function followIndex(index: CueIndex, subtitleTimeMs: number): number {
  const current = index.indexAt(subtitleTimeMs);
  return current !== -1 ? current : index.previousIndex(subtitleTimeMs);
}

/**
 * The line under the pointer on the seek bar. A line is often narrower than
 * a pixel there, so one whose edge is within `reachPx` of the pointer counts.
 */
export function hoverCue(
  index: CueIndex,
  mediaTimeMs: number,
  offsetMs: number,
  durationMs: number,
  widthPx: number,
  reachPx = 3,
): Cue | undefined {
  const tolerance = widthPx > 0 && durationMs > 0 ? (durationMs / widthPx) * reachPx : 0;
  const found = index.nearestIndex(toSubtitleTime(mediaTimeMs, offsetMs), tolerance);
  return found === -1 ? undefined : index.cues[found];
}

/* ------------------------------------------------------- what is played */

/** The stream to play: the first of the wanted ids that is on offer, else the best one. */
export function pickStream(
  streams: readonly Stream[],
  wanted: ReadonlyArray<string | null | undefined> = [],
): Stream | null {
  for (const id of wanted) {
    const stream = id ? streams.find((candidate) => candidate.id === id) : undefined;
    if (stream) return stream;
  }
  return streams[0] ?? null;
}

/**
 * The stream that is the viewer's choice for a title: the one the address
 * asks for, else the one kept with the title. That one stays their choice
 * while its source does not offer it; what plays meanwhile is not.
 */
export function chosenStream(streams: readonly Stream[], asked: string | null, kept: string | null): string | null {
  return streams.some((stream) => stream.id === asked) ? asked : kept;
}

/**
 * The viewer's `own` stream (their choice, or the best), the one that plays
 * (`standIn` when the player has put that in its place), and the id kept
 * with the title: never the stand-in, so that the film opens in the viewer's
 * own again. `streams`: at least one.
 */
export function streamsInUse(
  streams: readonly Stream[],
  chosen: string | null,
  standIn: string | null,
): { own: Stream; stream: Stream; kept: string } {
  const own = pickStream(streams, [chosen])!;
  return { own, stream: pickStream(streams, [standIn, own.id])!, kept: chosen ?? own.id };
}

/**
 * The streams that may take over from one that fails, best first, a list for
 * each source: the one with the viewer's `own` stream, which heads it, then
 * the others, the source that is failing last. What has failed itself is
 * left out.
 */
export function standIns(
  streams: readonly Stream[],
  failing: Stream,
  own: Stream,
  hasFailed: (streamId: string) => boolean,
): Stream[][] {
  const rank = (stream: Stream) => (stream.id === own.id ? 0 : stream.sourceId !== failing.sourceId ? 1 : 2);
  const sources = new Map<string, Stream[]>();
  streams
    .filter((stream) => stream.playback && stream.id !== failing.id && !hasFailed(stream.id))
    .sort((a, b) => rank(a) - rank(b))
    .forEach((stream) => sources.set(stream.sourceId, [...(sources.get(stream.sourceId) ?? []), stream]));
  return [...sources.values()];
}

/** Why there is no picture, as the viewer is told: `network` is whatever kept the stream from arriving. */
export type Trouble = 'unsupported' | 'decode' | 'network' | 'verify';

/**
 * What is the matter with a stream, from what the player reports and what
 * its play address answers (`null`: it does answer). A media element calls
 * whatever it cannot open a format it cannot play, an error page and a dead
 * line included: it is the format only of a stream that arrives and has never
 * shown anything.
 */
export function troubleOf(code: MediaErrorCode, answer: ApiError | null, hasShown: boolean): Trouble {
  if (answer) return needsVerification(answer) ? 'verify' : 'network';
  return code === 'decode' || (code === 'unsupported' && !hasShown) ? code : 'network';
}

export type UnitChoice =
  { readonly kind: 'film' } | { readonly kind: 'episode'; readonly episode: Episode } | { readonly kind: 'missing' };

/**
 * What of a title the route plays. A film plays as itself. An episodic title
 * plays the episode named; without one, the episode last played (or, when
 * that one was finished, the one after it), else the first.
 */
export function chooseUnit(
  title: Pick<TitleDetail, 'id' | 'episodeCount' | 'episodes'>,
  wanted: string | null,
  state: Pick<UserState, 'history' | 'progress'>,
): UnitChoice {
  if (title.episodeCount === null) return { kind: 'film' };
  const { episodes } = title;
  if (wanted !== null) {
    const episode = episodes.find((candidate) => candidate.id === wanted);
    return episode ? { kind: 'episode', episode } : { kind: 'missing' };
  }
  if (episodes.length === 0) return { kind: 'missing' };
  for (const key of state.history) {
    const entry = state.progress[key];
    if (!entry || entry.titleId !== title.id || entry.episodeId === null) continue;
    const at = episodes.findIndex((candidate) => candidate.id === entry.episodeId);
    if (at === -1) continue;
    const next = entry.completed ? episodes[at + 1] : undefined;
    return { kind: 'episode', episode: next ?? episodes[at]! };
  }
  return { kind: 'episode', episode: episodes[0]! };
}

/** The episode after this one, in viewing order. */
export function episodeAfter(title: Pick<TitleDetail, 'episodes'>, episodeId: string | null): Episode | null {
  if (episodeId === null) return null;
  const at = title.episodes.findIndex((candidate) => candidate.id === episodeId);
  return at === -1 ? null : (title.episodes[at + 1] ?? null);
}

/** Where the address asks playback to start. */
export interface StartRequest {
  /** `t`: a time of the video, ms. */
  readonly startMs: number | null;
  /** `line`: a time of the subtitles (a line of dialogue), ms; turned into video time with the stream's offset. */
  readonly lineMs: number | null;
  /** `from=start` (从头播放): from the beginning, whatever progress there is, and playing. */
  readonly fromStart?: boolean;
}

/**
 * The address names a moment to start at, and then playback waits there,
 * paused: the viewer came to see that moment. `from=start` is not a moment
 * but a way of playing (从头播放), so it plays.
 */
export function asksForTime(request: StartRequest): boolean {
  return request.startMs !== null || request.lineMs !== null;
}

/**
 * Where playback starts, on the video's timeline: the line the link names
 * (moved by the stream's offset), else the time it names, else the beginning
 * when it says `from=start`, else where the viewer stopped when positions
 * are remembered, else the beginning.
 */
export function startPosition(
  request: StartRequest,
  offsetMs: number,
  progress: Progress | null,
  remember = true,
): number {
  if (request.lineMs !== null) return Math.max(0, toMediaTime(request.lineMs, offsetMs));
  if (request.startMs !== null) return Math.max(0, request.startMs);
  if (request.fromStart) return 0;
  if (remember && progress && !progress.completed && progress.positionMs >= RESUME_MIN_MS) return progress.positionMs;
  return 0;
}

/** The length playback runs against: the stream's own, else the subtitle master's, else the catalogue's runtime. */
export function playbackDuration(
  stream: Pick<Stream, 'durationMs'> | null,
  subtitleDurationMs: number | null | undefined,
  runtimeMinutes: number | null | undefined,
): number {
  if (stream?.durationMs && stream.durationMs > 0) return stream.durationMs;
  if (subtitleDurationMs && subtitleDurationMs > 0) return subtitleDurationMs;
  if (runtimeMinutes && runtimeMinutes > 0) return runtimeMinutes * 60_000;
  return NOMINAL_DURATION_MS;
}

/* ------------------------------------------------------------ local files */

/**
 * Two subtitle files of the same film pair line for line. When most lines of
 * the first found no partner, the files are of different cuts or one of them
 * is shifted: worth telling the viewer.
 */
export function pairingIsPoor(pairing: PairingSummary | null): boolean {
  if (!pairing) return false;
  const lines = pairing.paired + pairing.primaryOnly;
  return lines > 0 && pairing.paired / lines < 0.6;
}

/**
 * Which of up to two tracks sets the timeline: the one in the language the
 * viewer reads, else the first. The other one rides along, unless it is in
 * the same language (then it would never be shown).
 */
export function arrangeTracks<T extends { readonly language: LanguageCode }>(
  tracks: readonly T[],
  reading: LanguageCode | null,
): { primary: T | null; secondary: T | null } {
  const primary = tracks.find((track) => track.language === reading) ?? tracks[0] ?? null;
  if (!primary) return { primary: null, secondary: null };
  const secondary = tracks.find((track) => track !== primary && track.language !== primary.language) ?? null;
  return { primary, secondary };
}

/** A file's name without its extension, as the title of what is playing. */
export function fileTitle(name: string): string {
  const trimmed = name.trim();
  const dot = trimmed.lastIndexOf('.');
  return dot > 0 ? trimmed.slice(0, dot) : trimmed;
}

/* --------------------------------------------------------------- keyboard */

export type Shortcut =
  | 'toggle'
  | 'back'
  | 'forward'
  | 'volumeUp'
  | 'volumeDown'
  | 'offsetEarlier'
  | 'offsetLater'
  | 'fullscreen'
  | 'mute'
  | 'escape';

export interface KeyLike {
  readonly key: string;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly altKey?: boolean;
}

/** The player's keys. A chord with Ctrl, Cmd or Alt belongs to the system or the browser. */
export function shortcutFor(event: KeyLike): Shortcut | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  switch (event.key) {
    case ' ':
    case 'Spacebar':
      return 'toggle';
    case 'ArrowLeft':
      return 'back';
    case 'ArrowRight':
      return 'forward';
    case 'ArrowUp':
      return 'volumeUp';
    case 'ArrowDown':
      return 'volumeDown';
    case '[':
      return 'offsetEarlier';
    case ']':
      return 'offsetLater';
    case 'f':
    case 'F':
      return 'fullscreen';
    case 'm':
    case 'M':
      return 'mute';
    case 'Escape':
      return 'escape';
    default:
      return null;
  }
}
