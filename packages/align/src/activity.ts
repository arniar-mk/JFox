import { ACTIVITY_HOP_MS, type ActivityInput, type ActivityMap, type Interval } from './types';

/*
 * Activity maps: conversion to and from intervals, and the compact form a
 * subtitle package carries.
 */

/** Longest map the decoder and the converters will build: 24 hours of 10 ms frames. */
export const MAX_ACTIVITY_FRAMES = 8_640_000;

const validHop = (hopMs: number | undefined): number =>
  hopMs !== undefined && Number.isFinite(hopMs) && hopMs > 0 ? hopMs : ACTIVITY_HOP_MS;

/**
 * Rasterises intervals (ms) into a map. An edge is rounded to the nearest
 * frame, so intervals that sit on the hop grid survive a round trip exactly.
 * Unsorted, overlapping, empty and non-finite intervals are tolerated.
 * `durationMs` sets the length; without it the map ends with the last interval.
 */
export function activityFromIntervals(
  intervals: readonly Interval[],
  durationMs?: number | null,
  hopMs: number = ACTIVITY_HOP_MS,
): ActivityMap {
  const hop = validHop(hopMs);
  let lastEnd = 0;
  for (const [, end] of intervals) if (Number.isFinite(end) && end > lastEnd) lastEnd = end;
  const lengthMs = durationMs != null && Number.isFinite(durationMs) && durationMs >= 0 ? durationMs : lastEnd;
  const count = Math.min(MAX_ACTIVITY_FRAMES, Math.max(0, Math.round(lengthMs / hop)));
  const frames = new Uint8Array(count);
  for (const [start, end] of intervals) {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const from = Math.max(0, Math.round(start / hop));
    const to = Math.min(count, Math.round(end / hop));
    if (to > from) frames.fill(1, from, to);
  }
  return { hopMs: hop, frames };
}

/** The runs of active frames as sorted, non-overlapping intervals in ms. */
export function activityToIntervals(map: ActivityMap): Interval[] {
  const { frames, hopMs } = map;
  const out: Interval[] = [];
  let start = -1;
  for (let i = 0; i < frames.length; i++) {
    if (frames[i]) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      out.push([start * hopMs, i * hopMs]);
      start = -1;
    }
  }
  if (start >= 0) out.push([start * hopMs, frames.length * hopMs]);
  return out;
}

/** Share of active frames, 0..1. */
export function activityDensity(map: ActivityMap): number {
  const { frames } = map;
  if (frames.length === 0) return 0;
  let active = 0;
  for (let i = 0; i < frames.length; i++) if (frames[i]) active++;
  return active / frames.length;
}

/** Length of the map, ms. */
export function activityDurationMs(map: ActivityMap): number {
  return map.frames.length * map.hopMs;
}

/**
 * A map on the hop of this library from either form of input; a map made on
 * another hop is resampled through intervals. With `durationMs` the map is
 * padded with silence or trimmed to that length. Any non-zero frame counts
 * as active everywhere in the library.
 */
export function toActivityMap(input: ActivityInput, durationMs?: number | null): ActivityMap {
  if (isIntervals(input)) return activityFromIntervals(input, durationMs);
  const hop = validHop(input.hopMs);
  if (hop !== ACTIVITY_HOP_MS) {
    const length = durationMs ?? input.frames.length * hop;
    return activityFromIntervals(activityToIntervals({ hopMs: hop, frames: input.frames }), length);
  }
  if (durationMs == null) return { hopMs: hop, frames: input.frames };
  const count = Math.min(MAX_ACTIVITY_FRAMES, Math.max(0, Math.round(durationMs / hop)));
  if (count === input.frames.length) return { hopMs: hop, frames: input.frames };
  const frames = new Uint8Array(count);
  frames.set(input.frames.subarray(0, Math.min(count, input.frames.length)));
  return { hopMs: hop, frames };
}

function isIntervals(input: ActivityInput): input is readonly Interval[] {
  return Array.isArray(input);
}

// ---------------------------------------------------------------------------
// Compact form
// ---------------------------------------------------------------------------

/** First byte of the packed form. A different detector or layout gets a new number. */
export const ACTIVITY_FORMAT_VERSION = 1;

function pushVarint(out: number[], value: number): void {
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
}

