import { normalizeText, sourceSpan, type NormalizedText } from './normalize';
import {
  EXTENSIONS,
  NEGATIONS,
  PARTIAL_EXTENSIONS,
  PHRASE_RULES,
  STOP_LABELS,
  STRONG_TLDS,
  TOKEN_RULES,
  WEAK_TLDS,
} from './tables';
import type {
  CatalogueCode,
  ContentId,
  IgnoredPart,
  IgnoredReason,
  ParseNote,
  ParseOptions,
  ParsedCode,
  VariantEvidence,
  VariantFlag,
} from './types';
import { variantFromEvidence } from './variant';

/*
 * Reading a catalogue code out of what a person typed, a file name or a
 * page title. The text is folded, everything that is known not to be a code
 * (host names, resolutions, codecs, variant markers) is set aside, the
 * remaining text is searched for code-shaped words, each is given a
 * confidence, and the suffixes written directly after the chosen one are
 * read as its variant.
 *
 * No expression here uses a look-behind (older phone browsers refuse to
 * load a script that has one), and every repetition is either bounded or a
 * plain run of one character class that nothing else repeats around, so
 * the work stays linear in the length of the text (test/adversarial.test.ts).
 */

/** `cid:` in front of a content ID makes the key of a work that has no code yet. */
export const CONTENT_ID_KEY_PREFIX = 'cid:';

/** The least number of digits a canonical key is written with. */
const KEY_DIGITS = 3;

/**
 * Writes a code in the canonical way: upper case, one hyphen, the number
 * padded to at least `digits` digits (default 3, from 1 to 12; a label that
 * is always printed with four can be shown so, the key stays the same).
 */
export function formatCode(code: Pick<CatalogueCode, 'label' | 'number'>, options: { digits?: number } = {}): string {
  const wanted = options.digits;
  const width = typeof wanted === 'number' && !Number.isNaN(wanted) ? Math.floor(wanted) : KEY_DIGITS;
  const digits = Math.max(1, Math.min(12, width));
  return `${code.label.toUpperCase()}-${String(code.number).padStart(digits, '0')}`;
}

/** The key of a work known only by a content ID. */
export function contentIdKey(contentId: string): string {
  return CONTENT_ID_KEY_PREFIX + contentId.toLowerCase();
}

// ---------------------------------------------------------------- options

interface Compiled {
  readonly known: ReadonlySet<string>;
  /** Known labels the general pattern cannot read: one letter, digits at an edge, very long. */
  readonly irregular: RegExp | null;
  readonly onlyKnown: boolean;
}

const NO_LABELS: Compiled = { known: new Set(), irregular: null, onlyKnown: false };
const ONLY_NOTHING: Compiled = { ...NO_LABELS, onlyKnown: true };
/** The label list is prepared once per collection: `[lenient, strict]`. */
const compiledLabels = new WeakMap<object, [Compiled | undefined, Compiled | undefined]>();
/** Between a label and its number: a hyphen or an underscore (or two, by mistake), a space, a dot, nothing. */
const SEPARATOR = '( {0,2}[-_]{1,2} {0,2}| {1,2}|\\.|)';

function compileLabels(labels: Iterable<string>, onlyKnown: boolean): Compiled {
  const known = new Set<string>();
  for (const label of labels) {
    const folded = String(label)
      .normalize('NFKC')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '');
    if (/[A-Z]/.test(folded) && folded.length <= 16) known.add(folded);
  }
  const odd = [...known].filter((label) => !/^[A-Z]{2,8}$/.test(label)).sort((a, b) => b.length - a.length);
  const irregular =
    odd.length > 0 ? new RegExp(`(^|[^A-Za-z0-9])(${odd.join('|')})${SEPARATOR}(\\d{2,7})(?!\\d)`, 'gi') : null;
  return { known, irregular, onlyKnown };
}

function compile(options: ParseOptions): Compiled {
  const labels: unknown = options.labels;
  const onlyKnown = options.onlyKnownLabels === true;
  if (labels === undefined || labels === null) return onlyKnown ? ONLY_NOTHING : NO_LABELS;
  // A lone string is one label, not its letters.
  if (typeof labels === 'string') return compileLabels([labels], onlyKnown);
  if (typeof labels !== 'object' || !(Symbol.iterator in labels)) return onlyKnown ? ONLY_NOTHING : NO_LABELS;
  let pair = compiledLabels.get(labels);
  if (!pair) compiledLabels.set(labels, (pair = [undefined, undefined]));
  const slot = onlyKnown ? 1 : 0;
  if (!pair[slot]) {
    // A generator can be read only once: both forms are made from the same reading.
    const other = pair[1 - slot];
    pair[slot] = other ? { ...other, onlyKnown } : compileLabels(labels as Iterable<string>, onlyKnown);
  }
  return pair[slot]!;
}

// ------------------------------------------------------------------ scan

interface Claim {
  readonly start: number;
  readonly end: number;
  readonly reason?: IgnoredReason;
  readonly flags?: readonly VariantFlag[];
  readonly part?: number;
}

interface Segment {
  readonly start: number;
  readonly end: number;
}

/** The folded text and who has taken which part of it. */
class Scan {
  readonly text: string;
  /** For each unit of `text`: the index of the claim that holds it, or -1. */
  readonly owner: Int32Array;
  readonly claims: Claim[] = [];
  readonly normalized: NormalizedText;

  constructor(normalized: NormalizedText) {
    this.normalized = normalized;
    this.text = normalized.text;
    this.owner = new Int32Array(this.text.length).fill(-1);
  }

  isFree(start: number, end: number): boolean {
    for (let k = start; k < end; k++) if (this.owner[k] !== -1) return false;
    return true;
  }

