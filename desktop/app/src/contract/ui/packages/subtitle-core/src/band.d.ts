import type { Cue, Interval } from './types.js';
export interface NormalizeOptions {
    readonly mergeGapMs?: number;
    readonly durationMs?: number;
}
export declare function normalizeIntervals(intervals: readonly Interval[], options?: NormalizeOptions): Interval[];
export interface DeriveBandOptions extends NormalizeOptions {
    readonly mergeGapMs?: number;
}
export declare function deriveBand(cues: readonly Cue[], options?: DeriveBandOptions): Interval[];
export declare function dialogueShare(band: readonly Interval[], durationMs: number): number;
export declare function intervalAt(band: readonly Interval[], timeMs: number): number;
export declare function binBand(band: readonly Interval[], durationMs: number, bins: number): number[];
export interface BandRun {
    readonly x: number;
    readonly width: number;
}
export interface BandRunOptions {
    readonly minRunPx?: number;
    readonly mergeGapPx?: number;
}
export declare function bandRuns(band: readonly Interval[], durationMs: number, widthPx: number, options?: BandRunOptions): BandRun[];