/**
 * Packs a map as run lengths. Layout: the format version (one byte), the hop
 * in ms, the number of frames, then the lengths of alternating runs starting
 * with an inactive one (which may be empty), each as a LEB128 varint. A
 * two-hour film at 15% speech comes to roughly 6 KB.
 */
export function packActivity(map: ActivityMap): Uint8Array {
  const { frames } = map;
  const out: number[] = [ACTIVITY_FORMAT_VERSION];
  pushVarint(out, Math.max(1, Math.round(validHop(map.hopMs))));
  pushVarint(out, frames.length);
  let current = 0;
  let run = 0;
  for (let i = 0; i < frames.length; i++) {
    const value = frames[i] ? 1 : 0;
    if (value === current) {
      run++;
    } else {
      pushVarint(out, run);
      current = value;
      run = 1;
    }
  }
  if (frames.length > 0) pushVarint(out, run);
  return Uint8Array.from(out);
}

/**
 * Reads what `packActivity` wrote. Returns `null` for anything else: an
 * unknown version, a truncated or overlong payload, runs that do not add up
 * to the declared length, a length beyond `MAX_ACTIVITY_FRAMES`. Never throws.
 */
export function unpackActivity(bytes: Uint8Array): ActivityMap | null {
  if (bytes.length < 3 || bytes[0] !== ACTIVITY_FORMAT_VERSION) return null;
  let at = 1;
  const readVarint = (): number => {
    let value = 0;
    let scale = 1;
    for (let i = 0; i < 5; i++) {
      if (at >= bytes.length) return -1;
      const byte = bytes[at++]!;
      value += (byte & 0x7f) * scale;
      // A number has one spelling: no padding with empty high groups.
      if (byte < 0x80) return byte === 0 && i > 0 ? -1 : value;
      scale *= 0x80;
    }
    return -1;
  };
  const hopMs = readVarint();
  const count = readVarint();
  if (hopMs < 1 || count < 0 || count > MAX_ACTIVITY_FRAMES) return null;
  const frames = new Uint8Array(count);
  let position = 0;
  let value = 0;
  while (position < count) {
    const run = readVarint();
    // Only the leading inactive run may be empty.
    if (run < 0 || run > count - position || (run === 0 && (position > 0 || value !== 0))) return null;
    if (value === 1) frames.fill(1, position, position + run);
    position += run;
    value ^= 1;
  }
  if (at !== bytes.length) return null;
  return { hopMs, frames };
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_VALUES = new Int16Array(128).fill(-1);
for (let i = 0; i < BASE64.length; i++) BASE64_VALUES[BASE64.charCodeAt(i)] = i;
// The URL-safe alphabet reads the same.
BASE64_VALUES['-'.charCodeAt(0)] = 62;
BASE64_VALUES['_'.charCodeAt(0)] = 63;

export function toBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  let chunk = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    chunk += BASE64[a >>> 2]! + BASE64[((a & 3) << 4) | (b >>> 4)]!;
    chunk += i + 1 < bytes.length ? BASE64[((b & 15) << 2) | (c >>> 6)]! : '=';
    chunk += i + 2 < bytes.length ? BASE64[c & 63]! : '=';
    if (chunk.length >= 8192) {
      parts.push(chunk);
      chunk = '';
    }
  }
  parts.push(chunk);
  return parts.join('');
}

/** `null` for text that is not base64 (standard or URL-safe alphabet, padding optional). */
export function fromBase64(text: string): Uint8Array | null {
  let length = text.length;
  while (length > 0 && text.charCodeAt(length - 1) === 61) length--;
  if (text.length - length > 2 || length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((length * 3) / 4));
  let buffer = 0;
  let held = 0;
  let at = 0;
  for (let i = 0; i < length; i++) {
    const code = text.charCodeAt(i);
    const value = code < 128 ? BASE64_VALUES[code]! : -1;
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    held += 6;
    if (held >= 8) {
      held -= 8;
      out[at++] = (buffer >>> held) & 0xff;
    }
  }
  return out;
}

/** The packed map as base64 text, for a JSON package. */
export function encodeActivity(map: ActivityMap): string {
  return toBase64(packActivity(map));
}

/** Reads `encodeActivity`'s text; `null` when it is not a packed map. */
export function decodeActivity(text: string): ActivityMap | null {
  if (typeof text !== 'string') return null;
  const bytes = fromBase64(text);
  return bytes ? unpackActivity(bytes) : null;
}