  /** Takes `[start, end)` when all of it is free. */
  claim(claim: Claim): boolean {
    if (claim.end <= claim.start || !this.isFree(claim.start, claim.end)) return false;
    const index = this.claims.push(claim) - 1;
    this.owner.fill(index, claim.start, claim.end);
    return true;
  }

  /** Takes every free stretch of `[start, end)`. */
  claimFree(start: number, end: number, fields: Omit<Claim, 'start' | 'end'>): void {
    let from = -1;
    for (let k = start; k <= end; k++) {
      const free = k < end && this.owner[k] === -1;
      if (free && from === -1) from = k;
      if (!free && from !== -1) {
        this.claim({ ...fields, start: from, end: k });
        from = -1;
      }
    }
  }

  /** The text with everything claimed blanked out, for the search for codes. */
  masked(): string {
    let out = '';
    let from = 0;
    for (let k = 0; k <= this.text.length; k++) {
      const claimed = k < this.text.length && this.owner[k] !== -1;
      if (claimed || k === this.text.length) {
        out += this.text.slice(from, k);
        if (claimed) out += '\u0001';
        from = k + 1;
      }
    }
    return out;
  }
}

function isAsciiAlnum(char: string | undefined): boolean {
  return char !== undefined && /[A-Za-z0-9]/.test(char);
}

/** A unit that carries meaning: a letter or a digit of any script. */
function isContent(char: string): boolean {
  const code = char.charCodeAt(0);
  if (code >= 0xd800 && code <= 0xdfff) return true;
  return code < 0x80 ? isAsciiAlnum(char) : /[\p{L}\p{N}]/u.test(char);
}

// ------------------------------------------------- what is not the code

const TOKENS = TOKEN_RULES.map((rule) => ({
  rule,
  anywhere: new RegExp(`(^|[^a-z0-9])(?:${rule.source})(?![a-z0-9])`, 'gi'),
  glued: new RegExp(`(?:${rule.source})(?![a-z0-9])`, 'iy'),
}));

const alternatives = (words: readonly string[]): string => words.map((w) => w.replace(/[^a-z0-9]/g, '\\$&')).join('|');
/** `.mp4`, `.mp4.part`, `.part`: one extension, and what a download in progress adds to it. */
const EXTENSION = new RegExp(
  `(?:\\.(?:${alternatives(EXTENSIONS)})(?:\\.(?:${alternatives(PARTIAL_EXTENSIONS)}))?|\\.(?:${alternatives(PARTIAL_EXTENSIONS)})) *$`,
  'i',
);
const PATH_START = /^ *(?:[A-Za-z]:[\\/]|\\\\|\/|~[\\/]|\.{1,2}[\\/]|file:\/\/)/;
const COPY = /\(\d{1,2}\)/g;
const HOST_RUN = /[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]/g;
const UPLOADER = /^ *([^ @[\]\\/]{2,24})@/;
const CODE_SHAPED = /[A-Za-z]{2,8} {0,2}[-_ ]? {0,2}\d{2,7}/;
const HYPHENATED_CODE = /^\d{0,4}[A-Za-z]{2,8}-\d{2,7}[A-Za-z]{0,2}$/;

function claimTokens(scan: Scan, compiled: Compiled): void {
  for (const { rule, anywhere } of TOKENS) {
    for (const match of scan.text.matchAll(anywhere)) {
      const start = match.index + match[1]!.length;
      const end = match.index + match[0].length;
      if (compiled.known.size > 0) {
        // "SUB-012" when the caller says SUB is a label: it is not a marker here.
        const word = scan.text.slice(start, end).toUpperCase();
        if (compiled.known.has(word) && /^ {0,2}[-_]? {0,2}\d{2}/.test(scan.text.slice(end, end + 7))) continue;
      }
      if (rule.flags?.[0] === 'part') {
        const part = Number(match[2]);
        if (part >= 1) scan.claim({ start, end, flags: rule.flags, part });
      } else {
        scan.claim({ start, end, reason: rule.reason, flags: rule.flags });
      }
    }
  }
  for (const match of scan.text.matchAll(COPY)) {
    scan.claim({ start: match.index, end: match.index + match[0].length, reason: 'copy' });
  }
}

function claimPhrases(scan: Scan): void {
  for (const rule of PHRASE_RULES) {
    for (let from = 0; ;) {
      const at = scan.text.indexOf(rule.phrase, from);
      if (at === -1) break;
      from = at + rule.phrase.length;
      if (rule.flag === 'subtitled' && at > 0 && NEGATIONS.includes(scan.text[at - 1]!)) {
        // 无中文字幕: set aside whole, so that the 字幕 inside it is not found on its own.
        scan.claim({ start: at - 1, end: from, reason: 'text' });
        continue;
      }
      if (rule.unlessBefore && from < scan.text.length && rule.unlessBefore.includes(scan.text[from]!)) continue;
      scan.claim({
        start: at,
        end: from,
        reason: rule.reason,
        flags: rule.flag ? [rule.flag] : undefined,
        part: rule.part,
      });
    }
  }
}

