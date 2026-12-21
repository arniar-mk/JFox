/*
 * Catalogue codes as identity.
 *
 * A work is identified by its catalogue code (`JFX-204`). The same work is
 * met in several editions and files: with subtitles, in another cut, in 4K,
 * in two parts. Those differences are a `Variant`. They are read from the
 * text and kept beside the identity, never folded into it and never thrown
 * away.
 */

/** Half-open range in UTF-16 code units of the text that was given. */
export interface Span {
  readonly start: number;
  readonly end: number;
}

/** The code a work is catalogued under: a label and a number. */
export interface CatalogueCode {
  /** Canonical form: upper case, one hyphen, at least three digits. `JFX-204`. */
  readonly key: string;
  /** Upper case. Starts with digits when the code was written that way (`300JFX`). */
  readonly label: string;
  /** The number without padding. */
  readonly number: number;
  /** The code as it was written, folded to ASCII: `jfx00204`. */
  readonly written: string;
}

/**
 * A content ID: digits, letters and a zero-padded number in one lower-case
 * word (`118jfx00204`). Some catalogues file a work under one. It is an
 * identifier of its own: which code it belongs to is known by looking it up,
 * not by taking it apart.
 */
export interface ContentId {
  /** Lower case, as written: `118jfx00204`, `h_1234jfx00204`. */
  readonly value: string;
  /** What stands before the letters: `118`, `h_1234`. */
  readonly prefix: string;
  /** The letters, upper case. Not a label until a lookup says so. */
  readonly label: string;
  readonly number: number;
}

/** Which cut of the work a file or stream is. `leaked` implies uncut and wins when a name says both. */
export type Cut = 'standard' | 'uncut' | 'leaked';

/** How an edition, a file or a stream differs from the plain release of its work. */
export interface Variant {
  /** Carries subtitles of its own (`-C`, 中文字幕). */
  readonly subtitled: boolean;
  readonly cut: Cut;
  /** 4K or more (`4K`, `2160p`, `UHD`, `8K`). */
  readonly uhd: boolean;
  readonly vr: boolean;
  /** 1-based part of a work split over several files (`CD2`, `-B`); null when whole. */
  readonly part: number | null;
  /** A re-release or a remaster. */
  readonly reissue: boolean;
}

export type VariantFlag = 'subtitled' | 'uncut' | 'leaked' | 'uhd' | 'vr' | 'part' | 'reissue';

/** A piece of the text that set a variant flag. */
export interface VariantEvidence extends Span {
  readonly flag: VariantFlag;
  readonly text: string;
  /** The part number, when `flag` is `part`. */
  readonly part?: number;
}

/**
 * Why a piece of the text was left out of the result.
 * - `path`: folders above the one the code was found in
 * - `extension`: `.mp4`, `.srt`
 * - `site`: a host name or an uploader in front of `@`
 * - `tag`: a bracketed group at the start that names no code
 * - `resolution`, `codec`, `size`, `date`: technical details of a file
 * - `copy`: `(1)` as added by a second download
 * - `suffix`: letters glued to the number that mean nothing known
 * - `other-code`: another code, or the same code a second time
 * - `text`: anything else, usually the title
 */
export type IgnoredReason =
  | 'path'
  | 'extension'
  | 'site'
  | 'tag'
  | 'resolution'
  | 'codec'
  | 'size'
  | 'date'
  | 'copy'
  | 'suffix'
  | 'other-code'
  | 'text';

export interface IgnoredPart extends Span {
  readonly text: string;
  readonly reason: IgnoredReason;
}

/**
 * What the parser wants the caller to know about a reading.
 * - `known-label`: the label is one the caller listed
 * - `compact`: written without a separator (`jfx204`)
 * - `weak-separator`: label and number were apart by a space or a dot only
 * - `padded`: zeros in front of the number were dropped (`00204`)
 * - `short-number`: two digits, padded up to three
 * - `digit-led-label`: the label starts with digits; `guesses` has the code without them
 * - `content-id-only`: no code was found, only a content ID; `guesses` has what to look up
 * - `ambiguous-c`: "subtitled" rests on a single trailing C, which may be the third part
 * - `c-read-as-part`: that C was read as part 3 because parts A and B exist beside it
 * - `unknown-suffix`: letters after the number were not understood
 * - `competing-code`: the text holds another, different code that is about as likely
 * - `vr-from-label`: VR was inferred from a label ending in `VR`
 * - `conflicting-parts`: the text names two different part numbers; the first was kept
 * - `long-number`: the number has more than five digits and the label is not known; confidence 0.7 at most
 * - `year-like-number`: four digits from 1950 to 2099 (`XYZ-2024`) and the label is not known; confidence 0.7 at most
 * - `long-label`: more than six letters in a label that is not known; confidence 0.7 at most
 */
export type ParseNote =
  | 'known-label'
  | 'compact'
  | 'weak-separator'
  | 'padded'
  | 'short-number'
  | 'digit-led-label'
  | 'content-id-only'
  | 'ambiguous-c'
  | 'c-read-as-part'
  | 'unknown-suffix'
  | 'competing-code'
  | 'vr-from-label'
  | 'conflicting-parts'
  | 'long-number'
  | 'year-like-number'
  | 'long-label';

/** One reading of a text. */
export interface ParsedCode {
  /**
   * Identifies the work: `code.key`, or `cid:` and the content ID when no
   * code was found. Two readings with the same key are the same work.
   */
  readonly key: string;
  readonly code: CatalogueCode | null;
  /** Kept beside the code, never converted into one. At least one of the two is set. */
  readonly contentId: ContentId | null;
  /**
   * Keys the same work may also be filed under: for a content ID the code
   * its letters and number would make, for a digit-led label the code
   * without the digits. Worth a lookup; never used to decide equality.
   */
  readonly guesses: readonly string[];
  readonly variant: Variant;
  /**
   * 0..1: how sure the parser is that this is a catalogue code and that it
   * was read correctly. From 0.8 it can be acted on; from 0.5 it is worth
   * offering; below that it is more likely wrong than right.
   */
  readonly confidence: number;
  /** Where the code (or content ID) stands in the text. */
  readonly span: Span;
  /**
   * What set the variant flags: first what is written directly after the
   * code, then the rest in text order. `variantFromEvidence(evidence)` is
   * `variant`.
   */
  readonly evidence: readonly VariantEvidence[];
  /** Everything that took no part in the result, in text order. */
  readonly ignored: readonly IgnoredPart[];
  readonly notes: readonly ParseNote[];
}

export interface ParseOptions {
  /**
   * Labels known to exist, in any case. A known label is trusted: it is
   * accepted even when it looks like a common word (`TOP`), when it has one
   * letter or ends in digits (`T28`), and it raises the confidence. The
   * collection is prepared once and remembered: pass the same one again,
   * and a new one when the list changes.
   */
  readonly labels?: Iterable<string>;
  /** Accept only codes whose label is in `labels`. Default false. */
  readonly onlyKnownLabels?: boolean;
  /** Readings below this confidence are not returned. Default 0.5; pass 0 to see every reading. */
  readonly minConfidence?: number;
}

/**
 * Which code a content ID belongs to, as found by a lookup: a map from the
 * content ID (lower case) to the code's key, or a function that answers the
 * same question. A key with a hyphen may be written loosely (`jfx-0204`): it
 * is read as `JFX-204`. An empty answer, null or undefined means "not known".
 */
export type ContentIdLinks = ReadonlyMap<string, string> | ((contentId: string) => string | null | undefined);
