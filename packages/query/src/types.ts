/*
 * The vocabulary of the library: what a request is read into, and what an
 * interpreter is. Nothing here knows about the UI; the shapes are close to
 * its filter tokens on purpose (same `type` names where the meaning is the
 * same), so one maps onto the other in a few lines.
 */

/** Half-open range `[start, end)` in UTF-16 code units of the request as it was typed. */
export type Span = readonly [start: number, end: number];

/** What kind of work a title is. Kind words are read only when the catalogue offers more than one kind. */
export type ContentKind = 'live-action' | 'animation';

/** BCP 47 language tag. The rules know 'zh', 'en', 'ja', 'ko' and 'es'. */
export type LanguageCode = string;

/** What the X of "和 X 类似" was recognised as; `text` when it is not in the vocabulary. */
export type SimilarRef = 'code' | 'person' | 'series' | 'director' | 'studio' | 'text';

export type SortKey = 'date' | 'dialogue' | 'runtime';
export type SortOrder = 'asc' | 'desc';

/**
 * One condition, or one wish about the order.
 *
 * - `released`: release year, both ends inclusive; `null` leaves an end open. Never both `null`.
 * - `runtime`: minutes, both ends inclusive; `null` leaves an end open. Never both `null`.
 * - `hasSubtitles`: subtitles in any language. "没有字幕" is this filter, negated.
 * - `dialogue`: how much of the runtime is speech. A genre such as 剧情 is never read as this.
 * - `sort`: `date desc` is newest first, `dialogue desc` is most dialogue first.
 */
export type Filter =
  | { readonly type: 'keyword'; readonly value: string }
  | { readonly type: 'code'; readonly value: string }
  | { readonly type: 'person'; readonly value: string }
  | { readonly type: 'series'; readonly value: string }
  | { readonly type: 'director'; readonly value: string }
  | { readonly type: 'studio'; readonly value: string }
  | { readonly type: 'genre'; readonly value: string }
  | { readonly type: 'kind'; readonly value: ContentKind }
  | { readonly type: 'released'; readonly from: number | null; readonly to: number | null }
  | { readonly type: 'runtime'; readonly min: number | null; readonly max: number | null }
  | { readonly type: 'hasSubtitles' }
  | { readonly type: 'subtitleLanguage'; readonly value: LanguageCode }
  | { readonly type: 'dialogue'; readonly level: 'high' | 'low' }
  | { readonly type: 'similarTo'; readonly value: string; readonly ref: SimilarRef }
  | { readonly type: 'sort'; readonly by: SortKey; readonly order: SortOrder };

export type FilterType = Filter['type'];

export interface TokenMeta {
  /** The request asks for titles this filter does NOT match ("不要 X"). Always false on `sort`. */
  readonly negated: boolean;
  /**
   * Where in the request the token came from, including a "不要" in front of
   * it. Two tokens read from one phrase ("中英字幕") share one span; otherwise
   * spans never overlap.
   */
  readonly span: Span;
  /** `name` of the interpreter that produced the token: `rules`, or whatever a second interpreter calls itself. */
  readonly source: string;
  /**
   * Other readings of the same words, when the vocabulary has the name under
   * more than one heading (somebody who both acts and directs). The token
   * itself is the first reading in the order person, series, director, studio, genre.
   */
  readonly alternatives?: readonly Filter[];
  /**
   * The request did not say this exactly and the reader filled it in, so the
   * interface may want to show it (absent when everything was said):
   *
   * - `order`: an order without a direction (按时间排序 is read as newest first).
   * - `range`: a range wider than the words (45 分钟左右 is 30–60 分钟; 2020 年或
   *   2022 年 is 2020–2022 年, 2021 included).
   */
  readonly assumed?: Assumption;
}

/** What a reader filled in that the request did not say. See `TokenMeta.assumed`. */
export type Assumption = 'order' | 'range';