/** Host names: `films.test`, `www.films.test`, with a scheme in front when there is one. */
function claimHosts(scan: Scan): void {
  const { text } = scan;
  if (!text.includes('.')) return;
  for (const match of text.matchAll(HOST_RUN)) {
    const run = match[0];
    if (!run.includes('.')) continue;
    const labels: Array<{ text: string; start: number }> = [];
    let offset = match.index;
    for (const part of run.split('.')) {
      labels.push({ text: part, start: offset });
      offset += part.length + 1;
    }
    const scheme = /https?:\/\/$/i.exec(text.slice(Math.max(0, match.index - 8), match.index));
    for (let i = labels.length - 1; i >= 1; i--) {
      // "films.test-JFX-204": the host ends where the hyphen starts.
      const tld = labels[i]!.text.split('-', 1)[0]!.toLowerCase();
      const name = labels[i - 1]!;
      const strong = STRONG_TLDS.has(tld);
      if (!strong && !WEAK_TLDS.has(tld)) continue;
      if (!/[A-Za-z]/.test(name.text)) continue;
      const end = labels[i]!.start + tld.length;
      // "www" may be the tail of what stands before it: "JFX-204-www.films.test".
      const third = i >= 2 ? labels[i - 2]! : null;
      const www = third !== null && /(?:^|[-_])www$/i.test(third.text);
      const before = text[end] === '@';
      const leadsRun = (www ? i - 2 : i - 1) === 0 && (!www || third!.text.length === 3);
      if (!strong && !www && !before && !(scheme && leadsRun)) continue;
      // "JFX-204.com": the code is worth more than the host it would make.
      if (!before && HYPHENATED_CODE.test(name.text)) continue;
      let start = www ? third!.start + third!.text.length - 3 : name.start;
      if (scheme && leadsRun) start = match.index - scheme[0].length;
      scan.claimFree(start, end, { reason: 'site' });
      break;
    }
  }
}

/**
 * `uploader@JFX-204`, `新片@site@JFX-204`: what stands before an `@` at the
 * start of a name says where the file came from.
 */
function claimUploader(scan: Scan, segment: Segment): void {
  let from = segment.start;
  for (let round = 0; round < 4; round++) {
    const slice = scan.text.slice(from, Math.min(segment.end, from + 256));
    const match = UPLOADER.exec(slice);
    if (!match) return;
    const name = match[1]!;
    if (HYPHENATED_CODE.test(name) || !CODE_SHAPED.test(slice.slice(match[0].length))) return;
    const start = from + match[0].length - 1 - name.length;
    scan.claimFree(start, start + name.length, { reason: 'site' });
    from += match[0].length;
  }
}

/** The bracketed group a segment starts with, if it has one: `[group] JFX-204`. */
function leadingGroup(scan: Scan, segment: Segment): Segment | null {
  const match = /^ *\[([^[\]]{1,60})\]/.exec(scan.text.slice(segment.start, segment.end));
  if (!match) return null;
  const end = segment.start + match[0].length - 1;
  return { start: end - match[1]!.length, end };
}

// ------------------------------------------------------------ candidates

type Separator = 'hyphen' | 'underscore' | 'weak' | 'none';
type LetterCase = 'upper' | 'lower' | 'mixed';

interface Chain {
  /** Suffixes that only mean something right after a code: `-C`, `A`, `-2`, glued markers. */
  readonly own: readonly Claim[];
  /** Markers and noise found anywhere that happen to follow the code directly (claim indices). */
  readonly attached: readonly number[];
  /** Letters glued to the number that mean nothing known. */
  readonly unknown: Segment | null;
}

interface Candidate {
  readonly kind: 'code' | 'content-id';
  readonly start: number;
  readonly end: number;
  /** Where the letters start. */
  readonly lettersAt: number;
  /** A code's label, or the letters of a content ID; upper case. */
  readonly label: string;
  /** The label without leading digits. */
  readonly body: string;
  /** Leading digits of a code's label. */
  readonly lead: string;
  /** What stands before the letters of a content ID. */
  readonly prefix: string;
  readonly digits: string;
  readonly number: number;
  readonly separator: Separator;
  readonly letterCase: LetterCase;
  readonly known: boolean;
  readonly innerDigits: boolean;
  readonly key: string;
  /** Label and number are apart by a dot. */
  readonly dot: boolean;
  /** ... in a name that is written with dots for spaces (`JFX.204.1080p.x264`). */
  dotted: boolean;
  segment: number;
  chain: Chain;
  whole: boolean;
  /** The score before it is cut to 0.01..0.99: what readings are ranked by. */
  likelihood: number;
}

const NO_CHAIN: Chain = { own: [], attached: [], unknown: null };

/**
 * Optional `h_` and digits, the letters, a separator or none, the number.
 * Five digits and more glued to the front (`20261213JFX-204`) are a date or
 * a counter and not part of the code.
 */
const CANDIDATE = new RegExp(
  `(^|[^A-Za-z0-9])(\\d{5,16}(?=[A-Za-z]))?(?:([A-Za-z]_)?(\\d{1,4}))?([A-Za-z]{1,8}(?:\\d{1,2}[A-Za-z]{1,4})?)${SEPARATOR}(\\d{2,7})(?!\\d)`,
  'g',
);

function separatorOf(text: string): Separator {
  if (text === '') return 'none';
  if (text.includes('-')) return 'hyphen';
  if (text.includes('_')) return 'underscore';
  return 'weak';
}

function caseOf(letters: string): LetterCase {
  if (letters === letters.toUpperCase()) return 'upper';
  return letters === letters.toLowerCase() ? 'lower' : 'mixed';
}

function isStopped(label: string, compiled: Compiled): boolean {
  return STOP_LABELS.has(label) && !compiled.known.has(label);
}

