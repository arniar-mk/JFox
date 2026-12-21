export interface TimecodeOptions {
  /** `always`: 00:42:48. `auto`: 42:48 under one hour. Default `always`. */
  readonly hours?: 'always' | 'auto';
  /** Digits after the seconds (0..3). Default 0. */
  readonly fraction?: 0 | 1 | 2 | 3;
  /** Separator before the fraction. Default '.'. */
  readonly fractionSeparator?: '.' | ',';
}

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/**
 * Formats milliseconds as a clock reading. Values are truncated, never
 * rounded up, so a display does not show a second that has not started.
 * Negative values keep a leading minus; non-finite values read as zero.
 */
export function formatTimecode(ms: number, options: TimecodeOptions = {}): string {
  const safe = Number.isFinite(ms) ? ms : 0;
  const negative = safe < 0;
  const total = Math.floor(Math.abs(safe));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const millis = total % 1000;

  let out =
    options.hours === 'auto' && hours === 0
      ? `${pad(minutes)}:${pad(seconds)}`
      : `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
  const digits = options.fraction ?? 0;
  if (digits > 0) out += (options.fractionSeparator ?? '.') + pad(millis, 3).slice(0, digits);
  return negative && total > 0 ? `-${out}` : out;
}

/** `hh:mm:ss.mmm`, as WebVTT writes it. */
export function formatVttTime(ms: number): string {
  return formatTimecode(Math.max(0, ms), { fraction: 3 });
}

/** `hh:mm:ss,mmm`, as SubRip writes it. */
export function formatSrtTime(ms: number): string {
  return formatTimecode(Math.max(0, ms), { fraction: 3, fractionSeparator: ',' });
}

const TIMECODE = /^(?:(\d+):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?$/;

/**
 * Parses `hh:mm:ss.mmm`, `mm:ss.mmm` and the comma variants. Hours and the
 * fraction are optional; a short fraction is a decimal (`,5` is 500 ms).
 * Returns ms, or null when the text is not a timecode.
 */
export function parseTimecode(text: string): number | null {
  const match = TIMECODE.exec(text.trim());
  if (!match) return null;
  const hours = match[1] === undefined ? 0 : Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  if (minutes > 59 || seconds > 59) return null;
  const millis = match[4] === undefined ? 0 : Number(match[4].padEnd(3, '0'));
  return hours * 3_600_000 + minutes * 60_000 + seconds * 1000 + millis;
}