/** A filter with the place it was read from. Flat: `token.type`, `token.value`, `token.span`. */
export type Token = Filter & TokenMeta;

/**
 * - `opposite`: the same filter asked for and excluded (演员甲、不要演员甲; 有字幕、没有字幕).
 * - `range`: two ranges of years or minutes that share no value (2024 年以后、2020 年以前),
 *   or one asked for inside one excluded (不要 2020 年以后、2024 年).
 * - `exclusive`: two values a title cannot both have (对白多、对白少; two codes; 没有字幕、中文字幕).
 * - `sort`: two different orders.
 */
export type ConflictReason = 'opposite' | 'range' | 'exclusive' | 'sort';

/** Two tokens that cannot both hold. Indices into `Interpretation.tokens`, the lower one first. */
export interface Conflict {
  readonly reason: ConflictReason;
  readonly tokens: readonly [number, number];
}

export interface Interpretation {
  /** The request as it was given. Every span refers to this string. */
  readonly text: string;
  /** In the order of the request. Everything that names a condition is here; nothing is resolved or dropped for the reader. */
  readonly tokens: readonly Token[];
  /**
   * Words read as carrying no condition: scaffolding (我想看, 的片子, 和, 但)
   * and a condition said twice. Nothing else is ever put here: a word that
   * means something is in a token, as a keyword if nobody understood it.
   * Sorted, never overlapping a token. Punctuation and spaces are in neither list.
   */
  readonly ignored: readonly Span[];
  /**
   * What the interpreter did not understand. Each of these stretches is also
   * a `keyword` token (inside its span); quoted text is a keyword but not a
   * remainder, because it was meant literally.
   */
  readonly remainder: readonly Span[];
  /** Tokens that contradict each other. The tokens stay; the caller decides what to show. */
  readonly conflicts: readonly Conflict[];
}

/** What an interpreter needs from the outside world. The library has no clock. */
export interface InterpretContext {
  /** The calendar year today, for 今年, 去年, 近两年, "ten years ago". Not an integer: such phrases stay keywords. */
  readonly currentYear: number;
}

/**
 * Anything that reads a request. The rules are one implementation; a model
 * behind the backend can be another, and `chain` puts the two in a row.
 *
 * An implementation returns spans into the `text` it was given, never throws
 * for odd input, and reports what it could not read in `remainder` rather
 * than leaving it out.
 */
export interface Interpreter {
  /** Short and stable: it is written into every token as `source`. */
  readonly name: string;
  interpret(text: string, context: InterpretContext): Promise<Interpretation>;
}

/** The rule-based interpreter: the same reading with and without a promise. */
export interface RuleInterpreter extends Interpreter {
  readonly name: 'rules';
  /** What it was created with: `chain` checks a second reader's names against it. */
  readonly vocabulary: Vocabulary;
  /** Synchronous: the rules wait for nothing, so a field can read on every keystroke. */
  read(text: string, context: InterpretContext): Interpretation;
}

/** A name, or a name with other spellings people type for it. Tokens always carry `name`. */
export type VocabularyEntry = string | { readonly name: string; readonly aliases?: readonly string[] };

/** What may be recognised by name. Comes from the catalogue; every list is optional. */
export interface Vocabulary {
  readonly people?: readonly VocabularyEntry[];
  readonly series?: readonly VocabularyEntry[];
  readonly directors?: readonly VocabularyEntry[];
  readonly studios?: readonly VocabularyEntry[];
  readonly genres?: readonly VocabularyEntry[];
  /**
   * Content kinds on offer. With fewer than two, kind words (动画, 真人) are
   * not read and stay keywords: version 1 offers one kind.
   */
  readonly kinds?: readonly ContentKind[];
  /**
   * Letters that start a catalogue code (`JFX`). A code is recognised without
   * them; they settle the doubtful spellings (`jfx 2024` is a code, not a word and a year).
   */
  readonly codePrefixes?: readonly string[];
}

export type Locale = 'zh-CN' | 'en';
