import {
  MAX_FILE_BYTES,
  guessLanguage,
  normalizeIntervals,
  parseSubtitles,
  type Diagnostic,
  type DiagnosticCode,
  type Interval,
  type ParsedCue,
  type SubtitleFormat,
} from '@jfox/subtitle-core';
import type { LanguageCode, SubtitleSummary, TitleSummary } from '../../data/types';
import { SUBTITLE_EXTENSIONS } from '../../state/localPlayback';

/*
 * A subtitle file the user picked, read and checked, before it is bound to a
 * title. Pure: the screen reads the file (lib/textFile) and hands the text in.
 */

export interface ProblemSummary {
  /** Cues that were dropped. */
  readonly skipped: number;
  /** Places that were repaired and kept. */
  readonly repaired: number;
}

export interface ImportDraft {
  readonly filename: string;
  /** The file's text, as it will be handed to `importSubtitles`. */
  readonly content: string;
  readonly format: SubtitleFormat;
  readonly cues: readonly ParsedCue[];
  /** In file order. */
  readonly diagnostics: readonly Diagnostic[];
  readonly problems: ProblemSummary;
  /** The language the text looks like; the user may correct it. */
  readonly language: LanguageCode;
  /** End of the last cue, ms. */
  readonly lastEndMs: number;
  /** A catalogue code found in the file name (`JFX-240`), to look the title up with. */
  readonly codeHint: string | null;
}

/** Languages a subtitle file is offered as. */
export const IMPORT_LANGUAGES: readonly LanguageCode[] = ['zh', 'ja', 'en'];

/** Problems that cost a cue. The rest were repaired in place. */
const SKIPS: ReadonlySet<DiagnosticCode> = new Set([
  'missing-timing',
  'bad-timecode',
  'negative-duration',
  'zero-duration',
  'empty-cue',
]);

export function summarizeProblems(diagnostics: readonly Diagnostic[]): ProblemSummary {
  const skipped = diagnostics.filter((diagnostic) => SKIPS.has(diagnostic.code)).length;
  return { skipped, repaired: diagnostics.length - skipped };
}

/**
 * A catalogue code in a file name: `JFX-240.zh.srt`, `jfx240_chs.srt`,
 * `[字幕] jfx 240.vtt` all give `JFX-240`. `null` when nothing looks like one.
 */
export function codeFromFilename(filename: string): string | null {
  const stem = filename.replace(/(\.[A-Za-z0-9]{1,5})+$/, '');
  const match = /(?:^|[^A-Za-z])([A-Za-z]{2,6})[-_ ]?(\d{2,5})(?!\d)/.exec(stem);
  return match ? `${match[1]!.toUpperCase()}-${match[2]}` : null;
}

/** The subtitle files among what was picked or dropped. */
export function subtitleFiles<T extends { readonly name: string }>(files: readonly T[]): T[] {
  return files.filter(({ name }) => SUBTITLE_EXTENSIONS.some((extension) => name.toLowerCase().endsWith(extension)));
}

/** `unreadable`: neither SRT nor WebVTT, or not one cue of it can be used. */
export type DraftProblem = 'unreadable' | 'tooLarge';

/** Reads the text of a picked file, or says why it cannot be imported. */
export function readDraft(filename: string, content: string): ImportDraft | DraftProblem {
  if (new Blob([content]).size > MAX_FILE_BYTES) return 'tooLarge';
  const parsed = parseSubtitles(content, filename);
  if (!parsed || parsed.cues.length === 0) return 'unreadable';
  return {
    filename,
    content,
    format: parsed.format,
    cues: parsed.cues,
    diagnostics: parsed.diagnostics,
    problems: summarizeProblems(parsed.diagnostics),
    language: guessLanguage(parsed.cues) ?? 'zh',
    lastEndMs: parsed.cues.reduce((latest, cue) => Math.max(latest, cue.end), 0),
    codeHint: codeFromFilename(filename),
  };
}

