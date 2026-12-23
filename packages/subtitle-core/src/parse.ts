import { parseTimecode } from './timecode';
import type { Cue, LanguageCode } from './types';

export type SubtitleFormat = 'srt' | 'vtt';

export type DiagnosticCode =
  | 'missing-header'
  | 'missing-timing'
  | 'bad-timecode'
  | 'negative-duration'
  | 'zero-duration'
  | 'empty-cue'
  | 'missing-separator'
  | 'orphan-text'
  | 'out-of-order';

export interface Diagnostic {
  /** `error`: something was dropped. `warning`: it was repaired or kept. */
  readonly severity: 'error' | 'warning';
  readonly code: DiagnosticCode;
  /** 1-based line in the input. */
  readonly line: number;
  readonly message: string;
}

export interface ParsedCue {
  readonly start: number;
  readonly end: number;
  /** Plain text; lines separated by '\n'; inline tags removed. */
  readonly text: string;
  /** Cue identifier (WebVTT) or counter (SubRip), when present. */
  readonly id?: string;
  /** WebVTT cue settings or SubRip coordinates, verbatim. */
  readonly settings?: string;
}

export interface ParseResult {
  readonly format: SubtitleFormat;
  /** Sorted by start. */
  readonly cues: ParsedCue[];
  readonly diagnostics: Diagnostic[];
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  lrm: '‎',
  rlm: '‏',
};

/*
 * Tags the two formats define. Plain tags may carry WebVTT classes (`<b.loud>`);
 * only the annotated ones take free text after a space (`<v Speaker>`,
 * `<font color=...>`). Anything else in angle brackets is running text.
 */
const TAG =
  /<\/?(?:(?:i|b|u|s|ruby|rt|rp)(?:\.[^\s<>]*)?|(?:c|v|lang|font|span)(?:[.\s][^<>]*)?)>|<(?:\d+:)?\d{1,2}:\d{2}(?:[.,]\d{1,3})?>/gi;

/**
 * Removes inline markup and decodes entities: `<i>`, `<b>`, `<u>`, `<s>`,
 * `<font ...>`, `<span ...>`, WebVTT class, voice, language, ruby and
 * timestamp tags, and SubRip-style `{\\an8}` override blocks. Ruby readings
 * (`<rt>`, `<rp>`) are dropped with their content. Text that only looks like
 * a tag (`a <3 b> c`, an unknown element) is left alone.
 */
export function stripInlineTags(text: string): string {
  return text
    .replace(/\{\\[^}]*\}/g, '')
    .replace(/<rt\b[^>]*>[\s\S]*?<\/rt>/gi, '')
    .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '')
    .replace(TAG, '')
    .replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, name: string) => {
      if (name[0] === '#') {
        const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    });
}

function cleanText(lines: string[]): string {
  return stripInlineTags(lines.join('\n'))
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .join('\n');
}

const TIMING = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)(?:\s+(.*?))?\s*$/;
const looksLikeTiming = (line: string) => line.includes('-->');
const isBlank = (line: string) => line.trim() === '';

function toLines(input: string): string[] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .split('\n');
}

interface Draft {
  start: number;
  end: number;
  lines: string[];
  id?: string;
  settings?: string;
  line: number;
}

