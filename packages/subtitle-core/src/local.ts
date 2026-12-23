import { deriveBand } from './band';
import {
  SUBTITLE_PACKAGE_SCHEMA,
  type ContentKind,
  type Cue,
  type LanguageCode,
  type PackageUnit,
  type SubtitlePackage,
} from './types';

/*
 * Subtitles the user brings: one file, or two files of the same film in two
 * languages. Nothing here is produced centrally, so nothing is known beyond
 * the cues: the band is derived from them and the two languages are put
 * together by time.
 */

/** One subtitle file, parsed: `parseSubtitles(text, name).cues` and the language it is in. */
export interface SubtitleTrack {
  readonly language: LanguageCode;
  readonly cues: ReadonlyArray<{ readonly start: number; readonly end: number; readonly text: string }>;
}

export interface PairingOptions {
  /**
   * A cue of the second track joins a cue of the first when the two overlap
   * for at least this share of the shorter of them. Default 0.5.
   */
  readonly minOverlap?: number;
}

/** How two tracks went together. Low `paired` against the other two: the files are of different cuts. */
export interface PairingSummary {
  /** Cues of the first track that received text from the second. */
  readonly paired: number;
  /** Cues of the first track left in one language. */
  readonly primaryOnly: number;
  /** Cues of the second track that matched nothing and became cues of their own. */
  readonly secondaryOnly: number;
}

export interface PairingResult extends PairingSummary {
  /** Sorted by start, then end. */
  readonly cues: Cue[];
}

