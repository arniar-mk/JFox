export declare const SUBTITLE_PACKAGE_SCHEMA: 1;
export type LanguageCode = string;
export type ContentKind = 'live-action' | 'animation';
export type CueFlag = 'unclear' | 'song' | 'sign' | (string & {});
export type CueText = Readonly<Partial<Record<LanguageCode, string>>>;
export interface Cue {
    readonly start: number;
    readonly end: number;
    readonly text: CueText;
    readonly flags?: readonly CueFlag[];
    readonly speaker?: string;
}
export type Interval = readonly [start: number, end: number];
export interface AlignmentOffset {
    readonly streamKey: string;
    readonly offsetMs: number;
    readonly confidence?: number;
}
export interface AlignmentBlock {
    readonly method: 'speech-map' | 'fingerprint' | 'manual' | (string & {});
    readonly reference?: unknown;
    readonly offsets?: readonly AlignmentOffset[];
}
export interface PackageUnit {
    readonly titleId: string;
    readonly episodeId: string | null;
    readonly episodeNumber?: number | null;
}
export interface SubtitlePackage {
    readonly schema: typeof SUBTITLE_PACKAGE_SCHEMA;
    readonly id: string;
    readonly unit: PackageUnit;
    readonly revision: number;
    readonly kind: ContentKind;
    readonly durationMs: number;
    readonly languages: readonly LanguageCode[];
    readonly cues: readonly Cue[];
    readonly band: readonly Interval[];
    readonly alignment?: AlignmentBlock;
}
export declare function hasFlag(cue: Cue, flag: CueFlag): boolean;
export interface PackageIssue {
    readonly path: string;
    readonly message: string;
}
export declare function checkPackage(input: unknown): PackageIssue[];
export declare function isSubtitlePackage(input: unknown): input is SubtitlePackage;
