export interface TimecodeOptions {
    readonly hours?: 'always' | 'auto';
    readonly fraction?: 0 | 1 | 2 | 3;
    readonly fractionSeparator?: '.' | ',';
}
export declare function formatTimecode(ms: number, options?: TimecodeOptions): string;
export declare function formatVttTime(ms: number): string;
export declare function formatSrtTime(ms: number): string;
export declare function parseTimecode(text: string): number | null;
