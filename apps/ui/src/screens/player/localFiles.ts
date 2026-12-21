import { guessLanguage, parseSubtitles, type LanguageCode, type ParsedCue } from '@jfox/subtitle-core';
import { useSyncExternalStore } from 'react';
import { readTextFile } from '../../lib/textFile';
import { sortLocalFiles } from '../../state/localPlayback';
import type { SubtitleMode } from '../../state/userStore';

/*
 * The user's own files, as the player keeps them while the window is open:
 * what each subtitle file holds (read once), which language the user says
 * it is in, where a video was left, and the files laid out for choosing.
 * Everything is in memory and keyed by the File objects themselves: nothing
 * is stored, and nothing leaves the page.
 */

/** Languages a subtitle file can be said to be in. */
export const TRACK_LANGUAGES: readonly LanguageCode[] = ['zh', 'ja', 'en', 'ko'];

export interface ReadTrack {
  readonly cues: readonly ParsedCue[];
  /** By the script of the text; `null` when it tells nothing. */
  readonly guessed: LanguageCode | null;
}

const tracks = new WeakMap<File, Promise<ReadTrack | null>>();

/** Reads a subtitle file once. `null`: neither SRT nor VTT, or no line in it. */
export function readTrack(file: File): Promise<ReadTrack | null> {
  let reading = tracks.get(file);
  if (!reading) {
    reading = readTextFile(file).then(
      (text) => {
        const parsed = parseSubtitles(text, file.name);
        if (!parsed || parsed.cues.length === 0) return null;
        return { cues: parsed.cues, guessed: guessLanguage(parsed.cues) };
      },
      () => null,
    );
    tracks.set(file, reading);
  }
  return reading;
}

/* The language of a file as the user set it. One version number for all of them: a change re-renders who reads any. */

const chosen = new WeakMap<File, LanguageCode>();
const listeners = new Set<() => void>();
let version = 0;

export function setTrackLanguage(file: File, language: LanguageCode): void {
  if (chosen.get(file) === language) return;
  chosen.set(file, language);
  version++;
  listeners.forEach((listener) => listener());
}

/** The language a file counts as: the user's word, else the guess, else Chinese. */
export function trackLanguage(file: File, track: ReadTrack | null): LanguageCode {
  return chosen.get(file) ?? track?.guessed ?? 'zh';
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes whenever a file's language is set: call it where `trackLanguage` is read during render. */
export function useTrackLanguages(): number {
  return useSyncExternalStore(subscribe, () => version);
}

/*
 * Which lines the user's own files show. Chosen here, not in the viewer's
 * preference: a file can be in any pair of languages, and choosing English
 * for one must not turn every title of the catalogue to English.
 */

let localMode: SubtitleMode | null = null;

/** The mode last chosen for a local file in this window, or `null`: then the viewer's preference. */
export function chosenLocalMode(): SubtitleMode | null {
  return localMode;
}

export function chooseLocalMode(mode: SubtitleMode): void {
  localMode = mode;
}

/* Where each video was when the player let go of it, so that a detour to the file list resumes. */

const positions = new WeakMap<File, number>();

export function rememberPosition(video: File, positionMs: number): void {
  positions.set(video, positionMs);
}

export function positionOf(video: File): number {
  return positions.get(video) ?? 0;
}

/* Files laid out for choosing. */

export interface Staged {
  readonly video: File | null;
  /** At most two. */
  readonly subtitles: readonly File[];
}

export const NOTHING_STAGED: Staged = { video: null, subtitles: [] };

let staged: Staged = NOTHING_STAGED;

/** What is laid out for choosing. Kept while the window is open, so the list is as it was left. */
export function stagedFiles(): Staged {
  return staged;
}

export function keepStaged(next: Staged): void {
  staged = next;
}

/* A number per File object: a key for whatever must start over when the file changes. */

const ids = new WeakMap<File, number>();
let nextId = 0;

export function fileId(file: File): number {
  let id = ids.get(file);
  if (id === undefined) {
    id = ++nextId;
    ids.set(file, id);
  }
  return id;
}

const sameFile = (a: File, b: File) =>
  a === b || (a.name === b.name && a.size === b.size && a.lastModified === b.lastModified);

/**
 * Adds picked or dropped files to what is staged. A new video replaces the
 * old one. Subtitle files add up to two; a third pushes the oldest out.
 * `refused`: files that are neither, and videos beyond the first.
 */
export function addFiles(current: Staged, files: readonly File[]): { staged: Staged; refused: string[] } {
  const sorted = sortLocalFiles(files);
  const fresh = sorted.subtitles.filter((file) => !current.subtitles.some((kept) => sameFile(kept, file)));
  const subtitles = [...current.subtitles, ...fresh].slice(-2);
  return {
    staged: { video: sorted.video ?? current.video, subtitles },
    refused: sorted.rejected,
  };
}