function parseBlocks(input: string, format: SubtitleFormat): ParseResult {
  const lines = toLines(input);
  const diagnostics: Diagnostic[] = [];
  const drafts: Draft[] = [];
  const report = (severity: Diagnostic['severity'], code: DiagnosticCode, index: number, message: string) =>
    diagnostics.push({ severity, code, line: index + 1, message });

  let i = 0;
  const skipBlock = () => {
    while (i < lines.length && !isBlank(lines[i]!)) i++;
  };

  /** Whether the next non-blank line at or after `from` is a timing line. */
  const nextBlockIsTiming = (from: number) => {
    let j = from;
    while (j < lines.length && isBlank(lines[j]!)) j++;
    return j < lines.length && looksLikeTiming(lines[j]!);
  };

  /** Whether the non-blank lines starting at `from` contain a timing line (then they are a cue). */
  const blockHasTiming = (from: number) => {
    for (let j = from; j < lines.length && !isBlank(lines[j]!); j++) {
      if (looksLikeTiming(lines[j]!)) return true;
    }
    return false;
  };

  if (format === 'vtt') {
    while (i < lines.length && isBlank(lines[i]!)) i++;
    if (i < lines.length && /^WEBVTT(?:[ \t]|$)/.test(lines[i]!)) {
      // The signature line and any header lines below it, up to a blank line.
      // A timing line ends the header early: the first cue is not separated.
      i++;
      while (i < lines.length && !isBlank(lines[i]!)) {
        const cueStarts = looksLikeTiming(lines[i]!) ? i : looksLikeTiming(lines[i + 1] ?? '') ? i + 1 : -1;
        if (cueStarts !== -1) {
          report(
            'warning',
            'missing-separator',
            cueStarts,
            'The first cue is not separated from the header by a blank line.',
          );
          break;
        }
        i++;
      }
    } else {
      report('warning', 'missing-header', Math.min(i, lines.length - 1), 'The file does not start with WEBVTT.');
    }
  }

  while (i < lines.length) {
    if (isBlank(lines[i]!)) {
      i++;
      continue;
    }
    const first = lines[i]!;

    // A comment, style or region block. A block with a timing line is a cue,
    // whatever its identifier says (`NOTE` is a legal cue identifier).
    if (format === 'vtt' && /^(?:NOTE(?:[ \t]|$)|STYLE[ \t]*$|REGION[ \t]*$)/.test(first) && !blockHasTiming(i)) {
      skipBlock();
      continue;
    }

    let id: string | undefined;
    if (!looksLikeTiming(first)) {
      const following = lines[i + 1];
      if (following !== undefined && looksLikeTiming(following)) {
        id = first.trim();
        i++;
      } else {
        const previous = drafts[drafts.length - 1];
        const blockStart = i;
        const orphan: string[] = [];
        while (i < lines.length && !isBlank(lines[i]!) && !looksLikeTiming(lines[i]!)) orphan.push(lines[i++]!);
        // A counter followed directly by the next timing line belongs to that cue.
        if (i < lines.length && looksLikeTiming(lines[i]!) && orphan.length > 0) {
          i--;
          orphan.pop();
        }
        if (orphan.length === 0) continue;
        // A counter left alone between blank lines belongs to the cue below it, not to the text above.
        if (format === 'srt' && orphan.every((line) => /^\s*\d+\s*$/.test(line)) && nextBlockIsTiming(i)) continue;
        if (format === 'srt' && previous) {
          previous.lines.push(...orphan);
          report('warning', 'orphan-text', blockStart, 'Text after a blank line was joined to the previous cue.');
        } else {
          report('error', 'missing-timing', blockStart, 'A block has no timing line and was skipped.');
        }
        continue;
      }
    }

    const timingAt = i;
    const timing = TIMING.exec(lines[i]!);
    const start = timing ? parseTimecode(timing[1]!) : null;
    const end = timing ? parseTimecode(timing[2]!) : null;
    i++;
    if (start === null || end === null) {
      report('error', 'bad-timecode', timingAt, 'The timing line could not be read; the cue was skipped.');
      while (i < lines.length && !isBlank(lines[i]!) && !looksLikeTiming(lines[i]!)) i++;
      continue;
    }

    const text: string[] = [];
    while (i < lines.length && !isBlank(lines[i]!)) {
      if (looksLikeTiming(lines[i]!)) {
        // The blank line between two cues is missing. The line just collected
        // is the next cue's identifier when it looks like one.
        const last = text[text.length - 1];
        if (last !== undefined && /^\s*\d+\s*$/.test(last)) {
          text.pop();
          i--;
        }
        report('warning', 'missing-separator', i, 'Two cues are not separated by a blank line.');
        break;
      }
      text.push(lines[i]!);
      i++;
    }

    const settings = timing?.[3]?.trim();
    drafts.push({
      start,
      end,
      lines: text,
      line: timingAt,
      ...(id !== undefined && id !== '' ? { id } : {}),
      ...(settings ? { settings } : {}),
    });
  }

  const cues: ParsedCue[] = [];
  let outOfOrder = false;
  let previousStart = -Infinity;
  for (const draft of drafts) {
    if (draft.end < draft.start) {
      report('error', 'negative-duration', draft.line, 'A cue ends before it starts and was skipped.');
      continue;
    }
    if (draft.end === draft.start) {
      report('warning', 'zero-duration', draft.line, 'A cue has no duration and was skipped.');
      continue;
    }
    const text = cleanText(draft.lines);
    if (text === '') {
      report('warning', 'empty-cue', draft.line, 'A cue has no text and was skipped.');
      continue;
    }
    if (draft.start < previousStart) {
      outOfOrder = true;
      report('warning', 'out-of-order', draft.line, 'A cue starts before the one above it; cues were sorted.');
    }
    previousStart = Math.max(previousStart, draft.start);
    cues.push({
      start: draft.start,
      end: draft.end,
      text,
      ...(draft.id !== undefined ? { id: draft.id } : {}),
      ...(draft.settings !== undefined ? { settings: draft.settings } : {}),
    });
  }
  if (outOfOrder) cues.sort((a, b) => a.start - b.start || a.end - b.end);
  diagnostics.sort((a, b) => a.line - b.line);
  return { format, cues, diagnostics };
}

/** Parses SubRip. Never throws: problems are returned as diagnostics. */
export function parseSrt(input: string): ParseResult {
  return parseBlocks(input, 'srt');
}

/** Parses WebVTT. Never throws: problems are returned as diagnostics. */
export function parseVtt(input: string): ParseResult {
  return parseBlocks(input, 'vtt');
}

/** Guesses the format from the content first, then from the file name. */
export function detectFormat(input: string, filename?: string): SubtitleFormat | null {
  const head = (input.charCodeAt(0) === 0xfeff ? input.slice(1) : input).trimStart();
  if (/^WEBVTT(?:\s|$)/.test(head)) return 'vtt';
  const extension = filename?.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (extension === 'vtt') return 'vtt';
  if (extension === 'srt') return 'srt';
  return head.includes('-->') ? 'srt' : null;
}

/**
 * The most text a file may have to be imported, in bytes of UTF-8. The
 * request that carries it may have 1 MiB, with what JSON adds for every line
 * break: a larger one is cut off and gets no answer to go by.
 */
export const MAX_FILE_BYTES = 850_000;

/** Parses a subtitle file of either format; null when it is neither. */
export function parseSubtitles(input: string, filename?: string): ParseResult | null {
  const format = detectFormat(input, filename);
  if (format === null) return null;
  return format === 'vtt' ? parseVtt(input) : parseSrt(input);
}

/** Turns parsed single-language cues into package cues. */
export function toCues(parsed: readonly ParsedCue[], language: LanguageCode): Cue[] {
  return parsed.map((cue) => ({ start: cue.start, end: cue.end, text: { [language]: cue.text } }));
}
