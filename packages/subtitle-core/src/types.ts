/**
 * Subtitle package schema v1.
 *
 * A package is produced centrally and only downloaded by the app. It describes
 * one playable unit: a film, or one episode of an episodic work. All times are
 * integer milliseconds on the package's own reference timeline.
 */

export const SUBTITLE_PACKAGE_SCHEMA = 1 as const;

/** BCP 47 language tag. v1 packages carry 'zh', 'ja' and 'en'. */
export type LanguageCode = string;

/** What kind of work a package (and a catalogue title) belongs to. */
export type ContentKind = 'live-action' | 'animation';

/**
 * Per-cue flags.
 * - `unclear`: the speech could not be made out; the text is a marker, never a guess.
 * - `song`, `sign`: lyrics and on-screen text (reserved for animation).
 */
export type CueFlag = 'unclear' | 'song' | 'sign' | (string & {});

/** Text of one cue, keyed by language. A language may be missing on any cue. */
export type CueText = Readonly<Partial<Record<LanguageCode, string>>>;

export interface Cue {
  /** Inclusive start, ms. */
  readonly start: number;
  /** Exclusive end, ms. */
  readonly end: number;
  readonly text: CueText;
  readonly flags?: readonly CueFlag[];
  /** Who speaks, when the publisher names speakers (common for animation). Not translated. */
  readonly speaker?: string;
}

/** Half-open interval `[start, end)` in ms. */
export type Interval = readonly [start: number, end: number];

/** Known timing offset of one stream or edition against the package timeline. */
export interface AlignmentOffset {
  /** Identifies the stream or edition the offset applies to. */
  readonly streamKey: string;
  /** Positive: subtitles must appear later on that stream. */
  readonly offsetMs: number;
  /** 0..1, when the offset was estimated. */
  readonly confidence?: number;
}

/**
 * Alignment data. Typed placeholder: the reference payload is produced by the
 * pipeline and its shape is not fixed yet.
 */
export interface AlignmentBlock {
  readonly method: 'speech-map' | 'fingerprint' | 'manual' | (string & {});
  /** Method-specific reference used to align an arbitrary stream. Opaque for now. */
  readonly reference?: unknown;
  readonly offsets?: readonly AlignmentOffset[];
}

/**
 * The playable unit a package belongs to: a film (`episodeId: null`), or one
 * episode of an episodic work.
 */
export interface PackageUnit {
  /** Catalogue id of the title. */
  readonly titleId: string;
  /** Id of the episode within the title; `null` for a film. */
  readonly episodeId: string | null;
  /** The episode's number, for display and sorting; `null` for specials. */
  readonly episodeNumber?: number | null;
}

export interface SubtitlePackage {
  readonly schema: typeof SUBTITLE_PACKAGE_SCHEMA;
  /** Identifier of the package itself. Opaque: use `unit` to find what it belongs to. */
  readonly id: string;
  readonly unit: PackageUnit;
  /** Increases every time the package is re-issued. */
  readonly revision: number;
  readonly kind: ContentKind;
  /** Duration of the reference master, ms. */
  readonly durationMs: number;
  /** Languages present, in the publisher's preferred order. */
  readonly languages: readonly LanguageCode[];
  /** Sorted by start. */
  readonly cues: readonly Cue[];
  /** The dialogue band: where speech occurs. Sorted, non-overlapping. */
  readonly band: readonly Interval[];
  readonly alignment?: AlignmentBlock;
}

export function hasFlag(cue: Cue, flag: CueFlag): boolean {
  return cue.flags !== undefined && cue.flags.includes(flag);
}

