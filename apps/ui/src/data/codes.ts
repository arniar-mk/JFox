import { extractCodes, normalizeCode, parseCode, variantFromEvidence, variantKey, type ParsedCode } from '@jfox/codes';

/*
 * Catalogue codes through @jfox/codes: what a person types (`jfx204`,
 * `JFX-00204`, `[字幕组]JFX-204-C`) becomes the canonical key the catalogue
 * files the work under (`JFX-204`), and how the release differs (`-C`:
 * subtitled) stays beside the key as a variant, never inside it.
 */

/** A code read out of a request: its key, where it stands, and the variant written directly after it. */
export interface CodeMention {
  /** Canonical: `JFX-204`. */
  readonly key: string;
  /** `[start, end)` in UTF-16 units of the text: the code and the variant glued to it (`JFX-204-C`). */
  readonly start: number;
  readonly end: number;
  /** The variant's key (`sub`, `uncut+sub`, `cd2`), `''` for the plain release. */
  readonly variant: string;
}

/** How sure a reading must be to count: the library's "act on it" band, its "offer it" band for a label the catalogue has. */
const SURE = 0.8;
const SURE_KNOWN_LABEL = 0.5;

/** The labels of a catalogue's codes (`JFX`): codes with these are read wherever they stand. */
export function codeLabels(codes: Iterable<string | null>): string[] {
  const labels = new Set<string>();
  for (const code of codes) {
    const label = code === null ? null : parseCode(code, { minConfidence: 0 })?.code?.label;
    if (label) labels.add(label);
  }
  return [...labels].sort();
}

/** The canonical key of a code as typed (`jfx00204` → `JFX-204`), or `null` when the text is not one code. */
export function canonicalCode(text: string, labels: readonly string[] = []): string | null {
  return normalizeCode(text, { labels });
}

/** Whether two spellings name the same catalogue code (`JFX-00204`, `jfx204`, `JFX-204`). */
export function sameCode(a: string | null, b: string | null, labels: readonly string[] = []): boolean {
  if (a === null || b === null) return false;
  return (canonicalCode(a, labels) ?? a) === (canonicalCode(b, labels) ?? b);
}

const sure = (reading: ParsedCode, labels: ReadonlySet<string>): boolean =>
  reading.code !== null && reading.confidence >= (labels.has(reading.code.label) ? SURE_KNOWN_LABEL : SURE);

/**
 * The variant evidence glued to a code: right after its number, or after one
 * `-`, `_` or `.` (`JFX-204C`, `JFX-204-C`, `JFX-204-A-C`). A marker after a
 * space is a word of the request (`JFX-204 中文字幕` asks for Chinese
 * subtitles), not a variant.
 */
function glued(text: string, reading: ParsedCode): { end: number; variant: string } {
  let cursor = reading.span.end;
  const taken: (typeof reading.evidence)[number][] = [];
  for (const evidence of [...reading.evidence].sort((a, b) => a.start - b.start)) {
    if (evidence.start < cursor) {
      // Two flags read from the same letters (`UC`: uncut and subtitled).
      if (taken.some((t) => t.start === evidence.start)) taken.push(evidence);
      continue;
    }
    if (!/^[-_.]?$/.test(text.slice(cursor, evidence.start))) break;
    taken.push(evidence);
    cursor = evidence.end;
  }
  return { end: cursor, variant: variantKey(variantFromEvidence(taken)) };
}

/** Every catalogue code in running text, in text order, with the variant glued to each. */
export function findCodes(text: string, labels: readonly string[] = []): CodeMention[] {
  const known = new Set(labels);
  return extractCodes(text, { labels }).flatMap((reading) => {
    if (!sure(reading, known)) return [];
    const { end, variant } = glued(text, reading);
    return [{ key: reading.key, start: reading.span.start, end, variant }];
  });
}

/**
 * What surrounds a code that is not part of the request: a bracketed tag in
 * front of it (`[字幕组]`), a site, an extension, a resolution. Only when the
 * text holds a code; `[start, end)` spans.
 */
export function setAside(text: string, labels: readonly string[] = []): Array<readonly [number, number]> {
  const reading = parseCode(text, { labels });
  if (!reading || !sure(reading, new Set(labels))) return [];
  return reading.ignored
    .filter((part) => part.reason !== 'text' && part.reason !== 'other-code')
    .map((part) => [part.start, part.end] as const);
}
