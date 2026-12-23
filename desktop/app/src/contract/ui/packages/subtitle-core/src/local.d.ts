import { type ContentKind, type Cue, type LanguageCode, type PackageUnit, type SubtitlePackage } from './types.js';
export interface SubtitleTrack {
    readonly language: LanguageCode;
    readonly cues: ReadonlyArray<{
        readonly start: number;
        readonly end: number;
        readonly text: string;
    }>;
}
export interface PairingOptions {
    readonly minOverlap?: number;
}
export interface PairingSummary {
    readonly paired: number;
    readonly primaryOnly: number;
    readonly secondaryOnly: number;
}
export interface PairingResult extends PairingSummary {
    readonly cues: Cue[];
}
export declare function pairCues(primary: SubtitleTrack, secondary: SubtitleTrack, options?: PairingOptions): PairingResult;
export interface LocalPackageInput {
    readonly id: string;
    readonly unit?: PackageUnit;
    readonly kind?: ContentKind;
    readonly durationMs?: number | null;
    readonly primary: SubtitleTrack;
    readonly secondary?: SubtitleTrack | null;
    readonly more?: readonly SubtitleTrack[];
    readonly minOverlap?: number;
    readonly mergeGapMs?: number;
}
export interface LocalPackageResult {
    readonly pack: SubtitlePackage;
    readonly pairing: PairingSummary | null;
}
export declare function createLocalPackage(input: LocalPackageInput): LocalPackageResult;
export declare function createImportedPackage(input: Pick<LocalPackageInput, 'id' | 'unit' | 'kind' | 'durationMs'> & {
    readonly tracks: readonly SubtitleTrack[];
}): SubtitlePackage;
export declare function guessLanguage(cues: ReadonlyArray<{
    readonly text: string;
}>): LanguageCode | null;