/** How the file starts, a line for each of its first two cues: read in the wrong encoding, it shows here. */
export function firstLines(draft: Pick<ImportDraft, 'cues'>): string[] {
  return draft.cues.slice(0, 2).map((cue) => cue.text.replace(/\s+/g, ' '));
}

/** The languages to offer for a draft: the usual three, and the guessed one when it is another. */
export function languageChoices(guess: LanguageCode): LanguageCode[] {
  return IMPORT_LANGUAGES.includes(guess) ? [...IMPORT_LANGUAGES] : [...IMPORT_LANGUAGES, guess];
}

/** Length the draft's band is drawn against: the film's, when it is known and long enough. */
export function draftDuration(draft: Pick<ImportDraft, 'lastEndMs'>, runtimeMinutes: number | null): number {
  return Math.max(draft.lastEndMs, (runtimeMinutes ?? 0) * 60_000, 1);
}

/** The dialogue band of the file itself, as `importSubtitles` will derive it. */
export function draftBand(draft: Pick<ImportDraft, 'cues'>, durationMs: number): Interval[] {
  return normalizeIntervals(
    draft.cues.map((cue) => [cue.start, cue.end] as const),
    { mergeGapMs: 1000, durationMs },
  );
}

export type RuntimeFit =
  /** The file runs past the end of the film by this many minutes: probably another cut. */
  | { readonly kind: 'longer'; readonly minutes: number }
  /** The file stops in the first half of the film: probably one part of several. */
  | { readonly kind: 'shorter' };

const LONGER_BY_MS = 2 * 60_000;

/** Whether a file's length suits the film it is being bound to. `null`: it does, or the runtime is not known. */
export function runtimeFit(lastEndMs: number, runtimeMinutes: number | null): RuntimeFit | null {
  if (runtimeMinutes === null || runtimeMinutes <= 0) return null;
  const runtimeMs = runtimeMinutes * 60_000;
  if (lastEndMs > runtimeMs + LONGER_BY_MS) {
    return { kind: 'longer', minutes: Math.round((lastEndMs - runtimeMs) / 60_000) };
  }
  if (lastEndMs < runtimeMs / 2) return { kind: 'shorter' };
  return null;
}

type Origin = Pick<SubtitleSummary, 'origin'>;

/** Subtitles that were imported on this device, not issued by the library. */
const isLocal = (subtitles: Origin) => subtitles.origin === 'local';

/**
 * Whether a local file may be bound to a title: only where the library has
 * nothing. A film takes it when it has no subtitles, or only imported ones;
 * an episodic title when at least one episode is without.
 */
export function canImportInto(title: Pick<TitleSummary, 'subtitles' | 'coverage' | 'episodeCount'>): boolean {
  if (title.episodeCount !== null)
    return title.coverage === null || title.coverage.withSubtitles < title.coverage.total;
  return title.subtitles === null || isLocal(title.subtitles);
}

/** Whether a file in this language takes the place of an earlier import. In another language it is added to it. */
export function replacesImport(
  subtitles: Pick<SubtitleSummary, 'origin' | 'languages'> | null,
  language: LanguageCode,
): boolean {
  return subtitles !== null && isLocal(subtitles) && subtitles.languages.includes(language);
}

/** Whether one unit (a film, an episode) may take a local file. */
export function unitTakesImport(subtitles: Origin | null): boolean {
  return subtitles === null || isLocal(subtitles);
}

/** How many titles the picker lists before anything is typed. */
const BROWSE_LIMIT = 6;

/**
 * The titles the picker lists. Before anything is typed: the ones the library
 * has nothing for, a handful. A search lists what it finds, covered or not
 * (the picker says which cannot be chosen). The chosen title is always there,
 * first.
 */
export function arrangeChoices<T extends Pick<TitleSummary, 'id' | 'subtitles' | 'coverage' | 'episodeCount'>>(
  found: readonly T[],
  chosen: T | null,
  browsing: boolean,
): T[] {
  const rest = found.filter((title) => title.id !== chosen?.id && (!browsing || canImportInto(title)));
  const listed = chosen ? [chosen, ...rest] : rest;
  return browsing ? listed.slice(0, BROWSE_LIMIT) : listed;
}
