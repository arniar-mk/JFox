import type { Diagnostic } from '@jfox/subtitle-core';
import type { LanguageCode, PlayableRef, TitleSummary } from './titles';

export type SubtitleChange = 'added' | 'languageAdded' | 'retranslated' | 'retimed';

export interface SubtitleUpdate {
  readonly title: TitleSummary;
  /** The episode concerned; `null` for a film. */
  readonly episodeId: string | null;
  readonly change: SubtitleChange;
  /** The language concerned, for `languageAdded` and `retranslated`. */
  readonly language: LanguageCode | null;
  readonly revision: number;
  /** ISO timestamp. */
  readonly at: string;
}

/** Why the last sync failed. `offline`: no network. `unavailable`: the library did not answer. `rejected`: what came back failed its signature check. */
export type SyncFailureReason = 'offline' | 'unavailable' | 'rejected';

/** Subtitles the user attached from a file of their own. They stay on this device. */
export interface ImportedSubtitles {
  readonly target: PlayableRef;
  readonly title: TitleSummary;
  readonly language: LanguageCode;
  readonly cueCount: number;
  /** The file's name as it was imported. */
  readonly filename: string;
  /** ISO timestamp. */
  readonly importedAt: string;
}

export interface SubtitleLibraryStatus {
  /** `error`: the last sync failed (see `failure`); the library held before stays usable. */
  readonly state: 'idle' | 'syncing' | 'error';
  /** 0..1 while syncing, when known. */
  readonly progress: number | null;
  readonly titleCount: number;
  readonly sizeBytes: number;
  /** ISO timestamp; `null` before the first sync. */
  readonly lastSyncedAt: string | null;
  /** Revision of the index held; `null` before the first sync. */
  readonly indexRevision: number | null;
  /** The last sync's failure, while it stands (until a sync succeeds). */
  readonly failure: { readonly reason: SyncFailureReason; readonly at: string } | null;
  /** What the last successful sync brought; `null` before the first one in this session. */
  readonly lastSync: { readonly added: number; readonly updated: number } | null;
  readonly recent: readonly SubtitleUpdate[];
  /** Local imports, most recent first. */
  readonly imported: readonly ImportedSubtitles[];
}

export interface SubtitleImportRequest {
  readonly target: PlayableRef;
  readonly filename: string;
  /** The file's text content (.srt or .vtt). */
  readonly content: string;
  readonly language: LanguageCode;
}

export interface SubtitleImportResult {
  readonly cueCount: number;
  readonly diagnostics: readonly Diagnostic[];
}