export interface PackageIssue {
  /** JSON-pointer-like location, e.g. `cues[3].end`. */
  readonly path: string;
  readonly message: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/**
 * Structural check of an untrusted value against schema v1. Returns every
 * problem found; an empty list means the value is a usable `SubtitlePackage`.
 */
export function checkPackage(input: unknown): PackageIssue[] {
  const issues: PackageIssue[] = [];
  const fail = (path: string, message: string) => issues.push({ path, message });
  if (!isRecord(input)) return [{ path: '', message: 'not an object' }];

  if (input.schema !== SUBTITLE_PACKAGE_SCHEMA) fail('schema', `expected ${SUBTITLE_PACKAGE_SCHEMA}`);
  if (typeof input.id !== 'string' || input.id === '') fail('id', 'expected a non-empty string');
  if (!isRecord(input.unit)) {
    fail('unit', 'expected { titleId, episodeId }');
  } else {
    const unit = input.unit;
    if (typeof unit.titleId !== 'string' || unit.titleId === '') fail('unit.titleId', 'expected a non-empty string');
    if (unit.episodeId !== null && (typeof unit.episodeId !== 'string' || unit.episodeId === ''))
      fail('unit.episodeId', 'expected a non-empty string, or null for a film');
    if (unit.episodeNumber !== undefined && unit.episodeNumber !== null && !isTime(unit.episodeNumber))
      fail('unit.episodeNumber', 'expected a number or null');
  }
  if (typeof input.revision !== 'number' || !Number.isInteger(input.revision) || input.revision < 0)
    fail('revision', 'expected a non-negative integer');
  if (input.kind !== 'live-action' && input.kind !== 'animation') fail('kind', 'unknown content kind');
  if (!isTime(input.durationMs) || input.durationMs === 0) fail('durationMs', 'expected a positive number');
  if (!Array.isArray(input.languages) || input.languages.some((l) => typeof l !== 'string' || l === ''))
    fail('languages', 'expected an array of language tags');

  const duration = isTime(input.durationMs) && input.durationMs > 0 ? input.durationMs : Infinity;
  const languagesValid =
    Array.isArray(input.languages) && input.languages.every((l) => typeof l === 'string' && l !== '');
  const languages = languagesValid ? new Set<unknown>(input.languages as unknown[]) : null;

  if (!Array.isArray(input.cues)) {
    fail('cues', 'expected an array');
  } else {
    let previousStart = -Infinity;
    input.cues.forEach((cue: unknown, i: number) => {
      const at = `cues[${i}]`;
      if (!isRecord(cue)) return fail(at, 'not an object');
      if (!isTime(cue.start)) fail(`${at}.start`, 'expected a time in ms');
      if (!isTime(cue.end)) fail(`${at}.end`, 'expected a time in ms');
      if (isTime(cue.start) && isTime(cue.end) && cue.end <= cue.start) fail(`${at}.end`, 'must be after start');
      else if (isTime(cue.end) && cue.end > duration) fail(`${at}.end`, 'must not run past durationMs');
      if (isTime(cue.start)) {
        if (cue.start < previousStart) fail(`${at}.start`, 'cues must be sorted by start');
        previousStart = cue.start;
      }
      if (!isRecord(cue.text) || Object.values(cue.text).some((t) => typeof t !== 'string'))
        fail(`${at}.text`, 'expected text keyed by language');
      else if (languages) {
        for (const language of Object.keys(cue.text)) {
          if (!languages.has(language)) fail(`${at}.text.${language}`, 'language is not listed in languages');
        }
      }
      if (cue.flags !== undefined && (!Array.isArray(cue.flags) || cue.flags.some((f) => typeof f !== 'string')))
        fail(`${at}.flags`, 'expected an array of strings');
      if (cue.speaker !== undefined && typeof cue.speaker !== 'string') fail(`${at}.speaker`, 'expected a string');
    });
  }

  if (!Array.isArray(input.band)) {
    fail('band', 'expected an array');
  } else {
    let previousEnd = -Infinity;
    input.band.forEach((interval: unknown, i: number) => {
      const at = `band[${i}]`;
      if (!Array.isArray(interval) || interval.length !== 2 || !isTime(interval[0]) || !isTime(interval[1]))
        return fail(at, 'expected [start, end] in ms');
      if (interval[1] <= interval[0]) fail(at, 'end must be after start');
      else if (interval[1] > duration) fail(at, 'must not run past durationMs');
      if (interval[0] < previousEnd) fail(at, 'intervals must be sorted and must not overlap');
      previousEnd = interval[1];
    });
  }

  if (input.alignment !== undefined) {
    if (!isRecord(input.alignment) || typeof input.alignment.method !== 'string')
      fail('alignment', 'expected an object with a method');
  }
  return issues;
}

export function isSubtitlePackage(input: unknown): input is SubtitlePackage {
  return checkPackage(input).length === 0;
}