function readCandidate(match: RegExpExecArray, compiled: Compiled): Candidate | null {
  const under = match[3] ?? '';
  const lead = match[4] ?? '';
  const written = match[5]!;
  const digits = match[7]!;
  const separator = separatorOf(match[6]!);
  const at = match.index + match[1]!.length + (match[2]?.length ?? 0);
  const end = match.index + match[0].length;
  const body = written.toUpperCase();
  const letters = written.replace(/\d/g, '');
  const innerDigits = letters.length !== written.length;
  const number = Number(digits);
  const joined = lead + body;
  const base = {
    end,
    lettersAt: at + under.length + lead.length,
    body,
    digits,
    number,
    separator,
    letterCase: caseOf(letters),
    innerDigits,
    dot: match[6] === '.',
    dotted: false,
    segment: 0,
    chain: NO_CHAIN,
    whole: false,
    likelihood: 0,
  };

  // Digits, letters and a number in one word: the shape of a content ID.
  const padded = digits.length >= 5 && digits.startsWith('0');
  if (lead !== '' && separator === 'none' && !(compiled.known.has(joined) && !padded)) {
    if (innerDigits || letters.length < 2 || digits.length < 3 || isStopped(body, compiled)) return null;
    const known = compiled.known.has(body) || compiled.known.has(joined);
    if (compiled.onlyKnown && !known) return null;
    const value = (under + lead + written + digits).toLowerCase();
    return {
      ...base,
      kind: 'content-id',
      start: at,
      label: body,
      lead: '',
      prefix: (under + lead).toLowerCase(),
      known,
      key: contentIdKey(value),
    };
  }

  const label = joined;
  const known = compiled.known.has(label);
  if (!known) {
    if (compiled.onlyKnown || letters.length < 2) return null;
    if (isStopped(label, compiled) || isStopped(body, compiled)) return null;
    // A digit inside or in front of a label is only believed with a real separator.
    if ((innerDigits || lead !== '') && separator !== 'hyphen' && separator !== 'underscore') return null;
  }
  // Six digits and more: only as a number that was plainly set off as one.
  if (String(number).length >= 6 && separator !== 'hyphen') return null;
  return {
    ...base,
    kind: 'code',
    start: at + under.length,
    label,
    lead,
    prefix: '',
    known,
    key: formatCode({ label, number }),
  };
}

function readIrregular(match: RegExpExecArray): Candidate {
  const written = match[2]!;
  const digits = match[4]!;
  const label = written.toUpperCase();
  const lead = /^\d*/.exec(label)![0];
  const at = match.index + match[1]!.length;
  const number = Number(digits);
  return {
    kind: 'code',
    start: at,
    end: match.index + match[0].length,
    lettersAt: at + lead.length,
    label,
    body: label.slice(lead.length),
    lead,
    prefix: '',
    digits,
    number,
    separator: separatorOf(match[3]!),
    letterCase: caseOf(written.replace(/\d/g, '')),
    known: true,
    innerDigits: /\d/.test(label.slice(lead.length)),
    key: formatCode({ label, number }),
    dot: match[3] === '.',
    dotted: false,
    segment: 0,
    chain: NO_CHAIN,
    whole: false,
    likelihood: 0,
  };
}

/**
 * Everything code-shaped in the text. Readings may overlap ("see 118jfx00204"
 * holds `see 118` and `118jfx00204`): which of them stands is decided once
 * each has its confidence.
 */
function findCandidates(scan: Scan, compiled: Compiled): Candidate[] {
  const masked = scan.masked();
  const found: Candidate[] = [];
  if (compiled.irregular) {
    compiled.irregular.lastIndex = 0;
    for (let match; (match = compiled.irregular.exec(masked));) {
      found.push(readIrregular(match));
      compiled.irregular.lastIndex = match.index + match[1]!.length + 1;
    }
  }
  CANDIDATE.lastIndex = 0;
  for (let match; (match = CANDIDATE.exec(masked));) {
    const candidate = readCandidate(match, compiled);
    if (candidate) found.push(candidate);
    // Another reading may start inside this one.
    CANDIDATE.lastIndex = match.index + match[1]!.length + 1;
  }
  return found;
}

/** Of readings that overlap, the likeliest stands; the result is in text order. */
function settleOverlaps(candidates: readonly Candidate[], length: number): Candidate[] {
  const covered = new Uint8Array(length);
  const kept: Candidate[] = [];
  for (const candidate of [...candidates].sort(byLikelihood)) {
    if (covered.subarray(candidate.start, candidate.end).includes(1)) continue;
    covered.fill(1, candidate.start, candidate.end);
    kept.push(candidate);
  }
  return kept.sort((a, b) => a.start - b.start);
}

function byLikelihood(a: Candidate, b: Candidate): number {
  return (
    b.likelihood - a.likelihood ||
    Number(b.known) - Number(a.known) ||
    Number(a.kind === 'content-id') - Number(b.kind === 'content-id') ||
    b.segment - a.segment ||
    a.start - b.start ||
    b.end - a.end
  );
}

// ------------------------------------------------------------ the chain

const LETTER_SUFFIX = /(uc|cu|ch|c|u|[abdefgh])(?![A-Za-z0-9])/iy;
const BARE_PART = /(\d{1,2})(?![A-Za-z0-9])/y;
const UNKNOWN_SUFFIX = /[A-Za-z][A-Za-z0-9]{0,15}/y;
const CHAIN_SEPARATORS = ' -_.+,[]()';
const BRACKETS = '[](){}';
const HIGHEST_BARE_PART = 20;

function letterClaim(letters: string, start: number): Claim {
  const end = start + letters.length;
  const suffix = letters.toLowerCase();
  // UC and CU are the same pair, written either way round.
  if (suffix === 'uc' || suffix === 'cu') return { start, end, flags: ['uncut', 'subtitled'] };
  if (suffix === 'ch') return { start, end, flags: ['subtitled'] };
  if (suffix === 'c') return { start, end, flags: ['subtitled'] };
  if (suffix === 'u') return { start, end, flags: ['uncut'] };
  return { start, end, flags: ['part'], part: suffix.charCodeAt(0) - 96 };
}

function gluedToken(text: string, at: number): Claim | null {
  for (const { rule, glued } of TOKENS) {
    glued.lastIndex = at;
    const match = glued.exec(text);
    if (!match) continue;
    const end = at + match[0].length;
    if (rule.flags?.[0] !== 'part') return { start: at, end, reason: rule.reason, flags: rule.flags };
    const part = Number(match[1]);
    if (part >= 1) return { start: at, end, flags: rule.flags, part };
  }
  return null;
}

