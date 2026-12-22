import type { MediaClock } from '../../state/mediaClock';
import type { UserStore } from '../../state/userStore';

/** Whether the list of lines was open beside the picture: for the rest of the visit, across titles. In memory only. */
export const panelMemory = { open: false };

/** A drag on the volume says dozens of values: the one it settles on is kept. */
const SETTLE_MS = 300;

/**
 * Keeps how loud the player is left, in the viewer's preferences, for the
 * next title and the next start of the app. Returns the function that stops,
 * having written what was not written yet: call it before the clock is
 * disposed of.
 */
export function keepAudio(clock: MediaClock, store: Pick<UserStore, 'setPreference'>): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let { volume, muted } = clock;
  const write = () => {
    timer = null;
    store.setPreference('volume', volume);
    store.setPreference('muted', muted);
  };
  const unsubscribe = clock.subscribe(() => {
    if (clock.volume === volume && clock.muted === muted) return;
    ({ volume, muted } = clock);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(write, SETTLE_MS);
  });
  return () => {
    unsubscribe();
    if (timer === null) return;
    clearTimeout(timer);
    write();
  };
}
