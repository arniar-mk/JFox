import { useSyncExternalStore } from 'react';
import { hashString } from '../lib/random';

/*
 * Playing a video file of the user's own (#/play/local) with subtitles they
 * bring. Three small things the screens share:
 *
 *   fileFingerprint   names a file without keeping its name, so the subtitle
 *                     offset the user set for it can be found again
 *                     (UserStore: setLocalSubtitleOffset, getLocalSubtitleOffset)
 *   localPackageId    the id of the subtitle package built for it
 *                     (createLocalPackage in @jfox/subtitle-core)
 *   local session     hands the chosen files from the screen where they were
 *                     picked to the player: files cannot travel in a URL
 */

/** Video files offered to the element. Whether one plays is the engine's decision: see `MediaClock.error`. */
export const VIDEO_EXTENSIONS = ['.mp4', '.m4v', '.mov', '.webm', '.mkv'] as const;
/** Subtitle files `parseSubtitles` reads. */
export const SUBTITLE_EXTENSIONS = ['.srt', '.vtt'] as const;

const hasExtension = (name: string, extensions: readonly string[]) =>
  extensions.some((extension) => name.toLowerCase().endsWith(extension));

/**
 * Sorts what the user dropped or picked: the first video, up to two subtitle
 * files (two languages of the same film), and the names of everything else.
 */
export function sortLocalFiles<T extends { readonly name: string }>(
  files: readonly T[],
): { video: T | null; subtitles: T[]; rejected: string[] } {
  const videos = files.filter((file) => hasExtension(file.name, VIDEO_EXTENSIONS));
  const subtitles = files.filter((file) => hasExtension(file.name, SUBTITLE_EXTENSIONS));
  const others = files.filter((file) => !videos.includes(file) && !subtitles.includes(file));
  return {
    video: videos[0] ?? null,
    subtitles: subtitles.slice(0, 2),
    rejected: [...videos.slice(1), ...subtitles.slice(2), ...others].map((file) => file.name),
  };
}

export interface FileIdentity {
  readonly name: string;
  /** Bytes. */
  readonly size: number;
  /** Length of the video, ms, once the element knows it (`clock.duration`). */
  readonly durationMs: number;
}

/**
 * A short key for a video file: the same file gives the same key on every
 * visit, a different file almost certainly another. Made of the name (as a
 * hash: the name itself is never stored), the size and the length to the
 * second. Renaming the file makes it a new one.
 */
export function fileFingerprint(file: FileIdentity): string {
  const name = hashString(file.name.trim().normalize('NFC')).toString(36);
  const size = Math.max(0, Math.round(file.size)).toString(36);
  const seconds = Math.max(0, Math.round(file.durationMs / 1000)).toString(36);
  return `${name}-${size}-${seconds}`;
}

/** Id of the subtitle package (and its unit) built for a local file. */
export function localPackageId(fingerprint: string): string {
  return `local:${fingerprint}`;
}

/** What the user chose to play. Lives in memory only: closing the window forgets it. */
export interface LocalSession {
  readonly video: File;
  /** Subtitle files (.srt, .vtt) picked with it: none, one, or two languages of the same film. */
  readonly subtitles: readonly File[];
}

let session: LocalSession | null = null;
const listeners = new Set<() => void>();

/** The files waiting to be played, or `null`: then the player asks for them itself. */
export function getLocalSession(): LocalSession | null {
  return session;
}

/** Set before navigating to `href.playLocal()`; `null` forgets the files. */
export function setLocalSession(next: LocalSession | null): void {
  if (next === session) return;
  session = next;
  listeners.forEach((listener) => listener());
}

export function subscribeLocalSession(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The local session, re-rendering when it changes. */
export function useLocalSession(): LocalSession | null {
  return useSyncExternalStore(subscribeLocalSession, getLocalSession);
}