interface Timed {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/** Whole milliseconds, sorted, without cues that have no length or no text. */
function clean(cues: SubtitleTrack['cues']): Timed[] {
  const out: Timed[] = [];
  for (const cue of cues) {
    const start = Math.max(0, Math.round(cue.start));
    const end = Math.round(cue.end);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start && cue.text !== '') {
      out.push({ start, end, text: cue.text });
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

const byTime = (a: Cue, b: Cue) => a.start - b.start || a.end - b.end;

const cuesOf = (track: SubtitleTrack): Cue[] =>
  clean(track.cues).map((cue) => ({ start: cue.start, end: cue.end, text: { [track.language]: cue.text } }));

/** Adds the text of one more language to cues sorted by time; see `pairCues`, which this is for two tracks. */
function addTrack(first: readonly Cue[], track: SubtitleTrack, minOverlap = 0.5): PairingResult {
  const share = Math.min(1, Math.max(0, minOverlap));
  const second = clean(track.cues);
  const used = new Array<boolean>(second.length).fill(false);
  const cues: Cue[] = [];
  let paired = 0;
  /** Everything before this index ended before the current cue of the first track began. */
  let from = 0;

  for (const cue of first) {
    while (from < second.length && second[from]!.end <= cue.start) from++;
    const lines: string[] = [];
    for (let j = from; j < second.length && second[j]!.start < cue.end; j++) {
      const other = second[j]!;
      const overlap = Math.min(cue.end, other.end) - Math.max(cue.start, other.start);
      const shorter = Math.min(cue.end - cue.start, other.end - other.start);
      if (overlap > 0 && overlap >= share * shorter) {
        lines.push(other.text);
        used[j] = true;
      }
    }
    if (lines.length > 0) paired++;
    cues.push(lines.length > 0 ? { ...cue, text: { ...cue.text, [track.language]: lines.join('\n') } } : cue);
  }

  let secondaryOnly = 0;
  second.forEach((cue, j) => {
    if (used[j]) return;
    secondaryOnly++;
    cues.push({ start: cue.start, end: cue.end, text: { [track.language]: cue.text } });
  });

  return { cues: cues.sort(byTime), paired, primaryOnly: first.length - paired, secondaryOnly };
}

/**
 * Puts two tracks of the same film together by time. The first track sets
 * the timeline: each of its cues becomes one cue. A cue of the second track
 * gives its text to every cue of the first that it overlaps enough (see
 * `minOverlap`): two short lines under one long one are joined with a line
 * break, and one long line over two short ones is shown with both. What
 * matches nothing stays, as a cue in the second language only. Nothing is
 * shifted: tracks that are offset against each other pair badly, and the
 * summary shows it.
 */
export function pairCues(
  primary: SubtitleTrack,
  secondary: SubtitleTrack,
  options: PairingOptions = {},
): PairingResult {
  return addTrack(cuesOf(primary), secondary, options.minOverlap);
}

export interface LocalPackageInput {
  /** Identifies the package. For a file of the user's: `local:` and the file's fingerprint. */
  readonly id: string;
  /** What it belongs to. Default: a film whose title id is `id`. */
  readonly unit?: PackageUnit;
  /** Default `live-action`. */
  readonly kind?: ContentKind;
  /**
   * Length of the video, ms, when known. The package is at least as long as
   * its last cue, so a subtitle file that runs past the video stays valid.
   */
  readonly durationMs?: number | null;
  /** The language the viewer reads. Sets the timeline. */
  readonly primary: SubtitleTrack;
  /** A second language of the same film. Ignored when it names the language of `primary`. */
  readonly secondary?: SubtitleTrack | null;
  /** Further languages of the same film, each its own: they join the cues of the first two by the same rule. */
  readonly more?: readonly SubtitleTrack[];
  /** See `PairingOptions`. */
  readonly minOverlap?: number;
  /** Pauses shorter than this do not split the band, ms. Default 1000. */
  readonly mergeGapMs?: number;
}

export interface LocalPackageResult {
  /** A schema v1 package (`checkPackage` finds nothing), revision 0, its band derived from the cues. */
  readonly pack: SubtitlePackage;
  /** How the two tracks went together; `null` when there was one. */
  readonly pairing: PairingSummary | null;
}

/**
 * Builds a subtitle package from one or two parsed files, for playing a
 * local video with subtitles of the user's own:
 *
 *   const zh = parseSubtitles(zhText, zhName);
 *   const ja = parseSubtitles(jaText, jaName);
 *   const { pack, pairing } = createLocalPackage({
 *     id: `local:${fingerprint}`,
 *     durationMs: clock.duration,
 *     primary: { language: 'zh', cues: zh.cues },
 *     secondary: ja && { language: 'ja', cues: ja.cues },
 *   });
 */
export function createLocalPackage(input: LocalPackageInput): LocalPackageResult {
  const { primary } = input;
  const secondary =
    input.secondary && input.secondary.language !== primary.language && input.secondary.cues.length > 0
      ? input.secondary
      : null;

  const more = input.more ?? [];

  let cues = cuesOf(primary);
  let pairing: PairingSummary | null = null;
  if (secondary) {
    const result = addTrack(cues, secondary, input.minOverlap);
    cues = result.cues;
    pairing = { paired: result.paired, primaryOnly: result.primaryOnly, secondaryOnly: result.secondaryOnly };
  }
  for (const track of more) cues = addTrack(cues, track, input.minOverlap).cues;

  const lastEnd = cues.reduce((latest, cue) => Math.max(latest, cue.end), 0);
  const known = input.durationMs != null && Number.isFinite(input.durationMs) ? Math.round(input.durationMs) : 0;
  const durationMs = Math.max(known, lastEnd, 1);
  const languages = [primary, ...(secondary ? [secondary] : []), ...more].map((track) => track.language);

  return {
    pack: {
      schema: SUBTITLE_PACKAGE_SCHEMA,
      id: input.id,
      unit: input.unit ?? { titleId: input.id, episodeId: null },
      revision: 0,
      kind: input.kind ?? 'live-action',
      durationMs,
      languages,
      cues,
      band: deriveBand(cues, { durationMs, mergeGapMs: input.mergeGapMs }),
    },
    pairing,
  };
}

const LANGUAGE_ORDER: readonly LanguageCode[] = ['zh', 'ja', 'en'];
const rankOf = (language: LanguageCode) => {
  const at = LANGUAGE_ORDER.indexOf(language);
  return at < 0 ? LANGUAGE_ORDER.length : at;
};

/**
 * The package of all the files imported for one film, one per language and
 * at least one. Chinese sets the timeline, else Japanese, else English, else
 * the first by its code: the same files give the same package, in whatever
 * order they were imported.
 */
export function createImportedPackage(
  input: Pick<LocalPackageInput, 'id' | 'unit' | 'kind' | 'durationMs'> & { readonly tracks: readonly SubtitleTrack[] },
): SubtitlePackage {
  const { tracks, ...rest } = input;
  const [primary, secondary, ...more] = [...tracks].sort(
    (a, b) => rankOf(a.language) - rankOf(b.language) || (a.language < b.language ? -1 : 1),
  );
  return createLocalPackage({ ...rest, primary: primary!, secondary, more }).pack;
}

const KANA = /[ぁ-ゖァ-ヺーｦ-ﾟ]/g;
const HAN = /[㐀-䶿一-鿿]/g;
const HANGUL = /[가-힯]/g;
const LATIN = /[A-Za-zÀ-ɏ]/g;
const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * Guesses which language subtitle text is in, from its script: `ja` when it
 * has kana, `ko` for hangul, `zh` for Han characters without kana, `en` for
 * Latin letters; `null` when it has none of them. Enough to tell a Chinese
 * file from a Japanese one when the user drops both; other languages in
 * Latin script all read as `en`, so let the user correct it.
 */
export function guessLanguage(cues: ReadonlyArray<{ readonly text: string }>): LanguageCode | null {
  // A few hundred lines say as much as the whole file.
  const text = cues
    .slice(0, 400)
    .map((cue) => cue.text)
    .join('\n');
  const kana = count(text, KANA);
  const han = count(text, HAN);
  const hangul = count(text, HANGUL);
  const latin = count(text, LATIN);
  if (kana + han + hangul + latin === 0) return null;
  // Japanese is mostly kana with some Han; a Chinese file has at most a stray kana (a name, a sound).
  if (kana > 0 && kana >= (kana + han) * 0.05 && kana + han >= hangul && kana + han >= latin / 4) return 'ja';
  if (hangul > han && hangul >= latin / 4) return 'ko';
  if (han > 0 && han >= latin / 4) return 'zh';
  return latin > 0 ? 'en' : null;
}
