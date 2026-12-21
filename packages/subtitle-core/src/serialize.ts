import { formatVttTime } from './timecode';
import type { Cue, LanguageCode } from './types';

export interface VttCueInput {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  readonly id?: string;
  readonly settings?: string;
}

export interface SerializeVttOptions {
  /** Text after `WEBVTT` on the first line (single line). */
  readonly header?: string;
  /** Write cue identifiers when cues carry them. Default true. */
  readonly ids?: boolean;
}

const escapeText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Writes WebVTT. Text is escaped, blank lines inside a cue are removed (they
 * would end the cue), cues without text or duration are left out, and an
 * identifier that could be read as `NOTE`, `STYLE`, `REGION` or a timing
 * line is not written.
 */
export function serializeVtt(cues: readonly VttCueInput[], options: SerializeVttOptions = {}): string {
  const header = options.header
    ?.replace(/[\r\n]+/g, ' ')
    .replace(/-->/g, '->')
    .trim();
  const blocks: string[] = [header ? `WEBVTT ${header}` : 'WEBVTT'];
  const withIds = options.ids ?? true;
  for (const cue of cues) {
    const text = cue.text
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '')
      .map(escapeText)
      .join('\n');
    if (text === '' || !(cue.end > cue.start)) continue;
    const lines: string[] = [];
    const id = cue.id?.replace(/[\r\n]+/g, ' ').trim();
    // An identifier that reads as a block keyword or a timing line would change what the file means.
    if (withIds && id && !id.includes('-->') && !/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/.test(id)) lines.push(id);
    const settings = cue.settings?.replace(/[\r\n]+/g, ' ').trim();
    lines.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}${settings ? ` ${settings}` : ''}`);
    lines.push(text);
    blocks.push(lines.join('\n'));
  }
  return blocks.join('\n\n') + '\n';
}

/**
 * Flattens package cues to single-track text. With several languages the
 * lines are stacked in the given order; cues with none of them are dropped.
 */
export function cuesToVttInput(cues: readonly Cue[], languages: LanguageCode | readonly LanguageCode[]): VttCueInput[] {
  const order = typeof languages === 'string' ? [languages] : languages;
  const out: VttCueInput[] = [];
  for (const cue of cues) {
    const text = order
      .map((language) => cue.text[language])
      .filter((line): line is string => typeof line === 'string' && line.trim() !== '')
      .join('\n');
    if (text !== '') out.push({ start: cue.start, end: cue.end, text });
  }
  return out;
}

/** Serialises package cues in one or more languages as WebVTT. */
export function serializePackageVtt(
  cues: readonly Cue[],
  languages: LanguageCode | readonly LanguageCode[],
  options?: SerializeVttOptions,
): string {
  return serializeVtt(cuesToVttInput(cues, languages), options);
}