/** True when only separators and things already set aside stand between `from` and `limit`. */
function nothingFollows(scan: Scan, from: number, limit: number): boolean {
  for (let k = from; k < limit; k++) {
    if (scan.owner[k] === -1 && !CHAIN_SEPARATORS.includes(scan.text[k]!)) return false;
  }
  return true;
}

/**
 * Reads what is written directly after a code: `-C`, `A`, `-2`, `cd1`,
 * `[4K]`. `limit` is where the name ends.
 */
function walkChain(scan: Scan, from: number, limit: number): Chain {
  const { text, owner, claims } = scan;
  const own: Claim[] = [];
  const attached: number[] = [];
  let unknown: Segment | null = null;
  let at = from;
  for (;;) {
    let next = at;
    while (next < text.length && CHAIN_SEPARATORS.includes(text[next]!)) next++;
    if (next >= text.length) break;
    const separator = text.slice(at, next);
    const index = owner[next]!;
    if (index !== -1) {
      const claim = claims[index]!;
      const follows = claim.flags !== undefined || ['resolution', 'codec', 'size'].includes(claim.reason ?? '');
      if (claim.start !== next || !follows) break;
      attached.push(index);
      at = claim.end;
      continue;
    }
    const tight = separator === '' || separator === '-' || separator === '_' || separator === '.';
    if (tight || separator === ' ') {
      LETTER_SUFFIX.lastIndex = next;
      const match = LETTER_SUFFIX.exec(text);
      // "JFX-204 A.mp4" is a part; "JFX-204 A Quiet Street" is a title.
      if (match && (tight || nothingFollows(scan, next + match[0].length, limit))) {
        own.push(letterClaim(match[1]!, next));
        at = next + match[0].length;
        continue;
      }
    }
    // 上 and 下: the first and the second half, when the character stands alone.
    const half = text[next] === '上' ? 1 : text[next] === '下' ? 2 : 0;
    const alone = next + 1 >= text.length || owner[next + 1] !== -1 || !isContent(text[next + 1]!);
    if (half !== 0 && alone && (separator === ' ' || separator.length <= 1)) {
      own.push({ start: next, end: next + 1, flags: ['part'], part: half });
      at = next + 1;
      continue;
    }
    if (/^ {0,2}[-_] {0,2}$/.test(separator)) {
      BARE_PART.lastIndex = next;
      const match = BARE_PART.exec(text);
      const part = match ? Number(match[1]) : 0;
      if (match && part >= 1 && part <= HIGHEST_BARE_PART) {
        own.push({ start: next, end: next + match[0].length, flags: ['part'], part });
        at = next + match[0].length;
        continue;
      }
    }
    if (separator === '') {
      const token = gluedToken(text, next);
      if (token) {
        own.push(token);
        at = token.end;
        continue;
      }
      if (at === from) {
        UNKNOWN_SUFFIX.lastIndex = next;
        const match = UNKNOWN_SUFFIX.exec(text);
        if (match) unknown = { start: next, end: next + match[0].length };
      }
    }
    break;
  }
  return { own, attached, unknown };
}

// -------------------------------------------------------------- scoring

const BASE: Readonly<Record<Separator, Readonly<Record<LetterCase, number>>>> = {
  hyphen: { upper: 0.92, lower: 0.86, mixed: 0.8 },
  underscore: { upper: 0.78, lower: 0.66, mixed: 0.6 },
  none: { upper: 0.8, lower: 0.7, mixed: 0.42 },
  weak: { upper: 0.45, lower: 0.38, mixed: 0.3 },
};

const round = (value: number): number => Math.round(Math.min(0.99, Math.max(0.01, value)) * 100) / 100;

/** A reading with one of the shapes of `unsureShapes` is never worth more than this. */
const UNSURE_SHAPE_CAP = 0.7;
/** More digits than this (leading zeros dropped) make a long number. */
const LONG_NUMBER_DIGITS = 5;
/** More letters than this make a long label. */
const LONG_LABEL_LETTERS = 6;
const YEAR_FROM = 1950;
const YEAR_UNTIL = 2099;

/**
 * Shapes a catalogue rarely uses and other things often have: a number of
 * six or seven digits (a serial, a phone number), four digits that read as
 * a year (`XYZ-2024`), more than six letters (a word: `meeting-012`). They
 * count against a label the caller has not named; a known label is trusted.
 */
function unsureShapes(candidate: Candidate): ParseNote[] {
  if (candidate.kind !== 'code' || candidate.known) return [];
  const notes: ParseNote[] = [];
  if (candidate.body.replace(/\d/g, '').length > LONG_LABEL_LETTERS) notes.push('long-label');
  if (String(candidate.number).length > LONG_NUMBER_DIGITS) notes.push('long-number');
  else if (candidate.digits.length === 4 && candidate.number >= YEAR_FROM && candidate.number <= YEAR_UNTIL) {
    notes.push('year-like-number');
  }
  return notes;
}

