/*
 * Pure geometry for strips: the dialogue band, the seek bar, the slider and
 * the episode strip. Everything here is arithmetic, so it is tested without
 * a DOM.
 */

/** The value under a pointer: `x` px into a strip `width` px wide that spans `[0, max]`. */
export function valueAtX(x: number, width: number, max: number): number {
  if (!(width > 0) || !(max > 0)) return 0;
  return (Math.min(width, Math.max(0, x)) / width) * max;
}

/**
 * Where a key press moves a slider, or `null` when the key is not one of
 * its keys. Arrows move one step, Page Up and Page Down ten, Home and End go
 * to the ends. The result is clamped to `[0, max]`.
 */
export function valueAfterKey(key: string, value: number, step: number, max: number): number | null {
  let next: number;
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      next = value + step;
      break;
    case 'ArrowLeft':
    case 'ArrowDown':
      next = value - step;
      break;
    case 'PageUp':
      next = value + step * 10;
      break;
    case 'PageDown':
      next = value - step * 10;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = max;
      break;
    default:
      return null;
  }
  return Math.min(max, Math.max(0, next));
}

const TICK_STEPS_MIN = [1, 2, 5, 10, 15, 20, 30, 60, 120];

/**
 * Times for the ticks under a large band: round minutes, at most `maxTicks`
 * of them, never at 0 and never closer to the end than half a step.
 */
export function tickTimes(durationMs: number, maxTicks = 8): number[] {
  if (!(durationMs > 0) || maxTicks < 1) return [];
  const minutes = durationMs / 60_000;
  const step = TICK_STEPS_MIN.find((s) => minutes / s <= maxTicks) ?? TICK_STEPS_MIN[TICK_STEPS_MIN.length - 1]!;
  const out: number[] = [];
  for (let m = step; m * 60_000 <= durationMs - step * 30_000; m += step) out.push(m * 60_000);
  return out;
}

export interface Segment {
  /** Left edge, whole pixels. */
  readonly x: number;
  /** Width, whole pixels. */
  readonly width: number;
}

/**
 * Lays `count` equal segments on a strip `widthPx` wide with `gapPx` between
 * them, snapped to whole pixels: one per episode. When the strip is too short
 * for visible gaps (a segment would be under 2px) the gap is dropped and the
 * segments touch, so a long series still reads as a strip. Always returns
 * `count` segments covering the strip from 0 to `widthPx`.
 */
export function segmentRuns(count: number, widthPx: number, gapPx = 2): Segment[] {
  const n = Math.max(0, Math.floor(count));
  const width = Math.floor(widthPx);
  if (n === 0 || width <= 0) return [];
  const wanted = Math.max(0, Math.floor(gapPx));
  const gap = n > 1 && (width - wanted * (n - 1)) / n >= 2 ? wanted : 0;
  const pitch = (width + gap) / n;
  const out: Segment[] = [];
  for (let i = 0; i < n; i++) {
    const x = Math.round(i * pitch);
    const end = i === n - 1 ? width : Math.round((i + 1) * pitch) - gap;
    out.push({ x, width: Math.max(gap === 0 ? 0 : 1, end - x) });
  }
  return out;
}

/** A CSS gradient that paints the given runs in `color` on a transparent strip. */
export function runsToGradient(
  runs: ReadonlyArray<Segment>,
  color: string,
  unit: 'px' | '%' = 'px',
  scale = 1,
): string | undefined {
  if (runs.length === 0) return undefined;
  const stops: string[] = [];
  for (const run of runs) {
    if (run.width <= 0) continue;
    const a = `${run.x * scale}${unit}`;
    const b = `${(run.x + run.width) * scale}${unit}`;
    stops.push(`transparent ${a}`, `${color} ${a}`, `${color} ${b}`, `transparent ${b}`);
  }
  return stops.length > 0 ? `linear-gradient(90deg, transparent 0, ${stops.join(', ')})` : undefined;
}
