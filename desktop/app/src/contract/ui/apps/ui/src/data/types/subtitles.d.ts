import type { Diagnostic } from '../../../../../packages/subtitle-core/src/index.js';
import type { LanguageCode, PlayableRef, TitleSummary } from './titles.js';
export type SubtitleChange = 'added' | 'languageAdded' | 'retranslated' | 'retimed';
export interface SubtitleUpdate {
    readonly title: TitleSummary;
    readonly episodeId: string | null;
    readonly change: SubtitleChange;
    readonly language: LanguageCode | null;
    readonly revision: number;
    readonly at: string;
}
export type SyncFailureReason = 'offline' | 'unavailable' | 'rejected';
export interface ImportedSubtitles {
    readonly target: PlayableRef;
    readonly title: TitleSummary;
    readonly languages: readonly LanguageCode[];
    readonly language: LanguageCode;
    readonly cueCount: number;
    readonly filename: string;
    readonly importedAt: string;
}
export interface ImportedTrack {
    readonly language: LanguageCode;
    readonly filename: string;
    readonly importedAt: string;
    readonly replacedAt: string | null;
    readonly cues: ReadonlyArray<readonly [start: number, end: number, text: string]>;
}
export interface SubtitleLibraryStatus {
    readonly state: 'idle' | 'syncing' | 'error';
    readonly progress: number | null;
    readonly titleCount: number;
    readonly sizeBytes: number;
    readonly lastSyncedAt: string | null;
    readonly indexRevision: number | null;
    readonly failure: {
        readonly reason: SyncFailureReason;
        readonly at: string;
    } | null;
    readonly lastSync: {
        readonly added: number;
        readonly updated: number;
    } | null;
    readonly recent: readonly SubtitleUpdate[];
    readonly imported: readonly ImportedSubtitles[];
}
export interface SubtitleImportRequest {
    readonly target: PlayableRef;
    readonly filename: string;
    readonly content: string;
    readonly language: LanguageCode;
}
export interface SubtitleImportResult {
    readonly cueCount: number;
    readonly diagnostics: readonly Diagnostic[];
    readonly replaced: ImportedTrack | null;
}
