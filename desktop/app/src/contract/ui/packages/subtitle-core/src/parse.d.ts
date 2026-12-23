import type { Cue, LanguageCode } from './types.js';
export type SubtitleFormat = 'srt' | 'vtt';
export type DiagnosticCode = 'missing-header' | 'missing-timing' | 'bad-timecode' | 'negative-duration' | 'zero-duration' | 'empty-cue' | 'missing-separator' | 'orphan-text' | 'out-of-order';
export interface Diagnostic {
    readonly severity: 'error' | 'warning';
    readonly code: DiagnosticCode;
    readonly line: number;
    readonly message: string;
}
export interface ParsedCue {
    readonly start: number;
    readonly end: number;
    readonly text: string;
    readonly id?: string;
    readonly settings?: string;
}
export interface ParseResult {
    readonly format: SubtitleFormat;
    readonly cues: ParsedCue[];
    readonly diagnostics: Diagnostic[];
}
export declare function stripInlineTags(text: string): string;
export declare function parseSrt(input: string): ParseResult;
export declare function parseVtt(input: string): ParseResult;
export declare function detectFormat(input: string, filename?: string): SubtitleFormat | null;
export declare const MAX_FILE_BYTES = 850000;
export declare function parseSubtitles(input: string, filename?: string): ParseResult | null;
export declare function toCues(parsed: readonly ParsedCue[], language: LanguageCode): Cue[];
