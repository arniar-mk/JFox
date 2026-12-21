import { useEffect, useState } from 'react';

/*
 * What the picker shows of a video before it plays: its length, its size in
 * pixels and one frame from early in the film, read by an element that is
 * never put on the page. Everything stays in memory; nothing is stored.
 */

export type PreviewFailure = 'unsupported' | 'decode' | 'other';

export interface VideoPreview {
  readonly status: 'reading' | 'ready' | 'failed';
  /** `null` when the file does not say (a stream still being written, some WebM files). */
  readonly durationMs: number | null;
  /** Pixels of the picture; 0 when unknown or when the file has no picture. */
  readonly width: number;
  readonly height: number;
  /** A frame of the film as a data URL, or `null` when none could be drawn. */
  readonly frame: string | null;
  readonly failure: PreviewFailure | null;
}

const READING: VideoPreview = { status: 'reading', durationMs: null, width: 0, height: 0, frame: null, failure: null };

/** The frame is taken this far in (a share of the length), so that it is not the black of a fade-in. */
const FRAME_AT = 0.12;
const FRAME_LATEST_MS = 90_000;
/** Width of the drawn frame, px: enough for the picker's screen at twice its size on a desktop. */
const FRAME_WIDTH = 1280;

/** The short name a picture size goes by: the shorter side, as `1080p`. `null` without a picture. */
export function resolutionOf(width: number, height: number): number | null {
  if (!(width > 0) || !(height > 0)) return null;
  return Math.min(width, height);
}

/** Where to take the frame from, s: early, but past an opening fade. 0 when the length is not known. */
export function frameTime(durationMs: number | null): number {
  if (durationMs === null || !(durationMs > 0)) return 0;
  return Math.min(durationMs * FRAME_AT, FRAME_LATEST_MS) / 1000;
}

const failureOf = (element: HTMLVideoElement): PreviewFailure => {
  const code = element.error?.code;
  if (code === 4) return 'unsupported';
  if (code === 3) return 'decode';
  return 'other';
};

/** Reads a video file for the picker. `null` file: nothing to read. */
export function useVideoPreview(file: File | null): VideoPreview | null {
  const [preview, setPreview] = useState<{ file: File; preview: VideoPreview } | null>(null);
  useEffect(() => {
    if (!file) return;
    let done = false;
    const url = URL.createObjectURL(file);
    const element = document.createElement('video');
    element.muted = true;
    element.playsInline = true;
    element.preload = 'auto';
    let known: Pick<VideoPreview, 'durationMs' | 'width' | 'height'> = { durationMs: null, width: 0, height: 0 };
    const release = () => {
      element.removeAttribute('src');
      element.load();
    };
    const finish = (next: VideoPreview) => {
      if (done) return;
      done = true;
      setPreview({ file, preview: next });
      // The frame is drawn: the element lets go of the file.
      release();
    };
    const draw = () => {
      let frame: string | null = null;
      if (known.width > 0 && known.height > 0) {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = Math.min(FRAME_WIDTH, known.width);
          canvas.height = Math.round((canvas.width * known.height) / known.width);
          canvas.getContext('2d')?.drawImage(element, 0, 0, canvas.width, canvas.height);
          frame = canvas.toDataURL('image/jpeg', 0.82);
        } catch {
          frame = null;
        }
      }
      finish({ status: 'ready', ...known, frame, failure: null });
    };
    const onMetadata = () => {
      if (done) return;
      const seconds = element.duration;
      known = {
        durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : null,
        width: element.videoWidth,
        height: element.videoHeight,
      };
      // Facts first: the frame follows when it has been drawn.
      setPreview({ file, preview: { ...READING, ...known } });
      const at = frameTime(known.durationMs);
      if (at > 0) element.currentTime = at;
      else if (element.readyState >= 2) draw();
    };
    const onData = () => {
      if (frameTime(known.durationMs) === 0) draw();
    };
    const onError = () => finish({ ...READING, ...known, status: 'failed', failure: failureOf(element) });
    element.addEventListener('loadedmetadata', onMetadata);
    element.addEventListener('loadeddata', onData);
    element.addEventListener('seeked', draw);
    element.addEventListener('error', onError);
    element.src = url;
    return () => {
      done = true;
      element.removeEventListener('loadedmetadata', onMetadata);
      element.removeEventListener('loadeddata', onData);
      element.removeEventListener('seeked', draw);
      element.removeEventListener('error', onError);
      release();
      URL.revokeObjectURL(url);
    };
  }, [file]);
  if (!file) return null;
  return preview?.file === file ? preview.preview : READING;
}
