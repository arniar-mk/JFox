/**
 * Shared shapes. All times are integer milliseconds unless a name says
 * `frames`; a frame is one hop of the activity map.
 */

/** Half-open interval `[start, end)` in ms. The same shape as `Interval` in `@jfox/subtitle-core`. */
export type Interval = readonly [start: number, end: number];

/** Length of one frame of an activity map, ms. Publisher and client use the same hop. */
export const ACTIVITY_HOP_MS = 10;

/**
 * Where sound that stands out from its surroundings occurs: one byte per
 * frame, 1 or 0. Frame `i` covers `[i * hopMs, (i + 1) * hopMs)`.
 */
export interface ActivityMap {
  readonly hopMs: number;
  readonly frames: Uint8Array;
}

/** What the alignment functions take: a map, or the same thing as sorted intervals in ms. */
export type ActivityInput = ActivityMap | readonly Interval[];
