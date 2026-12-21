import type { Cue } from './types.js';
export declare function toSubtitleTime(mediaTimeMs: number, offsetMs?: number): number;
export declare function toMediaTime(subtitleTimeMs: number, offsetMs?: number): number;
export interface CueIndex {
    readonly cues: readonly Cue[];
    readonly length: number;
    indexAt(timeMs: number): number;
    at(timeMs: number): Cue | undefined;
    nextIndex(timeMs: number): number;
    next(timeMs: number): Cue | undefined;
    previousIndex(timeMs: number, graceMs?: number): number;
    previous(timeMs: number, graceMs?: number): Cue | undefined;
    nearestIndex(timeMs: number, toleranceMs?: number): number;
    range(fromMs: number, toMs: number): readonly number[];
}
export declare function createCueIndex(input: readonly Cue[]): CueIndex;
