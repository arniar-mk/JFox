// JFox file. SPDX-License-Identifier: AGPL-3.0-only
//
// <userData>/window-state.json: where the UI window was and how big it was, so that the
// next launch opens it there again.
//
//   { "x": 120, "y": 80, "width": 1440, "height": 900, "maximized": false, "fullscreen": false }
//
// A file that cannot be read or makes no sense is ignored (the window opens at its default
// size, centred); it is only a convenience. A saved position that no longer lies on any
// display (a monitor was unplugged) is dropped and only the size is kept. The size, saved
// or default, is no larger than the screen and never smaller than the window's minimum.
//
// This module does not import 'electron'; the caller passes the displays' work areas.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Rectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface WindowState {
  /** Absent when the position is unknown or no longer on a display. */
  x?: number;
  y?: number;
  width: number;
  height: number;
  maximized: boolean;
  fullscreen: boolean;
}

export interface SizeLimits {
  defaultWidth: number;
  defaultHeight: number;
  minWidth: number;
  minHeight: number;
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** How much of a window must lie on a display for the saved position to be used. */
const VISIBLE_MIN = 64;

function overlap(a: Rectangle, b: Rectangle): { width: number; height: number } {
  return {
    width: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
    height: Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
  };
}

/**
 * The state to open the window with. `raw` is whatever was in the file (or undefined);
 * `workAreas` are the work areas of the displays connected now.
 */
export function restoreWindowState(raw: unknown, limits: SizeLimits, workAreas: readonly Rectangle[]): WindowState {
  const record = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : undefined;
  if (!record || !finite(record.width) || !finite(record.height)) {
    // The default size has to fit the screen as a saved one does.
    return restoreWindowState({ width: limits.defaultWidth, height: limits.defaultHeight }, limits, workAreas);
  }
  const largest = workAreas.reduce((best, area) => (area.width * area.height > best.width * best.height ? area : best), workAreas[0] ?? { x: 0, y: 0, width: 16384, height: 16384 });
  const width = Math.round(Math.min(Math.max(record.width, limits.minWidth), Math.max(largest.width, limits.minWidth)));
  const height = Math.round(Math.min(Math.max(record.height, limits.minHeight), Math.max(largest.height, limits.minHeight)));
  const state: WindowState = { width, height, maximized: record.maximized === true, fullscreen: record.fullscreen === true };
  if (finite(record.x) && finite(record.y)) {
    const bounds = { x: Math.round(record.x), y: Math.round(record.y), width, height };
    // The title strip (the top of the window, where it is dragged) must be reachable.
    const onScreen = workAreas.some((area) => {
      const shared = overlap(bounds, area);
      return shared.width >= VISIBLE_MIN && shared.height >= VISIBLE_MIN && bounds.y >= area.y - 8 && bounds.y < area.y + area.height - VISIBLE_MIN;
    });
    if (onScreen) {
      state.x = bounds.x;
      state.y = bounds.y;
    }
  }
  return state;
}

export function readWindowState(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

/** Writes the state atomically. Errors are reported to the caller, who may ignore them. */
export function writeWindowState(file: string, state: WindowState): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = file + '.' + process.pid + '.tmp';
  writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { mode: 0o600 });
  renameSync(temporary, file);
}
