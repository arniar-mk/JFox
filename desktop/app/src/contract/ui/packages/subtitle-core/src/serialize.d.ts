import type { Cue, LanguageCode } from './types.js';
export interface VttCueInput {
    readonly start: number;
    readonly end: number;
    readonly text: string;
    readonly id?: string;
    readonly settings?: string;
}
export interface SerializeVttOptions {
    readonly header?: string;
    readonly ids?: boolean;
}
export declare function serializeVtt(cues: readonly VttCueInput[], options?: SerializeVttOptions): string;
export declare function cuesToVttInput(cues: readonly Cue[], languages: LanguageCode | readonly LanguageCode[]): VttCueInput[];
export declare function serializePackageVtt(cues: readonly Cue[], languages: LanguageCode | readonly LanguageCode[], options?: SerializeVttOptions): string;
