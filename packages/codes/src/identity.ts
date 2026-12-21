import { CONTENT_ID_KEY_PREFIX, contentIdKey, formatCode, parseCode } from './parse';
import type { CatalogueCode, ContentIdLinks, ParseNote, ParsedCode, ParseOptions, VariantEvidence } from './types';
import { compareVariants, variantFromEvidence, variantKey } from './variant';

/*
 * Equality and grouping. Two readings are the same work when their keys are
 * equal; they are the same variant when, on top of that, their variants
 * are. A content ID equals a code only through a link that somebody looked
 * up, never because its letters and number happen to agree.
 */

/** A reading, or a text to be read with `parseCode`. */
export type CodeLike = string | ParsedCode;

export interface IdentityOptions {
  /** Which code each content ID belongs to, as far as it is known. */
  readonly links?: ContentIdLinks;
  /** How texts are read. Readings that are passed in are taken as they are. */
  readonly parse?: ParseOptions;
}

function read(value: CodeLike | null | undefined, options: IdentityOptions): ParsedCode | null {
  if (typeof value === 'string') return parseCode(value, options.parse);
  return value ?? null;
}

/** A key with its label and number apart: `JFX-204`, `jfx-0204`, `T28-123`. */
const SPLIT_KEY = /^([0-9A-Za-z]{1,16})-(\d{1,15})$/;

/**
 * The key a link names, written the canonical way: `jfx-0204` is `JFX-204`
 * and `CID:118JFX00204` is `cid:118jfx00204`. A text without a hyphen
 * between label and number cannot be taken apart safely (`T28123`) and is
 * passed on as it was given.
 */
function canonicalKey(key: string): string | null {
  const text = key.trim();
  if (text === '') return null;
  if (text.toLowerCase().startsWith(CONTENT_ID_KEY_PREFIX)) {
    const value = text.slice(CONTENT_ID_KEY_PREFIX.length).trim();
    return value === '' ? null : contentIdKey(value);
  }
  const split = SPLIT_KEY.exec(text);
  return split ? formatCode({ label: split[1]!, number: Number(split[2]) }) : text;
}

function lookUp(links: ContentIdLinks | undefined, contentId: string): string | null {
  if (!links) return null;
  const key = typeof links === 'function' ? links(contentId) : links.get(contentId);
  return typeof key === 'string' ? canonicalKey(key) : null;
}

/** The code a canonical key names, for a group that is known through a link only. */
function codeOfKey(key: string): CatalogueCode | null {
  const split = SPLIT_KEY.exec(key);
  if (!split || key !== formatCode({ label: split[1]!, number: Number(split[2]) })) return null;
  return { key, label: split[1]!, number: Number(split[2]), written: key };
}

/**
 * The key a reading is filed under: its code's key; for a content ID the
 * key of the code it is linked to, and `cid:<content id>` while nothing is
 * known about it. Null when a text holds no code.
 */
export function workKey(value: CodeLike | null | undefined, options: IdentityOptions = {}): string | null {
  const parsed = read(value, options);
  if (!parsed) return null;
  if (parsed.code) return parsed.code.key;
  return (parsed.contentId && lookUp(options.links, parsed.contentId.value)) ?? parsed.key;
}

/** Same work, whatever the variant. `JFX-204-C` and `jfx204 4K` are. */
export function sameWork(a: CodeLike, b: CodeLike, options: IdentityOptions = {}): boolean {
  const left = workKey(a, options);
  return left !== null && left === workKey(b, options);
}

/** Same work in the same variant: the two could stand in for each other. */
export function sameVariant(a: CodeLike, b: CodeLike, options: IdentityOptions = {}): boolean {
  const left = read(a, options);
  const right = read(b, options);
  if (!left || !right || workKey(left, options) !== workKey(right, options)) return false;
  return variantKey(left.variant) === variantKey(right.variant);
}

/**
 * How two readings stand to each other.
 * - `same-variant`: the same work in the same variant
 * - `same-work`: the same work, different variants
 * - `possibly-same`: one may be filed under the other's key (a content ID
 *   and the code its letters would make): look it up before treating them
 *   as one
 * - `different`: anything else, also when either holds no code
 */