function score(candidate: Candidate): number {
  const { chain } = candidate;
  let value: number;
  if (candidate.kind === 'content-id') {
    const padded = candidate.digits.length >= 5 && candidate.digits.startsWith('0');
    value = padded ? 0.9 : 0.6;
    if (candidate.prefix.includes('_')) value += 0.05;
    if (candidate.letterCase !== 'lower') value -= 0.1;
    if (candidate.whole) value += 0.1;
  } else {
    value = BASE[candidate.separator][candidate.letterCase];
    const letters = candidate.body.replace(/\d/g, '').length;
    if (letters === 2 || letters >= 7) value -= 0.1;
    else if (letters === 6) value -= 0.03;
    if (candidate.lead !== '') value -= 0.1;
    if (candidate.innerDigits) value -= 0.1;
    if (candidate.digits.length === 2) value -= 0.4;
    else if (String(candidate.number).length >= 6) value -= 0.15;
    else if (candidate.digits.length !== 3) value -= 0.04;
    const weak = candidate.separator === 'weak';
    // "trip 2026": a word and a year.
    const year = candidate.digits.length === 4 && candidate.number >= 1900 && candidate.number <= 2099;
    if (weak && year && candidate.letterCase !== 'upper') value -= 0.2;
    if (candidate.whole) value += weak ? 0.2 : 0.25;
    // Where dots stand for spaces throughout, a dot is as good a separator as any.
    else if (candidate.dotted) value += 0.2;
  }
  if (candidate.known) value += 0.3;
  if (chain.unknown) value -= chain.unknown.end - chain.unknown.start === 1 ? 0.15 : 0.35;
  if (unsureShapes(candidate).length > 0) value = Math.min(value, UNSURE_SHAPE_CAP);
  return value;
}

// ----------------------------------------------------------- the result

function evidenceOf(scan: Scan, claim: Claim): VariantEvidence[] {
  const span = sourceSpan(scan.normalized, claim.start, claim.end);
  const text = scan.text.slice(claim.start, claim.end);
  return (claim.flags ?? []).map((flag) =>
    flag === 'part' ? { flag, text, ...span, part: claim.part ?? 1 } : { flag, text, ...span },
  );
}

function ignoredOf(scan: Scan, start: number, end: number, reason: IgnoredReason, input: string): IgnoredPart {
  const span = sourceSpan(scan.normalized, start, end);
  return { text: input.slice(span.start, span.end), reason, ...span };
}

function notesOf(candidate: Candidate): Set<ParseNote> {
  const notes = new Set<ParseNote>();
  if (candidate.known) notes.add('known-label');
  if (candidate.kind === 'content-id') {
    notes.add('content-id-only');
  } else {
    if (candidate.separator === 'none') notes.add('compact');
    if (candidate.separator === 'weak') notes.add('weak-separator');
    if (candidate.digits.length === 2) notes.add('short-number');
    else if (candidate.digits.length > KEY_DIGITS && candidate.digits.startsWith('0')) notes.add('padded');
    if (candidate.lead !== '' && !candidate.known) notes.add('digit-led-label');
    for (const note of unsureShapes(candidate)) notes.add(note);
  }
  if (candidate.chain.unknown) notes.add('unknown-suffix');
  return notes;
}

function guessesOf(candidate: Candidate): string[] {
  const plain = formatCode({ label: candidate.body, number: candidate.number });
  if (candidate.kind === 'content-id') {
    const lead = candidate.prefix.replace(/^[a-z]_/, '');
    return [plain, formatCode({ label: lead + candidate.label, number: candidate.number })];
  }
  return candidate.lead !== '' && !candidate.known ? [plain] : [];
}

function codeOf(scan: Scan, candidate: Candidate): CatalogueCode {
  return {
    key: candidate.key,
    label: candidate.label,
    number: candidate.number,
    written: scan.text.slice(candidate.start, candidate.end),
  };
}

function contentIdOf(candidate: Candidate): ContentId {
  return {
    value: candidate.key.slice(CONTENT_ID_KEY_PREFIX.length),
    prefix: candidate.prefix,
    label: candidate.label,
    number: candidate.number,
  };
}

/** VR is part of some labels (`JFXVR-012`): say so, the key is not touched. */
function labelEvidence(scan: Scan, candidate: Candidate): VariantEvidence[] {
  if (!candidate.body.endsWith('VR') || candidate.body.length < 4) return [];
  const start = candidate.lettersAt;
  const end = start + candidate.body.length;
  return [{ flag: 'vr', text: scan.text.slice(start, end), ...sourceSpan(scan.normalized, start, end) }];
}

const byStart = (a: { start: number; end: number }, b: { start: number; end: number }): number =>
  a.start - b.start || a.end - b.end;

interface Assembly {
  readonly primary: Candidate;
  /** A content ID written beside the code it belongs to. */
  readonly partner: Candidate | null;
  /** Evidence with the claims written directly after the code first. */
  readonly evidence: VariantEvidence[];
  readonly ignored: IgnoredPart[];
  readonly notes: Set<ParseNote>;
  readonly confidence: number;
}

function assemble(scan: Scan, a: Assembly): ParsedCode {
  const { primary, partner } = a;
  const variant = variantFromEvidence(a.evidence);
  const parts = new Set(a.evidence.filter((e) => e.flag === 'part').map((e) => e.part));
  if (parts.size > 1) a.notes.add('conflicting-parts');
  const { evidence } = a;
  const subtitled = evidence.filter((e) => e.flag === 'subtitled');
  if (subtitled.length === 1 && subtitled[0]!.text.toLowerCase() === 'c') a.notes.add('ambiguous-c');
  if (labelEvidence(scan, primary).length > 0 && evidence.filter((e) => e.flag === 'vr').length === 1) {
    a.notes.add('vr-from-label');
  }
  const code = primary.kind === 'code' ? codeOf(scan, primary) : null;
  const contentId = primary.kind === 'content-id' ? contentIdOf(primary) : partner ? contentIdOf(partner) : null;
  return {
    key: primary.key,
    code,
    contentId,
    guesses: guessesOf(primary).filter((guess) => guess !== primary.key),
    variant,
    confidence: a.confidence,
    span: sourceSpan(scan.normalized, primary.start, primary.end),
    evidence,
    ignored: [...a.ignored].sort(byStart),
    notes: [...a.notes],
  };
}

function chainEvidence(scan: Scan, candidate: Candidate): VariantEvidence[] {
  const out: VariantEvidence[] = [];
  const claims = [...candidate.chain.own, ...candidate.chain.attached.map((index) => scan.claims[index]!)];
  for (const claim of claims.sort(byStart)) out.push(...evidenceOf(scan, claim));
  return out;
}

