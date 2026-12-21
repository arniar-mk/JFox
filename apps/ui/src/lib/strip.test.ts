import { describe, expect, it } from 'vitest';
import { placeAnchored } from './anchor';
import { runsToGradient, segmentRuns, tickTimes, valueAfterKey, valueAtX } from './strip';

describe('seeking on a strip', () => {
  it('maps a pointer position to a value and clamps it to the strip', () => {
    expect(valueAtX(0, 640, 7_080_000)).toBe(0);
    expect(valueAtX(320, 640, 7_080_000)).toBe(3_540_000);
    expect(valueAtX(640, 640, 7_080_000)).toBe(7_080_000);
    expect(valueAtX(-20, 640, 7_080_000)).toBe(0);
    expect(valueAtX(900, 640, 7_080_000)).toBe(7_080_000);
    expect(valueAtX(10, 0, 1000)).toBe(0);
    expect(valueAtX(10, 100, 0)).toBe(0);
  });

  it('moves by keys: arrows one step, page keys ten, home and end to the ends', () => {
    const d = 600_000;
    expect(valueAfterKey('ArrowRight', 60_000, 5000, d)).toBe(65_000);
    expect(valueAfterKey('ArrowUp', 60_000, 5000, d)).toBe(65_000);
    expect(valueAfterKey('ArrowLeft', 60_000, 5000, d)).toBe(55_000);
    expect(valueAfterKey('ArrowDown', 60_000, 5000, d)).toBe(55_000);
    expect(valueAfterKey('PageUp', 60_000, 5000, d)).toBe(110_000);
    expect(valueAfterKey('PageDown', 60_000, 5000, d)).toBe(10_000);
    expect(valueAfterKey('Home', 60_000, 5000, d)).toBe(0);
    expect(valueAfterKey('End', 60_000, 5000, d)).toBe(d);
  });

  it('clamps at both ends and ignores other keys', () => {
    expect(valueAfterKey('ArrowLeft', 2000, 5000, 600_000)).toBe(0);
    expect(valueAfterKey('ArrowRight', 598_000, 5000, 600_000)).toBe(600_000);
    expect(valueAfterKey('Enter', 2000, 5000, 600_000)).toBeNull();
    expect(valueAfterKey('a', 2000, 5000, 600_000)).toBeNull();
  });
});

describe('ticks under the large band', () => {
  it('uses round minutes and never more than asked', () => {
    expect(tickTimes(118 * 60_000, 8).map((ms) => ms / 60_000)).toEqual([15, 30, 45, 60, 75, 90, 105]);
    expect(tickTimes(118 * 60_000, 4).map((ms) => ms / 60_000)).toEqual([30, 60, 90]);
    expect(tickTimes(24 * 60_000, 8).map((ms) => ms / 60_000)).toEqual([5, 10, 15, 20]);
    expect(tickTimes(24 * 60_000, 2).map((ms) => ms / 60_000)).toEqual([15]);
    expect(tickTimes(24 * 60_000, 1).map((ms) => ms / 60_000)).toEqual([]);
  });

  it('keeps the last tick clear of the end and handles nothing', () => {
    expect(tickTimes(61 * 60_000, 8).map((ms) => ms / 60_000)).toEqual([10, 20, 30, 40, 50]);
    expect(tickTimes(0)).toEqual([]);
    expect(tickTimes(60_000, 0)).toEqual([]);
  });
});

describe('the episode strip', () => {
  it('lays out one segment per episode with gaps, covering the strip exactly', () => {
    const runs = segmentRuns(12, 212, 2);
    expect(runs).toHaveLength(12);
    expect(runs[0]!.x).toBe(0);
    const last = runs[11]!;
    expect(last.x + last.width).toBe(212);
    for (let i = 1; i < runs.length; i++) {
      expect(runs[i]!.x - (runs[i - 1]!.x + runs[i - 1]!.width)).toBe(2);
    }
    const widths = new Set(runs.map((run) => run.width));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(1);
  });

  it('drops the gaps when segments would get too thin', () => {
    const runs = segmentRuns(150, 212, 2);
    expect(runs).toHaveLength(150);
    for (let i = 1; i < runs.length; i++) expect(runs[i]!.x).toBe(runs[i - 1]!.x + runs[i - 1]!.width);
    expect(runs[149]!.x + runs[149]!.width).toBe(212);
  });

  it('handles one episode, none, and no width', () => {
    expect(segmentRuns(1, 100)).toEqual([{ x: 0, width: 100 }]);
    expect(segmentRuns(0, 100)).toEqual([]);
    expect(segmentRuns(12, 0)).toEqual([]);
    expect(segmentRuns(2, 100, 4)).toEqual([
      { x: 0, width: 48 },
      { x: 52, width: 48 },
    ]);
  });

  it('paints runs as a gradient', () => {
    expect(
      runsToGradient(
        [
          { x: 0, width: 48 },
          { x: 52, width: 48 },
        ],
        'white',
      ),
    ).toBe(
      'linear-gradient(90deg, transparent 0, transparent 0px, white 0px, white 48px, transparent 48px, transparent 52px, white 52px, white 100px, transparent 100px)',
    );
    expect(runsToGradient([{ x: 100, width: 250 }], 'white', '%', 0.1)).toContain('white 10%, white 35%');
    expect(runsToGradient([], 'white')).toBeUndefined();
    expect(runsToGradient([{ x: 3, width: 0 }], 'white')).toBeUndefined();
  });
});

describe('placing a floating surface', () => {
  const viewport = { width: 1440, height: 900 };
  const size = { width: 200, height: 120 };

  it('sits under the anchor, aligned as asked', () => {
    const anchor = { left: 600, top: 100, width: 100, height: 36 };
    expect(placeAnchored(anchor, size, viewport)).toEqual({ left: 550, top: 144, side: 'bottom' });
    expect(placeAnchored(anchor, size, viewport, { align: 'start' })).toMatchObject({ left: 600 });
    expect(placeAnchored(anchor, size, viewport, { align: 'end' })).toMatchObject({ left: 500 });
    expect(placeAnchored(anchor, size, viewport, { side: 'right', gap: 6 })).toEqual({
      left: 706,
      top: 58,
      side: 'right',
    });
  });

  it('flips to the other side when there is no room', () => {
    const low = { left: 600, top: 840, width: 100, height: 36 };
    expect(placeAnchored(low, size, viewport)).toEqual({ left: 550, top: 712, side: 'top' });
    const high = { left: 600, top: 20, width: 100, height: 36 };
    expect(placeAnchored(high, size, viewport, { side: 'top' })).toMatchObject({ side: 'bottom', top: 64 });
    const edge = { left: 1380, top: 400, width: 40, height: 40 };
    expect(placeAnchored(edge, size, viewport, { side: 'right' })).toMatchObject({ side: 'left', left: 1172 });
  });

  it('never leaves the viewport', () => {
    const corner = { left: 1400, top: 10, width: 36, height: 36 };
    expect(placeAnchored(corner, size, viewport)).toEqual({ left: 1232, top: 54, side: 'bottom' });
    const phone = { width: 390, height: 844 };
    expect(placeAnchored({ left: 4, top: 400, width: 36, height: 36 }, size, phone).left).toBe(8);
    // A point (the pointer on the seek bar) works as an anchor too.
    expect(
      placeAnchored({ left: 700, top: 500, width: 0, height: 0 }, size, viewport, { side: 'top', gap: 10 }),
    ).toEqual({ left: 600, top: 370, side: 'top' });
  });
});