export type CodeRelation = 'same-variant' | 'same-work' | 'possibly-same' | 'different';

export function relateCodes(a: CodeLike, b: CodeLike, options: IdentityOptions = {}): CodeRelation {
  const left = read(a, options);
  const right = read(b, options);
  if (!left || !right) return 'different';
  const leftKey = workKey(left, options)!;
  const rightKey = workKey(right, options)!;
  if (leftKey === rightKey) {
    return variantKey(left.variant) === variantKey(right.variant) ? 'same-variant' : 'same-work';
  }
  const leftKeys = new Set([leftKey, ...left.guesses]);
  const hinted = [rightKey, ...right.guesses].some((key) => leftKeys.has(key));
  return hinted ? 'possibly-same' : 'different';
}

function labelOf(parsed: ParsedCode): string {
  return parsed.code?.label ?? parsed.contentId?.label ?? '';
}

function numberOf(parsed: ParsedCode): number {
  return parsed.code?.number ?? parsed.contentId?.number ?? 0;
}

/**
 * Orders readings for a list: by label, then number, codes before content
 * IDs, then the plain release before its variants and parts in order.
 * Texts that hold no code go last.
 */
export function compareCodes(a: CodeLike, b: CodeLike, options: IdentityOptions = {}): number {
  const left = read(a, options);
  const right = read(b, options);
  if (!left || !right) return Number(!left) - Number(!right);
  const leftLabel = labelOf(left);
  const rightLabel = labelOf(right);
  if (leftLabel !== rightLabel) return leftLabel < rightLabel ? -1 : 1;
  return (
    numberOf(left) - numberOf(right) ||
    Number(left.code === null) - Number(right.code === null) ||
    (left.key === right.key ? 0 : left.key < right.key ? -1 : 1) ||
    compareVariants(left.variant, right.variant)
  );
}

/**
 * The links a set of readings states by itself: a name that carries both a
 * code and a content ID (`JFX-204 (118jfx00204).mp4`) says they belong
 * together. A content ID seen with two different codes is left out.
 */
export function collectLinks(readings: Iterable<ParsedCode>): Map<string, string> {
  const links = new Map<string, string>();
  const disputed = new Set<string>();
  for (const parsed of readings) {
    if (!parsed.code || !parsed.contentId) continue;
    const { value } = parsed.contentId;
    const known = links.get(value);
    if (known !== undefined && known !== parsed.code.key) disputed.add(value);
    else links.set(value, parsed.code.key);
  }
  for (const value of disputed) links.delete(value);
  return links;
}

const LETTER_PART = /^[a-h]$/i;

function withThirdPart(parsed: ParsedCode): ParsedCode {
  const evidence: VariantEvidence[] = parsed.evidence.map((item) =>
    item.flag === 'subtitled' && item.text.toLowerCase() === 'c' ? { ...item, flag: 'part', part: 3 } : item,
  );
  const notes: ParseNote[] = parsed.notes.filter((note) => note !== 'ambiguous-c');
  return { ...parsed, evidence, variant: variantFromEvidence(evidence), notes: [...notes, 'c-read-as-part'] };
}

/**
 * Settles the trailing C. On its own, `JFX-204C` reads as "subtitled". In a
 * set where the same work also comes as part A and part B (or as part D),
 * the C is the third part, and that is how it is returned. Everything else
 * comes back unchanged and in the same order.
 */
export function reconcileParts(readings: readonly ParsedCode[], options: IdentityOptions = {}): ParsedCode[] {
  const letters = new Map<string, Set<number>>();
  for (const parsed of readings) {
    const key = workKey(parsed, options)!;
    for (const item of parsed.evidence) {
      if (item.flag !== 'part' || item.part === undefined || !LETTER_PART.test(item.text)) continue;
      let seen = letters.get(key);
      if (!seen) letters.set(key, (seen = new Set()));
      seen.add(item.part);
    }
  }
  return readings.map((parsed) => {
    if (!parsed.notes.includes('ambiguous-c') || parsed.variant.part !== null) return parsed;
    const seen = letters.get(workKey(parsed, options)!);
    const third = seen !== undefined && ((seen.has(1) && seen.has(2)) || seen.has(4));
    return third ? withThirdPart(parsed) : parsed;
  });
}