/** True when the letters and the number of a content ID are those of the code. */
function belongsTogether(code: Candidate, contentId: Candidate): boolean {
  if (code.number !== contentId.number) return false;
  const lead = contentId.prefix.replace(/^[a-z]_/, '');
  return code.label === contentId.label || code.label === lead + contentId.label;
}

// --------------------------------------------------------------- running

/** How many folders above the file's own name are searched for the code. */
const PATH_REACH = 3;

interface Analysis {
  readonly scan: Scan;
  readonly segments: readonly Segment[];
  readonly candidates: Candidate[];
}

function analyse(input: string, compiled: Compiled, mode: 'parse' | 'extract'): Analysis | null {
  const scan = new Scan(normalizeText(input));
  const { text } = scan;
  if (text.trim() === '') return null;

  let segments: Segment[] = [{ start: 0, end: text.length }];
  if (mode === 'parse') {
    const extension = EXTENSION.exec(text);
    if (extension && extension.index > 0) {
      scan.claim({ start: extension.index, end: extension.index + extension[0].trimEnd().length, reason: 'extension' });
    }
    if (PATH_START.test(text) || (extension !== null && /[\\/]/.test(text))) {
      segments = [];
      let from = 0;
      for (let k = 0; k <= text.length; k++) {
        if (k === text.length || text[k] === '/' || text[k] === '\\') {
          if (k > from) segments.push({ start: from, end: k });
          from = k + 1;
        }
      }
      if (segments.length === 0) return null;
    }
  }

  claimTokens(scan, compiled);
  claimPhrases(scan);
  claimHosts(scan);
  if (mode === 'parse') for (const segment of segments) claimUploader(scan, segment);

  // In a path the code is in the file's name or in a folder close above it.
  const deepest = segments.length - 1;
  const highest = Math.max(0, deepest - PATH_REACH);
  const found = findCandidates(scan, compiled).filter((candidate) => {
    candidate.segment = -1;
    for (let index = deepest; index >= highest && candidate.segment === -1; index--) {
      const segment = segments[index]!;
      if (candidate.start >= segment.start && candidate.end <= segment.end) candidate.segment = index;
    }
    return candidate.segment !== -1;
  });

  const groups = new Map<number, Segment>();
  if (mode === 'parse') {
    segments.slice(highest).forEach((segment, offset) => {
      const index = highest + offset;
      const group = leadingGroup(scan, segment);
      if (!group) return;
      const holdsCode = found.some((c) => c.start >= group.start && c.end <= group.end);
      const holdsMarker = scan.claims.some((c) => c.flags && c.start >= group.start && c.end <= group.end);
      if (holdsCode) groups.set(index, group);
      else if (!holdsMarker) scan.claimFree(group.start, group.end, { reason: 'tag' });
    });
  }

  // Content that nobody has claimed, counted up to each position.
  const free = new Int32Array(text.length + 1);
  for (let k = 0; k < text.length; k++) {
    free[k + 1] = free[k]! + (scan.owner[k] === -1 && isContent(text[k]!) ? 1 : 0);
  }
  const between = (start: number, end: number): number => free[end]! - free[start]!;

  const dotted = segments.map((segment) => {
    const name = text.slice(segment.start, segment.end);
    return !name.trim().includes(' ') && name.split('.').length > 3;
  });
  for (const candidate of found) {
    const segment = segments[candidate.segment]!;
    candidate.chain = walkChain(scan, candidate.end, segment.end);
    candidate.dotted = candidate.dot && dotted[candidate.segment]!;
    let rest = between(segment.start, segment.end) - between(candidate.start, candidate.end);
    for (const claim of candidate.chain.own) rest -= between(claim.start, claim.end);
    candidate.whole = rest === 0;
    candidate.likelihood = score(candidate) - 0.05 * (deepest - candidate.segment);
  }
  const candidates = settleOverlaps(found, text.length);

  // "[ABC-123] JFX-204": a code in the group a name starts with gives way to one after it.
  for (const [index, group] of groups) {
    const inside = candidates.filter((c) => c.segment === index && c.start >= group.start && c.end <= group.end);
    for (const candidate of inside) {
      const rival = (other: Candidate): boolean =>
        other.segment === index && other.key !== candidate.key && other.start >= group.end;
      if (candidates.some(rival)) candidate.likelihood -= 0.15;
    }
  }
  return { scan, segments, candidates };
}

/** Below this a reading is more likely wrong than right, and is not returned unless asked for. */
const DEFAULT_CONFIDENCE = 0.5;

