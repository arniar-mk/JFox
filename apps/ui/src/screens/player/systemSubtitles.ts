import type { Cue } from '@jfox/subtitle-core';
import { useEffect, useMemo, useRef } from 'react';
import { t } from '../../i18n';
import type { SubtitleMode } from '../../state/userStore';
import { usesSystemPlayer } from './hooks';
import { timedTexts } from './logic';

/** Text in WebVTT, where these three begin markup. */
const plain = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * Full screen on an iPhone is the system's own player, which shows nothing of
 * the page. It does draw the text tracks of the video: the subtitles go along
 * as one, in the languages and with the offset chosen here. In the page the
 * track stays hidden, where Subtitles.tsx draws the lines.
 */
export function useSystemSubtitles(
  element: HTMLVideoElement | null,
  cues: readonly Cue[],
  mode: SubtitleMode,
  offsetMs: number,
): void {
  const system = usesSystemPlayer(element) ? element : null;
  const texts = useMemo(
    () => (system ? timedTexts(cues, mode, offsetMs, t('player.unclear')) : []),
    [system, cues, mode, offsetMs],
  );

  // A track cannot be taken off a video again: one for each video, filled anew.
  const tracks = useRef(new WeakMap<HTMLVideoElement, TextTrack>());
  useEffect(() => {
    if (!system) return;
    let track = tracks.current.get(system);
    if (!track) {
      if (texts.length === 0) return;
      track = system.addTextTrack('subtitles', t('player.subtitles'), mode.primary ?? 'zh');
      tracks.current.set(system, track);
    }
    // The cues of a track that is off cannot be read.
    if (track.mode === 'disabled') track.mode = 'hidden';
    for (const old of [...(track.cues ?? [])]) track.removeCue(old);
    for (const { startS, endS, text } of texts) track.addCue(new VTTCue(startS, endS, plain(text)));
  }, [system, texts, mode.primary]);

  useEffect(() => {
    if (!system) return;
    const show = (on: boolean) => () => {
      const track = tracks.current.get(system);
      if (track) track.mode = on ? 'showing' : 'hidden';
    };
    const [enter, leave] = [show(true), show(false)];
    system.addEventListener('webkitbeginfullscreen', enter);
    system.addEventListener('webkitendfullscreen', leave);
    return () => {
      system.removeEventListener('webkitbeginfullscreen', enter);
      system.removeEventListener('webkitendfullscreen', leave);
    };
  }, [system]);
}
