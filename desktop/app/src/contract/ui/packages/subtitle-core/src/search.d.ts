import type { Cue, LanguageCode } from './types.js';
export type TextRange = readonly [start: number, end: number];
export interface CueMatch {
    readonly index: number;
    readonly cue: Cue;
    readonly ranges: Readonly<Record<LanguageCode, readonly TextRange[]>>;
}
export interface SearchOptions {
    readonly languages?: readonly LanguageCode[];
    readonly limit?: number;
}
export declare const MAX_LINE_HITS = 500;
export declare function foldText(text: string): string;
export declare function findRanges(text: string, foldedQuery: string): TextRange[];
export declare function searchCues(cues: readonly Cue[], query: string, options?: SearchOptions): CueMatch[];
export declare function shareHits<T>(films: ReadonlyArray<readonly T[]>, limit: number): T[];
export declare function splitByRanges(text: string, ranges: readonly TextRange[] | undefined): Array<{
    text: string;
    hit: boolean;
}>;