function threshold(options: ParseOptions, fallback: number): number {
  const value = options.minConfidence;
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/**
 * Reads the one code a text is about: something a person typed, a file
 * name with or without its folders, a page title. Of several code-shaped
 * words the most likely is chosen. Variant markers are read from the whole
 * name; everything else is listed in `ignored`. Returns null when nothing
 * in the text is likely enough to be a code.
 */
export function parseCode(input: string, options: ParseOptions = {}): ParsedCode | null {
  return parseWith(input, options, threshold(options, DEFAULT_CONFIDENCE));
}

function parseWith(input: string, options: ParseOptions, least: number): ParsedCode | null {
  if (typeof input !== 'string' || input === '') return null;
  const analysis = analyse(input, compile(options), 'parse');
  if (!analysis || analysis.candidates.length === 0) return null;
  const { scan, segments, candidates } = analysis;

  const ranked = [...candidates].sort(byLikelihood);
  let primary = ranked[0]!;
  let partner: Candidate | null = null;
  let confidence = round(primary.likelihood);
  if (primary.kind === 'content-id') {
    const code = ranked.find((c) => c.kind === 'code' && belongsTogether(c, primary));
    if (code) [primary, partner] = [code, primary];
  } else {
    partner = ranked.find((c) => c.kind === 'content-id' && belongsTogether(primary, c)) ?? null;
  }

  const notes = notesOf(primary);
  if (partner) notes.delete('content-id-only');
  const repeats: Candidate[] = [];
  const rivals: Candidate[] = [];
  for (const other of candidates) {
    if (other === primary || other === partner) continue;
    const again = other.key === primary.key || (partner !== null && other.key === partner.key);
    (again ? repeats : rivals).push(other);
  }
  if (rivals.some((c) => c.likelihood >= 0.5 && round(c.likelihood) >= confidence - 0.25)) {
    notes.add('competing-code');
    confidence = round(confidence * 0.85);
  }
  if (confidence < least) return null;

  // What the name says counts from the highest folder that carries the code.
  let top = primary.segment;
  for (const other of partner ? [partner, ...repeats] : repeats) top = Math.min(top, other.segment);
  const scopeStart = segments[top]!.start;
  const inScope = (start: number): boolean => start >= scopeStart;

  const taken = new Uint8Array(scan.text.length);
  const ignored: IgnoredPart[] = [];
  const direct: VariantEvidence[] = [...chainEvidence(scan, primary), ...labelEvidence(scan, primary)];
  const used = new Set<Claim>(primary.chain.attached.map((index) => scan.claims[index]!));
  taken.fill(1, primary.start, primary.end);
  for (const claim of primary.chain.own) {
    taken.fill(1, claim.start, claim.end);
    if (claim.reason) ignored.push(ignoredOf(scan, claim.start, claim.end, claim.reason, input));
  }
  if (primary.chain.unknown) {
    const { start, end } = primary.chain.unknown;
    taken.fill(1, start, end);
    ignored.push(ignoredOf(scan, start, end, 'suffix', input));
  }
  const further: VariantEvidence[] = [];
  for (const repeat of [...(partner ? [partner] : []), ...repeats]) {
    if (!inScope(repeat.start)) continue;
    taken.fill(1, repeat.start, repeat.end);
    if (repeat !== partner) ignored.push(ignoredOf(scan, repeat.start, repeat.end, 'other-code', input));
    // The same code written again may carry the suffix: "JFX-204-C/JFX-204.mp4".
    for (const claim of repeat.chain.own) {
      taken.fill(1, claim.start, claim.end);
      further.push(...evidenceOf(scan, claim));
    }
  }
  for (const rival of rivals) {
    // An unlikely reading ("night 100" in a title) stays what it is: text.
    if (!inScope(rival.start) || rival.likelihood < 0.5) continue;
    taken.fill(1, rival.start, rival.end);
    ignored.push(ignoredOf(scan, rival.start, rival.end, 'other-code', input));
  }
  for (const claim of scan.claims) {
    if (!inScope(claim.start)) continue;
    if (claim.flags && !used.has(claim)) further.push(...evidenceOf(scan, claim));
    else if (claim.reason) ignored.push(ignoredOf(scan, claim.start, claim.end, claim.reason, input));
  }
  if (scopeStart > 0) ignored.push(ignoredOf(scan, 0, scopeStart, 'path', input));

  // Whatever is left is text: usually the title.
  const { text, owner } = scan;
  for (let k = scopeStart; k < text.length;) {
    if (owner[k] !== -1 || taken[k] === 1) {
      k++;
      continue;
    }
    let end = k;
    while (end < text.length && owner[end] === -1 && taken[end] !== 1 && !BRACKETS.includes(text[end]!)) end++;
    if (end === k) end++;
    let from = k;
    let to = end;
    while (from < to && !isContent(text[from]!)) from++;
    while (to > from && !isContent(text[to - 1]!)) to--;
    if (to > from) ignored.push(ignoredOf(scan, from, to, 'text', input));
    k = end;
  }

  return assemble(scan, {
    primary,
    partner,
    evidence: [...direct, ...further.sort(byStart)],
    ignored,
    notes,
    confidence,
  });
}

/**
 * Every code in a longer text, in the order they stand. Each comes with the
 * variant written directly after it (`JFX-204-C`, `JFX-204 4K`) and nothing
 * else: markers elsewhere in the text belong to no code in particular.
 */
export function extractCodes(text: string, options: ParseOptions = {}): ParsedCode[] {
  if (typeof text !== 'string' || text === '') return [];
  const analysis = analyse(text, compile(options), 'extract');
  if (!analysis) return [];
  const { scan, candidates } = analysis;
  const least = threshold(options, DEFAULT_CONFIDENCE);
  const out: ParsedCode[] = [];
  for (const candidate of candidates) {
    const confidence = round(candidate.likelihood);
    if (confidence < least) continue;
    const unknown = candidate.chain.unknown;
    out.push(
      assemble(scan, {
        primary: candidate,
        partner: null,
        evidence: [...chainEvidence(scan, candidate), ...labelEvidence(scan, candidate)],
        ignored: unknown ? [ignoredOf(scan, unknown.start, unknown.end, 'suffix', text)] : [],
        notes: notesOf(candidate),
        confidence,
      }),
    );
  }
  return out;
}

/** The first plausible code in a text, or null. See `extractCodes`. */
export function extractCode(text: string, options: ParseOptions = {}): ParsedCode | null {
  return extractCodes(text, options)[0] ?? null;
}

/**
 * The canonical key of a code a person typed: `jfx204` → `JFX-204`. Null
 * for anything that is not plainly one code (a content ID included).
 */
export function normalizeCode(text: string, options: ParseOptions = {}): string | null {
  const parsed = parseWith(text, options, threshold(options, DEFAULT_CONFIDENCE));
  return parsed && !parsed.notes.includes('competing-code') ? (parsed.code?.key ?? null) : null;
}