export interface WorkMember<T> {
  readonly item: T;
  readonly parsed: ParsedCode;
  /** `variantKey(parsed.variant)`: equal for members that are the same variant. */
  readonly variant: string;
}

export interface WorkGroup<T> {
  /** The work's key: a code's key, or `cid:<content id>`. */
  readonly key: string;
  /** Null when the group is known by content ID only. */
  readonly code: CatalogueCode | null;
  /** Every content ID met in the group, in order of appearance. */
  readonly contentIds: readonly string[];
  /** The plain release first, then variants; parts in order; otherwise as given. */
  readonly members: ReadonlyArray<WorkMember<T>>;
}

export interface WorkGrouping<T> {
  /** In order of first appearance. */
  readonly groups: ReadonlyArray<WorkGroup<T>>;
  /** Items that hold no code. */
  readonly unrecognised: readonly T[];
}

/**
 * Puts items of the same work together and keeps their variants apart.
 * `read` says where an item's code is: a text to parse or a reading. A
 * content ID joins the code it is linked to, by `options.links` or by a
 * name in the same set that carries both; a trailing C is settled against
 * its siblings (`reconcileParts`).
 */
export function groupByWork(
  items: readonly CodeLike[],
  read?: undefined,
  options?: IdentityOptions,
): WorkGrouping<CodeLike>;
export function groupByWork<T>(
  items: readonly T[],
  read: (item: T) => CodeLike | null | undefined,
  options?: IdentityOptions,
): WorkGrouping<T>;
export function groupByWork<T>(
  items: readonly T[],
  readItem?: (item: T) => CodeLike | null | undefined,
  options: IdentityOptions = {},
): WorkGrouping<T> {
  const recognised: Array<{ item: T; parsed: ParsedCode }> = [];
  const unrecognised: T[] = [];
  for (const item of items) {
    const parsed = read(readItem ? readItem(item) : (item as CodeLike), options);
    if (parsed) recognised.push({ item, parsed });
    else unrecognised.push(item);
  }

  const stated = collectLinks(recognised.map((entry) => entry.parsed));
  const links: ContentIdLinks = (contentId) => lookUp(options.links, contentId) ?? stated.get(contentId);
  const linked: IdentityOptions = { ...options, links };
  const settled = reconcileParts(
    recognised.map((entry) => entry.parsed),
    linked,
  );

  const groups = new Map<string, { code: CatalogueCode | null; contentIds: string[]; members: WorkMember<T>[] }>();
  settled.forEach((parsed, index) => {
    const key = workKey(parsed, linked)!;
    let group = groups.get(key);
    if (!group) groups.set(key, (group = { code: null, contentIds: [], members: [] }));
    group.code ??= parsed.code;
    const contentId = parsed.contentId?.value;
    if (contentId !== undefined && !group.contentIds.includes(contentId)) group.contentIds.push(contentId);
    group.members.push({ item: recognised[index]!.item, parsed, variant: variantKey(parsed.variant) });
  });

  return {
    groups: [...groups].map(([key, group]) => ({
      key,
      // Known through a link only: the key itself says which code it is.
      code: group.code ?? codeOfKey(key),
      contentIds: group.contentIds,
      // Array.prototype.sort is stable: equal variants stay in the order given.
      members: group.members.sort((a, b) => compareVariants(a.parsed.variant, b.parsed.variant)),
    })),
    unrecognised,
  };
}

/** `cid:118jfx00204` → `118jfx00204`; null for the key of a code. */
export function contentIdOfKey(key: string): string | null {
  const probe = contentIdKey('');
  return key.startsWith(probe) && key.length > probe.length ? key.slice(probe.length) : null;
}
